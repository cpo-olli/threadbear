// The real runner entry point taking over from a draining runner that hands
// its threads across while this one is still starting: main.ts's own
// `adopt`, which the Peers tests' made-up runners can't show (it read a
// variable declared further down, and every such thread was lost to the app
// until a restart). No CLI is ever spawned: claudePath points nowhere.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { makeHarness } from '../helpers/fakes.ts';
import { tmpDir } from '../helpers/tmp.ts';
import { patiently } from '../helpers/patience.ts';
import { readToken } from '../../src/config.ts';
import { connectedHeader } from '../../src/connected-agent.ts';
import { PLUGIN_SCHEMA_V1 } from '../../src/agent-plugins.ts';
import { engineProblem } from '../../src/plugin-engine.ts';
import { PLUGIN_NAMESPACE } from '../../src/plugin-ui.ts';
import { groupAlive } from '../../src/proc.ts';
import { RunnerClient } from '../../src/client.ts';
import { RpcServer } from '../../src/rpc.ts';
import { writeDrainInfo } from '../../src/handover.ts';
import { ErrorCode } from '../../src/protocol.ts';
import { nullLogger } from '../../src/log.ts';

// The real runner on `home`, and what it's said and logged.
function startRunner(t: TestContext, home: string, more: () => string = () => '', env: NodeJS.ProcessEnv = {}) {
  let out = '';
  const proc = spawn(process.execPath, ['src/main.ts'], {
    cwd: path.join(import.meta.dirname, '..', '..'),
    env: {
      ...process.env,
      THREADBEAR_HOME: home,
      THREADBEAR_PORT: '0',
      THREADBEAR_LOG: path.join(home, 'runner.log'),
      THREADBEAR_CLAUDE_PATH: path.join(home, 'no-claude'),
      THREADBEAR_ACCOUNTS_DIR: path.join(home, 'no-accounts'),
      THREADBEAR_CLAUDE_MAIN_DIR: path.join(home, 'no-main'),
      THREADBEAR_CLAUDE_MAIN_JSON: path.join(home, 'no-main.json'),
      THREADBEAR_CODEX_MAIN_DIR: path.join(home, 'no-codex-main'),
      THREADBEAR_TOKEN_STATS_LIMITS: path.join(home, 'no-limits.json'),
      THREADBEAR_CLI_UPDATES: 'off',
      THREADBEAR_SUPERVISED: '',
      THREADBEAR_DEV_RUNNER: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => proc.kill('SIGKILL'));
  proc.stdout.on('data', (d) => (out += d));
  proc.stderr.on('data', (d) => (out += d));
  const logged = () => {
    try {
      return fs.readFileSync(path.join(home, 'runner.log'), 'utf8');
    } catch {
      return '(no log yet)\n';
    }
  };
  // How far it got, said by whichever wait runs out (each well inside the
  // test's own limit, which would say nothing): "started in" has the
  // milliseconds to each step.
  const reached = async (what: string, cond: () => boolean) => {
    await patiently(cond, 20, 60_000);
    const last = logged().split('\n').filter((l) => !/a thread came across|adopted a thread/.test(l)).slice(-25).join('\n');
    assert.ok(cond(), `never ${what}. ${more()}exit code ${proc.exitCode}, signal ${proc.signalCode}\n${out}\n${last}`);
  };
  const listening = async () => {
    await reached('listening', () => /listening on (\d+)/.test(out));
    const url = `ws://127.0.0.1:${/listening on (\d+)/.exec(out)![1]}/rpc`;
    return async () => {
      const client = await RunnerClient.connect(url, readToken(home));
      t.after(() => client.close());
      return client;
    };
  };
  return { logged, reached, listening };
}
const listed = async (client: RunnerClient) => (await client.call<{ threads: { id: string }[] }>('threads.list', { include: ['inbox', 'snoozed', 'archived'] })).threads.map((x) => x.id).sort();

// How many are handed over before the new runner has connected.
const EARLY = 3;

test('threads handed over all through startup are taken in by the real runner', { timeout: 240_000 }, async (t) => {
  const h = makeHarness();
  const { home } = h;
  const token = readToken(home);
  const ids: string[] = [];
  // Each mid-turn, so the older runner keeps it till its turn ends.
  for (let i = 0; i < 40; i++) {
    ids.push(h.runner.create({ text: `Thread ${i}`, accountId: 'claude-3' }).thread.id);
    h.adapter.last.init();
  }
  const turns = [...h.adapter.sessions];
  // The older runner: a process that reads as one, and its drain port here.
  const old = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'main.ts'], { stdio: 'ignore' });
  t.after(() => old.kill('SIGKILL'));
  const left = new Set(ids);
  await h.runner.beginDrain(ids, {
    onHandedOver: (threadId) => {
      left.delete(threadId);
      h.runner.publish({ method: 'drain.handedOver', params: { threadId } });
    },
  });
  // The new runner is still connecting until its last thread's subscribe is
  // answered: that waits until a few turns have ended and been handed over
  // (it can be listening sooner than one takes). The rest end every few ms
  // as it starts.
  let timer: NodeJS.Timeout | undefined;
  const subscribed = new Set<string>();
  const backlog = h.runner.backlog.bind(h.runner);
  h.runner.backlog = (threadId, afterSeq) => {
    const r = backlog(threadId, afterSeq);
    subscribed.add(threadId);
    if (subscribed.size < ids.length || timer) return r;
    timer = setInterval(() => turns.shift()?.result('completed'), 15);
    // The server answers once a promise settles, as for any slow call.
    return patiently(() => ids.length - left.size >= EARLY).then(() => r) as unknown as typeof r;
  };
  const drain = new RpcServer({
    host: '127.0.0.1', port: 0, token, runner: h.runner, log: nullLogger, onlyOwn: true,
    methods: {
      'drain.hello': () => ({ pid: old.pid, version: 'old', threads: ids }),
    },
  });
  t.after(() => (clearInterval(timer), drain.close()));
  const { port } = await drain.listen();
  writeDrainInfo(home, { pid: old.pid!, port, version: 'old', since: new Date().toISOString(), threads: ids, auth: 'challenge' });
  const { logged, reached, listening } = startRunner(t, home, () => `${left.size} threads still on the older runner, ${cameAcross()} of ${ids.length} came across, `);
  const cameAcross = () => logged().match(/a thread came across/g)?.length ?? 0;
  const connect = await listening();
  const inTime = ids.length - left.size;
  await reached('let go of by the older runner', () => !left.size);
  const client = await connect();
  await reached('all taken in', () => cameAcross() === ids.length);
  assert.doesNotMatch(logged(), /could not take in|a step of taking in/);
  assert.ok(inTime >= EARLY, `some while it started (${inTime})`);
  // Its own now: an older runner's are listed too, but its drain port has let go of them all.
  assert.deepEqual(await listed(client), [...ids].sort());
});

// The third review of agents over MCP (31 Dec 2026): a queue starts here before
// most of main.ts has run. Whether agents may reach a thread wasn't known yet,
// and that was taken for no, so what they'd sent was thrown away.
test("what an agent over MCP left waiting goes in as the real runner takes its thread in, held, and never where it's private", { timeout: 240_000, skip: process.platform === 'win32' }, async (t) => {
  const h = makeHarness();
  const { home } = h;
  const token = readToken(home);
  const [cliHome, main, open, secret] = ['cli', 'main', 'open', 'secret'].map((n) => fs.realpathSync(tmpDir(n))) as [string, string, string, string];
  const cli = path.join(cliHome, 'claude');
  fs.writeFileSync(cli, `#!/bin/sh\nHOME='${cliHome}' exec '${process.execPath}' '${path.join(import.meta.dirname, '..', 'helpers', 'fake-sprite-claude.mjs')}' "$@"\n`, { mode: 0o755 });
  const message = `${connectedHeader('Claude')}\n\nsay shipped`;
  const start = (cwd: string) => {
    const { id } = h.runner.create({ text: 'Release', accountId: 'claude-main', cwd, permissionMode: 'full' }).thread;
    h.adapter.last.init();
    return id;
  };
  // Each mid-turn on the older runner: one with the message queued, one with it kept from when
  // the thread was on Codex and the user's own queued, and one whose folder is private by now.
  const [queued, kept, hidden] = [start(open), start(open), start(secret)];
  for (const id of [queued, hidden]) h.runner.send(id, message, [], { notOwner: true, outside: 'mcp', queue: true, ceiling: 'full' });
  h.runner.threads.get(kept)!.rec.heldMail = [{ text: message, at: new Date().toISOString(), source: 'mcp' }];
  h.runner.send(kept, 'say mine', [], { queue: true });
  const ids = [queued, kept, hidden];
  const turns = [...h.adapter.sessions];
  // And one no runner has: hibernating with it queued, its time up while none was running.
  const woken = start(open);
  h.adapter.last.result('completed');
  await patiently(() => h.runner.get(woken).status === 'idle');
  const asleep = structuredClone(h.runner.threads.get(woken)!.rec);
  fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify({ outsideHold: false, experiments: { outsideAgents: true }, models: { privateFolders: [secret] } }));
  const old = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'main.ts'], { stdio: 'ignore' });
  t.after(() => old.kill('SIGKILL'));
  const left = new Set(ids);
  await h.runner.beginDrain(ids, {
    onHandedOver: (threadId) => {
      left.delete(threadId);
      h.runner.publish({ method: 'drain.handedOver', params: { threadId } });
    },
  });
  h.runner.store.save({ ...asleep, snoozedUntil: new Date(Date.now() - 1000).toISOString(), queue: [{ turnId: randomUUID(), text: message, images: [], notOwner: true, outside: 'mcp', ceiling: 'full' }] });
  // All handed over while the new runner is still connecting, so they're the first thing it starts.
  const backlog = h.runner.backlog.bind(h.runner);
  const subscribed = new Set<string>();
  h.runner.backlog = (threadId, afterSeq) => {
    const r = backlog(threadId, afterSeq);
    if (subscribed.add(threadId).size < ids.length) return r;
    for (const s of turns.splice(0)) s.result('completed');
    return patiently(() => !left.size).then(() => r) as unknown as typeof r;
  };
  const drain = new RpcServer({ host: '127.0.0.1', port: 0, token, runner: h.runner, log: nullLogger, onlyOwn: true, methods: { 'drain.hello': () => ({ pid: old.pid, version: 'old', threads: ids, holdsAgents: true }) } });
  t.after(() => drain.close());
  const { port } = await drain.listen();
  writeDrainInfo(home, { pid: old.pid!, port, version: 'old', since: new Date().toISOString(), threads: ids, auth: 'challenge' });
  const { logged, reached, listening } = startRunner(t, home, () => `${left.size} still on the older runner, `, { THREADBEAR_CLAUDE_PATH: cli, THREADBEAR_CLAUDE_MAIN_DIR: main });
  const client = await (await listening())();
  type Row = { type: string; text?: string; outside?: true };
  const rows = new Map<string, Row[]>();
  const said = (id: string, type: string) => (rows.get(id) ?? []).filter((e) => e.type === type).map((e) => e.text ?? '');
  const settled = (id: string) => said(id, 'assistant.text').length > 0 || said(id, 'system.note').some((n) => n.includes('was waiting here'));
  const look = setInterval(() => {
    for (const id of [...ids, woken]) void client.call<{ events: Row[] }>('threads.events', { threadId: id }).then((r) => rows.set(id, r.events)).catch(() => {});
  }, 100);
  t.after(() => clearInterval(look));
  await reached('done with them all', () => [...ids, woken].every(settled));
  const dropped = (id: string) => said(id, 'system.note').filter((n) => n.includes("agents outside Threadbear can't reach this thread any more"));
  assert.deepEqual(ids.map((id) => dropped(id).length), [0, 0, 1]);
  // Known before the first queue starts: none had to wait, with the error that puts up.
  assert.ok(!logged().includes('could not start a queued message'));
  for (const id of [queued, woken]) {
    assert.deepEqual([said(id, 'user.message').at(-1), said(id, 'assistant.text').at(-1)], [message, 'shipped']);
    assert.ok(said(id, 'system.note').some((n) => n.startsWith('An agent outside Threadbear started this')), 'held');
  }
  assert.deepEqual(said(hidden, 'assistant.text'), []);
  const { threads } = await client.call<{ threads: { id: string; outside?: { source: string }; permissionMode: string }[] }>('threads.list', { include: ['inbox', 'snoozed'] });
  assert.deepEqual([...ids, woken].map((id) => threads.find((x) => x.id === id)).map((x) => [x?.outside?.source, x?.permissionMode]), [['mcp', 'auto'], [undefined, 'full'], [undefined, 'full'], ['mcp', 'auto']]);
  // The kept one went along with the user's own.
  assert.deepEqual(said(kept, 'assistant.text'), ['mine']);
  const heard = fs.readdirSync(path.join(cliHome, '.claude', 'projects')).map((f) => (JSON.parse(fs.readFileSync(path.join(cliHome, '.claude', 'projects', f), 'utf8')) as { heard?: string[] }).heard?.join('\n') ?? '');
  assert.equal(heard.filter((x) => x.includes('say mine') && x.includes(message)).length, 1);
});

test("a thread whose record can't be read as the real runner starts is said to be on its way, and is taken in once it can", { timeout: 240_000 }, async (t) => {
  const h = makeHarness();
  const [bad, fine] = ['one', 'two'].map((text) => h.runner.create({ text, accountId: 'claude-3' }).thread.id) as [string, string];
  h.adapter.last.init();
  await h.runner.beginDrain([], { onHandedOver: () => {}, backgroundMs: 0 });
  // A folder in its place can't be read, whoever runs this.
  const file = path.join(h.home, 'threads', bad, 'thread.json');
  fs.renameSync(file, `${file}.was`);
  fs.mkdirSync(file);
  const { reached, listening, logged } = startRunner(t, h.home);
  const client = await (await listening())();
  assert.deepEqual(await listed(client), [fine]);
  await assert.rejects(client.call('threads.send', { threadId: bad, text: 'hi' }), (e: { code: number; message: string }) => e.code === ErrorCode.busy && /still on its way/.test(e.message));
  fs.rmdirSync(file);
  fs.renameSync(`${file}.was`, file);
  await reached('taken in', () => logged().includes('adopted a thread'));
  assert.deepEqual(await listed(client), [bad, fine].sort());
});

// Not a handover, but main.ts's own wiring again: the switch is the plugin's, and what it stops is its section's.
test('turning a plugin off stops a command a section of its is running', { timeout: 240_000, skip: process.platform === 'win32' || engineProblem() }, async (t) => {
  const { home } = makeHarness();
  const root = fs.realpathSync(tmpDir('switched-off'));
  const [slow, pidFile, dir] = ['slow', 'pid', 'plugin'].map((f) => path.join(root, f)) as [string, string, string];
  // Well over what's waited for below, and under the 20 seconds a command may take.
  fs.writeFileSync(slow, `#!/bin/sh\necho $$ > '${pidFile}'\nsleep 60\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, PLUGIN_NAMESPACE), { recursive: true });
  const ours = (f: string) => `${PLUGIN_NAMESPACE}/${f}`;
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ $schema: PLUGIN_SCHEMA_V1, name: 'stats', version: '1.0.0', extensions: { [PLUGIN_NAMESPACE]: { api: 1, ui: ours('ui.json') } } }));
  fs.writeFileSync(path.join(dir, ours('ui.json')), JSON.stringify({ contributions: [{ id: 'reviews', kind: 'section', title: 'Reviews', run: { waiting: [slow] }, read: { script: ours('read.js') }, needs: ['threadSection'] }] }));
  fs.writeFileSync(path.join(dir, ours('read.js')), 'export async function read({ run }) { await run("waiting"); return { items: [] }; }');
  const { reached, listening } = startRunner(t, home);
  const client = await (await listening())();
  await client.call('plugins.add', { dir });
  const [plugin] = (await client.call<{ plugins: { id: string; digest: string; reach: { key: string }[] }[] }>('plugins.reload', {})).plugins;
  await client.call('plugins.trust', { id: plugin!.id, digest: plugin!.digest, reach: plugin!.reach.map((r) => r.key) });
  const read = assert.rejects(client.call('plugins.readSection', { key: 'plugin.stats.reviews' }), /isn't on/);
  await reached('ran the command', () => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').endsWith('\n'));
  const pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
  assert.ok(groupAlive(pid));
  const at = performance.now();
  await client.call('plugins.setEnabled', { id: plugin!.id, enabled: false });
  await read;
  await reached('stopped the command', () => !groupAlive(pid));
  assert.ok(performance.now() - at < 10_000, 'by the switch, not by running out of time');
});
