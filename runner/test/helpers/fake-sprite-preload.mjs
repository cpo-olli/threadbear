// Loaded into node inside a fake Sprite (fake-sprites.ts): the paths a real
// one has, by where this one keeps them, and /proc where there isn't one.
import { execFileSync } from 'node:child_process';

const cp = process.getBuiltinModule('node:child_process');
const fs = process.getBuiltinModule('node:fs');

if (process.execArgv.includes('-e') && process.env.FAKE_SPRITE_MAP) {
  const map = JSON.parse(process.env.FAKE_SPRITE_MAP);
  const there = (text) => map.reduce((t, [from, to]) => t.split(from).join(to), text);
  const { spawn } = cp;
  cp.spawn = (cmd, args, o) => spawn(there(cmd), args.map(there), { ...o, ...(o?.cwd ? { cwd: there(o.cwd) } : {}) });
}

if (!fs.existsSync('/proc/self/environ')) {
  const { readdirSync, readFileSync } = fs;
  const ps = (...args) => {
    try {
      return execFileSync('ps', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
    } catch {
      return '';
    }
  };
  // Asked of each in turn it takes seconds: all at once, as they were when listed.
  let said = new Map();
  fs.readdirSync = (at, ...more) => {
    if (at !== '/proc') return readdirSync(at, ...more);
    said = new Map([...ps('eww', '-xo', 'pid=,ppid=,stat=,command=').matchAll(/^ *(\d+) +(\d+) +(\S+) +(.*)$/gm)].map((m) => [m[1], { up: m[2], how: m[3], text: m[4] }]));
    return [...said.keys()];
  };
  fs.readFileSync = (at, ...more) => {
    const [, pid, what] = /^\/proc\/(\d+)\/(environ|stat|cmdline)$/.exec(String(at)) ?? [];
    if (!pid) return readFileSync(at, ...more);
    if (what === 'cmdline') return ps('-ww', '-o', 'command=', '-p', pid);
    const one = said.get(pid);
    if (!one) throw new Error('no such process');
    return what === 'environ' ? one.text.split(' ').join('\0') : `${pid} (it) ${one.how[0]} ${one.up} 0`;
  };
}
