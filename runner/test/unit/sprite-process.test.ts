// A program in a thread's Sprite, as if it were a child process here
// (src/sprite-process.ts, src/sprite-shim.mjs), and the requests that reach
// one (src/sprites-api.ts), against a server that runs them (fake-sprites.ts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { FAKE_PREFIX, FAKE_TOKEN, FakeSprites } from '../helpers/fake-sprites.ts';
import { tmpDir } from '../helpers/tmp.ts';
import { nullLogger } from '../../src/log.ts';
import { isRefused, SpritesClient, SpritesError } from '../../src/sprites-api.ts';
import { SpriteLostError, SpriteProcess, type SpriteProcessOptions } from '../../src/sprite-process.ts';

const skip = process.platform === 'win32' ? 'a Sprite is Linux' : false;
const sprites = new FakeSprites(path.join(tmpDir(), 'cloud'), path.join(tmpDir(), 'hub'));
let base = '';
let client: SpritesClient;
const access = async () => ({ token: FAKE_TOKEN, prefix: FAKE_PREFIX, expiresAt: Date.now() + 1e9 });
before(async () => {
  base = await sprites.listen();
  client = new SpritesClient({ access, base });
});
after(() => sprites.close());

const FAST = { retryMs: 20, retryMaxMs: 100, answerMs: 5_000, killMs: 300 };
let n = 0;
async function start(script: string, over: Partial<SpriteProcessOptions> = {}, name = `${FAKE_PREFIX}${++n}`, mark = name) {
  await client.create(name);
  const errors: string[] = [];
  const proc = new SpriteProcess({
    client,
    log: nullLogger,
    onStderr: (l) => errors.push(l),
    ready: async () => ({ name, command: { cmd: 'node', args: ['-e', script], cwd: '/home/sprite', env: { SECRET: 'sk-not-to-be-seen' }, mark } }),
    timing: FAST,
    ...over,
  });
  const ended = new Promise<{ code: number | null; signal: string | null }>((resolve) => proc.once('exit', (code: number | null, signal: string | null) => resolve({ code, signal })));
  // Nothing is read until it's asked for.
  const all = async () => {
    const parts: Buffer[] = [];
    for await (const d of proc.stdout) parts.push(d as Buffer);
    return Buffer.concat(parts);
  };
  return { name, proc, errors, ended, all };
}
const until = async (ok: () => boolean, ms = 20_000) => {
  const by = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > by) throw new Error(`never: ${String(ok)}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const hash = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const message = (id: string) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'say "uuid":"no"' }, uuid: id })}\n`;
const ECHO = 'process.stdin.pipe(process.stdout)';

test('input goes there and comes back, with its own errors and end', { skip }, async () => {
  const p = await start('process.stdin.on("data", (d) => process.stdout.write(d)).on("end", () => { console.error("two\\nlines " + process.env.SECRET.length); process.exit(3); })');
  p.proc.stdin.write('héllo\n');
  p.proc.stdin.end('bye\n');
  assert.equal((await p.all()).toString(), 'héllo\nbye\n');
  assert.deepEqual(await p.ended, { code: 3, signal: null });
  assert.deepEqual(p.errors, ['two', 'lines 17']);
  assert.equal(p.proc.exitCode, 3);
  assert.equal(sprites.seen.some((s) => s.includes('sk-not-to-be-seen') || s.includes(FAKE_TOKEN)), false, 'no secret in an address or an argument');
});

test('a message far over what one frame holds arrives whole', { skip }, async () => {
  const big = crypto.randomBytes(12 * 1024 * 1024);
  const p = await start(ECHO);
  p.proc.stdin.end(big);
  assert.equal(hash(await p.all()), hash(big));
  assert.deepEqual(await p.ended, { code: 0, signal: null });
});

test('a socket dropped again and again loses and repeats nothing, either way', { skip }, async () => {
  const p = await start(ECHO);
  const sent: Buffer[] = [];
  const reading = p.all();
  let drops = 0;
  const cut = setInterval(() => (drops++, sprites.drop()), 150);
  for (let i = 0; i < 60; i++) {
    const piece = crypto.randomBytes(100_000);
    sent.push(piece);
    if (!p.proc.stdin.write(piece)) await new Promise((r) => p.proc.stdin.once('drain', r));
    // (Spread over the drops.)
    await new Promise((r) => setTimeout(r, 20));
  }
  p.proc.stdin.end();
  const got = await reading;
  clearInterval(cut);
  assert.ok(drops > 5);
  assert.equal(got.length, 6_000_000);
  assert.equal(hash(got), hash(Buffer.concat(sent)));
  assert.deepEqual(await p.ended, { code: 0, signal: null });
});

test('what it says while nobody is there, and its end, are heard on getting back', { skip }, async () => {
  let away = false;
  sprites.refuse = (method) => (away && method === 'WS' ? { status: 503, code: 'unavailable' } : undefined);
  const p = await start('process.stdin.once("data", () => { process.stdout.write("x".repeat(3e6) + "end"); process.exitCode = 5; process.stdin.destroy(); })');
  await until(() => sprites.running(p.name) === 1);
  p.proc.stdin.write('go');
  away = true;
  sprites.drop();
  // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- it says it all to nobody meanwhile
  await new Promise((r) => setTimeout(r, 300));
  away = false;
  sprites.refuse = undefined;
  const got = await p.all();
  assert.equal(got.length, 3e6 + 3);
  assert.equal((await p.ended).code, 5);
});

test('one that is not read is held back there, not held here', { skip }, async () => {
  const p = await start('let n = 0; const go = () => { while (n < 400) { n++; if (!process.stdout.write("y".repeat(1e5))) return process.stdout.once("drain", go); } require("fs").writeFileSync("done", ""); }; go(); process.on("beforeExit", () => {})');
  const done = () => fs.existsSync(sprites.at(p.name, '/home/sprite/done'));
  // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- it mustn't get done, so there's nothing to wait for
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(done(), false, '40 MB with nobody reading');
  assert.equal((await p.all()).length, 4e7);
  assert.equal(done(), true);
});

test('stopping it stops it there', { skip }, async () => {
  const p = await start('process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("up")');
  const abort = new AbortController();
  const q = await start('setInterval(() => {}, 1000); console.log("up")', { signal: abort.signal });
  const stubborn = await start('process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("up")', { signal: abort.signal });
  await Promise.all([p, q, stubborn].map((x) => until(() => sprites.running(x.name) === 1)));
  await Promise.all([p, q, stubborn].map((x) => once(x.proc.stdout, 'readable')));
  p.proc.kill('SIGKILL');
  assert.deepEqual(await p.ended, { code: null, signal: 'SIGKILL' });
  abort.abort();
  assert.equal((await q.ended).signal, 'SIGTERM');
  assert.equal((await stubborn.ended).signal, 'SIGKILL');
  await until(() => [p, q, stubborn].every((x) => sprites.running(x.name) === 0));
});

test('one that could not be got back to is stopped, and the next run of the same work stops what it left', { skip }, async () => {
  // It lives through its own shim, as something in its own group would.
  const work = 'require("child_process").spawn("node", ["-e", "setInterval(() => require(\'fs\').appendFileSync(\'beats\', process.pid + \' \'), 50)"], { detached: true, stdio: "ignore" }).unref(); setInterval(() => {}, 1000)';
  const p = await start(work, { timing: { ...FAST, giveUpMs: 400 } });
  const beats = () => (fs.existsSync(sprites.at(p.name, '/home/sprite/beats')) ? fs.readFileSync(sprites.at(p.name, '/home/sprite/beats'), 'utf8') : '');
  await until(() => beats().length > 0);
  sprites.refuse = () => ({ status: 503, code: 'unavailable' });
  sprites.drop();
  await p.ended;
  assert.ok(p.proc.failure instanceof SpriteLostError);
  sprites.refuse = undefined;
  const was = beats().length;
  await until(() => beats().length > was);
  const next = await start('console.log("alone")', {}, p.name);
  assert.equal((await next.all()).toString(), 'alone\n');
  const now = beats();
  // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- it mustn't beat again, so there's nothing to wait for
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(beats(), now, 'the first one has stopped');
});

test('one that is killed there, as a Sprite out of memory does, ends here at once', { skip }, async () => {
  const p = await start('console.log("up"); setInterval(() => {}, 1000)');
  await until(() => sprites.running(p.name) === 1);
  const [session] = await client.sessions(p.name);
  await client.kill(p.name, session!.id);
  await p.ended;
  assert.ok(p.proc.failure instanceof SpriteLostError);
  await client.kill(p.name, session!.id);
});

test('what makes no sense ends it, and is never taken for what it said', { skip }, async () => {
  for (const [what, mangle] of [
    ['a record out of turn', () => Buffer.from('o 9 2\nhi')],
    ['a size over the most', () => Buffer.from('o 1 99999999999\n')],
    ['no record at all', () => Buffer.alloc(100, 'z')],
    ['input it was never given', () => Buffer.from('k 999999\n')],
  ] as const) {
    sprites.mangle = (b) => (b.includes('o 1 ') ? mangle() : b);
    const p = await start('console.log("hi"); setInterval(() => {}, 1000)');
    assert.equal((await p.all()).toString(), '', what);
    await p.ended;
    assert.ok(p.proc.failure instanceof SpriteLostError, what);
    await until(() => sprites.running(p.name) === 0);
  }
  sprites.mangle = undefined;
});

test('one that sends on whatever it is told is stopped, before it fills this machine', { skip }, async () => {
  // Held as a runner busy with a file it asked for holds it, or not read at all.
  for (const hold of [true, false]) {
    sprites.instead = ['node', '-e', 'let n = 0; const d = "x".repeat(65536); const go = () => { while (process.stdout.write(`o ${++n} ${d.length}\\n${d}`)); process.stdout.once("drain", go); }; go()'];
    const p = await start('');
    let most = 0;
    if (hold) (p.proc.hold(true), p.proc.stdout.on('data', () => {}));
    const look = setInterval(() => (most = Math.max(most, p.proc.stdout.readableLength + (p.proc as unknown as { waitingSize: number }).waitingSize)), 1);
    await p.ended;
    clearInterval(look);
    assert.ok(p.proc.failure instanceof SpriteLostError);
    assert.ok(most < 9 * 1024 * 1024, `${most}`);
    await until(() => sprites.running(p.name) === 0);
  }
  sprites.instead = undefined;
});

test('nor can an answer to coming back that never ends', { skip }, async () => {
  sprites.instead = ['node', '-e', 'process.stdin.on("data", (d) => { const w = /r (\\w{32}) /.exec(String(d))?.[1]; if (!w) return; process.stdout.write(`\\nR ${w} `); const go = () => { while (process.stdout.write("1".repeat(65536))); process.stdout.once("drain", go); }; go(); })'];
  const p = await start('', { timing: { ...FAST, answerMs: 60_000 } });
  await until(() => sprites.running(p.name) === 1);
  // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- it has to have been told which command it's on, which nothing here shows
  await new Promise((r) => setTimeout(r, 200));
  sprites.drop();
  await p.ended;
  sprites.instead = undefined;
  assert.ok(p.proc.failure instanceof SpriteLostError);
});

test('one stopped before Sprites has said which command it is, is stopped there too', { skip }, async () => {
  sprites.nameMs = 400;
  // With its socket still on the way, and with it open.
  for (const open of [false, true]) {
    const p = await start('setInterval(() => {}, 1000)');
    await until(() => sprites.running(p.name) === 1);
    if (open) await until(() => (p.proc as unknown as { ws?: unknown }).ws !== undefined);
    p.proc.kill('SIGKILL');
    await p.ended;
    await until(() => sprites.running(p.name) === 0, 5_000);
  }
  sprites.nameMs = 0;
});

test('of two runs of the same work at once, one is left', { skip }, async () => {
  const name = `${FAKE_PREFIX}both`;
  const beat = 'setInterval(() => require("fs").appendFileSync("beats", process.pid + "\\n"), 30)';
  const both = await Promise.all([start(beat, {}, name), start(beat, {}, name)]);
  await Promise.race(both.map((p) => p.ended));
  // Each stretch of one's beats: one that stopped mustn't be heard again once the other has begun.
  const turns = () => (fs.existsSync(sprites.at(name, '/home/sprite/beats')) ? fs.readFileSync(sprites.at(name, '/home/sprite/beats'), 'utf8').trim().split('\n') : []);
  await until(() => turns().slice(-30).length === 30 && new Set(turns().slice(-30)).size === 1);
  const all = turns();
  assert.equal(all.filter((x, i) => x !== all[i - 1]).length, new Set(all).size);
  assert.equal(sprites.running(name), 1);
  for (const p of both) p.proc.kill('SIGKILL');
});

test('its last words are whole when something it left holds its output open', { skip }, async () => {
  const p = await start('require("child_process").spawn("sleep", ["20"], { stdio: ["ignore", "inherit", "ignore"], detached: true }).unref(); process.stdout.write("x".repeat(9e6) + "end", () => process.exit(0))');
  const got = await p.all();
  assert.equal(got.length, 9e6 + 3);
  assert.equal(got.subarray(-3).toString(), 'end');
  assert.equal((await p.ended).code, 0);
});

test('it is known which messages its input took', { skip }, async () => {
  const giveUp = { timing: { ...FAST, giveUpMs: 300 } };
  // Never reached: none was so much as said.
  sprites.refuse = (m) => (m === 'WS' ? { status: 503, code: 'unavailable' } : undefined);
  const never = await start(ECHO, giveUp);
  never.proc.stdin.write(message('one'));
  await never.ended;
  assert.deepEqual(never.proc.unheard(['one']), ['one']);
  sprites.refuse = undefined;
  // One it took, then one said to a line that had gone.
  const p = await start(ECHO, giveUp);
  p.proc.stdin.write(message('one'));
  await once(p.proc.stdout, 'readable');
  await until(() => p.proc.unheard(['one']).length === 0);
  sprites.deaf = true;
  p.proc.stdin.write(message('two'));
  assert.deepEqual(p.proc.unheard(['one', 'two']), ['two']);
  sprites.refuse = () => ({ status: 503, code: 'unavailable' });
  sprites.drop();
  await until(() => (p.proc as unknown as { ws?: unknown }).ws === undefined);
  p.proc.stdin.write(message('three'));
  await p.ended;
  sprites.refuse = undefined;
  sprites.deaf = false;
  assert.deepEqual(p.proc.unheard(['one', 'two', 'three']), ['two', 'three']);
});

// Neon's review: Claude ends as a message is on its way to it.
test('what reaches a Claude that has ended was not taken by it', { skip }, async () => {
  // Its output is held open, so there's a while between its end and the run's.
  const p = await start('require("child_process").spawn("sleep", ["20"], { stdio: ["ignore", "inherit", "ignore"], detached: true }).unref(); console.log(process.pid); process.stdin.on("data", () => process.exit(0))');
  const [pid] = (await once(p.proc.stdout, 'data')) as [Buffer];
  p.proc.stdin.write(message('one'));
  await until(() => !alive(Number(pid)));
  p.proc.stdin.write(message('two'));
  assert.equal((await p.ended).code, 0);
  assert.deepEqual(p.proc.unheard(['one', 'two']), ['two']);
});

test('how it ended counts, though its Sprite went before that was looked at', { skip }, async () => {
  const p = await start('process.stdout.write("x".repeat(3e6), () => process.exit(3))');
  p.proc.hold(true);
  const inside = p.proc as unknown as { waiting: { type: string }[]; frame(bytes: Buffer): void };
  await until(() => inside.waiting.some((r) => r.type === 'x'));
  // The shim gives up on being heard a minute after.
  inside.frame(Buffer.from([3]));
  assert.deepEqual([(await p.ended).code, p.proc.failure], [3, undefined]);
});

test('a program that is not there says so', { skip }, async () => {
  const p = await start('', { ready: async () => ({ name: `${FAKE_PREFIX}none`, command: { cmd: 'no-such-program', args: [], cwd: '/home/sprite', env: {}, mark: 'x' } }) }, `${FAKE_PREFIX}none`);
  assert.equal((await p.ended).code, 127);
  assert.match(p.errors.join('\n'), /ENOENT/);
});

test('names are ours alone, and an error says only their short code', { skip }, async () => {
  const code = async (p: Promise<unknown>) => {
    const e = await p.then(() => assert.fail('it worked'), (e: unknown) => e);
    assert.ok(e instanceof SpritesError);
    const all = `${e.message} ${e.stack} ${JSON.stringify(e)} ${String(e.cause)}`;
    assert.equal(/fm2_fake|sk-hidden|127\.0\.0\.1/.test(all), false, all);
    return e.code;
  };
  for (const name of ['someone-elses', '../sprites', `${FAKE_PREFIX}../x`, `${FAKE_PREFIX}a/exec`, '', `${FAKE_PREFIX}A`]) assert.equal(await code(client.destroy(name)), 'notOurs');
  assert.equal(await code(client.run(`${FAKE_PREFIX}nowhere`, ['true'], { env: { K: 'sk-hidden' } })), 'not_found');
  assert.equal(await code(new SpritesClient({ access: async () => undefined, base }).list()), 'noKey');
  assert.equal(await code(new SpritesClient({ access: () => Promise.reject(new Error('sk-hidden')), base }).list()), 'keyUnknown');
  assert.equal(await code(new SpritesClient({ access: async () => ({ token: 'fm2_fake_old', prefix: FAKE_PREFIX, expiresAt: 0 }), base }).list()), 'refused');
  assert.equal(await code(new SpritesClient({ access: async () => ({ token: 'fm2_fake_old', prefix: FAKE_PREFIX, expiresAt: 0 }), base }).socket(`${FAKE_PREFIX}1`, { argv: ['true'] })), 'refused');
  assert.equal(await code(new SpritesClient({ access, base: 'http://127.0.0.1:9/sk-hidden' }).list()), 'unreachable');
  assert.equal(await code(new SpritesClient({ access, base: 'http://127.0.0.1:9/sk-hidden' }).socket(`${FAKE_PREFIX}1`, { argv: ['true'] })), 'unreachable');
  sprites.refuse = () => ({ status: 429, code: 'Not a code: fm2_fake' });
  assert.equal(await code(client.list()), 'refused');
  sprites.refuse = undefined;
  // Never asked with a key that has run out.
  const asked = sprites.calls.length;
  assert.equal(await code(new SpritesClient({ access: async () => ({ token: FAKE_TOKEN, prefix: FAKE_PREFIX, expiresAt: 0, expired: true }), base }).list()), 'keyExpired');
  assert.equal(sprites.calls.length, asked);
  // Whether it's the key that won't do, by Fly's words for that, or the account (docs.fly.io/sprites/sprites-2).
  for (const [status, body, key] of [
    [401, { says: 'token expired' }, true], [403, { says: 'token does not allow this request: sprite_action_not_allowed (:stop)' }, true], [403, { says: 'this token cannot choose sprite labels' }, true],
    [403, { code: 'sprite_spend_limit_reached' }, false], [403, { code: 'billing_required' }, false], [402, { code: 'free_plan_limit' }, false], [403, { says: 'Forbidden' }, false],
  ] as const) {
    sprites.refuse = () => ({ status, ...body });
    assert.equal(isRefused(await client.list().catch((e: unknown) => e)), key, JSON.stringify([status, body]));
  }
  sprites.refuse = undefined;
  // What isn't a whole list is never taken for one: a Sprite not in it would be taken for gone.
  for (const body of [{}, { sprites: null }, { sprites: [], has_more: true }]) {
    const server = http.createServer((_req, res) => res.end(JSON.stringify(body)));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    server.unref();
    assert.equal(await code(new SpritesClient({ access, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }).list()), 'badAnswer', JSON.stringify(body));
    server.close();
  }
});

test('made once however often it is asked, listed whole, gone when it is', { skip }, async () => {
  const names = [1, 2, 3, 4, 5].map((i) => `${FAKE_PREFIX}list-${i}`);
  for (const name of [...names, names[0]!]) await client.create(name);
  assert.deepEqual((await client.list()).filter((x) => x.includes('-list-')), names);
  for (const name of [...names, names[0]!]) await client.destroy(name);
  assert.equal(await client.get(names[0]!), undefined);
  assert.deepEqual((await client.list()).filter((x) => x.includes('-list-')), []);
});
