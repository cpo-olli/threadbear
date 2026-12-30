// Runs in a thread's Sprite, as `node -e`, between Sprites' WebSocket and the
// Claude it starts (sprite-process.ts is the other end). Only there so that a
// dropped socket loses and repeats nothing: Sprites keeps about 100 KB of what
// was said while nobody was attached, and nothing says which input arrived.
// Not a runner: it knows nothing of threads, and ends with its Claude.
//
// In, a line each:
//   i <at> <length> <base64>   input: `at` counts its bytes from the start. Its
//                              first line is {cmd, args, cwd, env, mark, fresh} as JSON
//   z <at>                     the end of it
//   a <n>                      everything up to record n has been dealt with
//   r <word> <n>               a new socket: say `R <word> <gave>`, then every
//                              record after n again
//   s <signal>
// Out: `k <gave>`, how much of the input Claude's own has taken, or a record,
//   <o|e|x> <n> <length>\n<bytes>   stdout, stderr, or how it ended (the last)
//
// Under 8 KB with these lines gone, as it goes in an argument (and node's own
// modules this way as `-e` has no import).
const { spawn, execFileSync } = process.getBuiltinModule('node:child_process');
const fs = process.getBuiltinModule('node:fs');
const FULL = 4 << 20;
const MARK = 'THREADBEAR_SPRITE_RUN';
const AT = '/tmp/threadbear-run-';

let taken = 0;
let head = Buffer.alloc(0);
let child;
let gave = 0;
let gone;
let over;
let last = 0;
let kept = [];
let keptSize = 0;
let quiet = 0;
let after = 0;

const write = (r) => {
  process.stdout.write(`${r.type} ${r.n} ${r.data.length}\n`);
  process.stdout.write(r.data);
};
const record = (type, data) => {
  const r = { type, n: ++last, data };
  quiet = Date.now();
  after += data.length;
  kept.push(r);
  keptSize += data.length;
  if (keptSize > FULL) for (const s of [child?.stdout, child?.stderr]) s?.pause();
  write(r);
};
const done = (n) => {
  while (kept.length && kept[0].n <= n) keptSize -= kept.shift().data.length;
  if (keptSize <= FULL) for (const s of [child?.stdout, child?.stderr]) s?.resume();
  if (over && !kept.length) process.exit(0);
};
const ended = (code, signal) => {
  if (over) return;
  over = true;
  record('x', Buffer.from(JSON.stringify({ code, signal })));
  setTimeout(() => process.exit(0), 60_000);
};

const proc = (pid, what) => fs.readFileSync(`/proc/${pid}/${what}`, 'latin1');
const asRoot = (...args) => {
  try {
    return execFileSync('sudo', ['-n', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    return String(e.stdout ?? '');
  }
};
// Everything an earlier run started, by the mark in its environment (root
// alone may read that of a sudo), and whatever came of those.
const leftBy = (mark) => {
  const from = new Map();
  const found = new Set();
  const shut = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid) || +pid === process.pid) continue;
    try {
      from.set(pid, /^.*\) (\S) (\d+)/s.exec(proc(pid, 'stat')).slice(1));
      if (proc(pid, 'environ').split('\0').includes(`${MARK}=${mark}`)) found.add(pid);
    } catch (e) {
      if (e.code === 'EACCES') shut.push(`/proc/${pid}/environ`);
    }
  }
  if (shut.length) for (const m of asRoot('grep', '-lzxsF', `${MARK}=${mark}`, ...shut).matchAll(/\d+/g)) found.add(m[0]);
  for (const pid of found) for (const [p, [, up]] of from) if (up === pid) found.add(p);
  return [...found].filter((pid) => from.get(pid)?.[0] !== 'Z');
};
// Two must never work at once. Each run leaves a note of itself before it
// looks for others', so of any two at least one sees the other: the newer
// stops the older and what that started, and an older one gives way. A run
// that ended well takes its note away, and what it left (a dev server) stays,
// unless this one is to start `fresh`.
const alone = (mark, fresh) => {
  const dir = AT.slice(0, AT.lastIndexOf('/') + 1);
  const start = `${AT}${mark}.`;
  const me = `${start}${String(Date.now()).padStart(15, '0')}.${String(process.pid).padStart(10, '0')}`;
  fs.writeFileSync(me, '');
  const others = fs.readdirSync(dir).map((f) => dir + f).filter((f) => f.startsWith(start) && f !== me);
  for (const f of others) {
    const pid = +f.slice(-10);
    try {
      if (!proc(pid, 'cmdline').includes(MARK)) continue;
    } catch {
      continue;
    }
    if (f > me) throw new Error('a newer run has taken over');
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
  for (let i = 0, left; (others.length || fresh) && (left = leftBy(mark)).length; i++) {
    if (i > 100) throw new Error('an earlier run is still going');
    const shut = left.filter((pid) => {
      try {
        return !process.kill(+pid, 'SIGKILL');
      } catch (e) {
        return e.code === 'EPERM';
      }
    });
    if (shut.length) asRoot('kill', '-9', ...shut);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  for (const f of others) fs.rmSync(f, { force: true });
  return me;
};

const start = (h) => {
  let note;
  try {
    note = alone(h.mark, h.fresh);
    child = spawn(h.cmd, h.args, { cwd: h.cwd, env: { ...process.env, ...h.env, [MARK]: h.mark }, stdio: 'pipe' });
  } catch (e) {
    record('e', Buffer.from(`${e.message}\n`));
    return ended(127, null);
  }
  child.on('error', (e) => {
    record('e', Buffer.from(`${e.message}\n`));
    ended(127, null);
  });
  child.stdin.on('error', () => {});
  child.stdout.on('data', (d) => record('o', d));
  child.stderr.on('data', (d) => record('e', d));
  child.on('exit', (code, signal) => {
    gone = true;
    if (code === 0) fs.rmSync(note, { force: true });
    // Something it left running can hold its output open for ever: so until
    // that has been quiet, or more has come than its own last words could be.
    quiet = Date.now();
    after = 0;
    const wait = () => {
      if (keptSize > FULL) quiet = Date.now();
      if (Date.now() - quiet < 1500 && after < 1 << 20) setTimeout(wait, 250);
      else ended(code, signal);
    };
    wait();
  });
  child.on('close', ended);
};

// What Claude's own input has taken. Nothing is, once Claude has gone, whatever
// becomes of a write on its way.
const say = () => process.stdout.write(`k ${gave}\n`);
const give = (bytes) => {
  child?.stdin.write(bytes, (e) => {
    if (e || gone) return;
    gave += bytes.length;
    say();
  });
};
const take = (bytes) => {
  taken += bytes.length;
  if (child || over) return give(bytes);
  head = Buffer.concat([head, bytes]);
  const nl = head.indexOf(10);
  if (nl < 0) return;
  const rest = head.subarray(nl + 1);
  const h = JSON.parse(head.subarray(0, nl).toString());
  gave = nl + 1;
  start(h);
  if (rest.length) give(rest);
};

const line = (text) => {
  const [what, a, b, c] = text.split(' ');
  if (what === 'i') {
    const bytes = Buffer.from(c ?? '', 'base64');
    // Cut short, or after a gap: it comes again. Some of it may have come before.
    if (bytes.length !== +b || !(+a <= taken)) return;
    if (+a + bytes.length > taken) take(bytes.subarray(taken - a));
    say();
  } else if (what === 'z') {
    if (+a === taken) child?.stdin.end();
  } else if (what === 'a') done(+a);
  else if (what === 'r') {
    done(+b);
    process.stdout.write(`\nR ${a} ${gave}\n`);
    kept.forEach(write);
  } else if (what === 's' && /^[A-Z]{3,4}$/.test(a)) child?.kill(`SIG${a}`);
};

process.stdout.on('error', () => {});
let text = '';
process.stdin.setEncoding('latin1').on('data', (d) => {
  const lines = (text + d).split('\n');
  text = lines.pop();
  lines.forEach(line);
});
setTimeout(() => child || over || process.exit(0), 60_000);
