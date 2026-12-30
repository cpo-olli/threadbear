// The owner's cloud runner is the user's alone (src/cloud-methods.ts): not a
// thread's, and not the runner's own jobs', which a thread can write. A
// sign-in's code is in its state, so they aren't sent that either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloudMethods } from '../../src/cloud-methods.ts';
import { nullLogger } from '../../src/log.ts';
import { ErrorCode, type RpcError } from '../../src/protocol.ts';
import { RpcServer } from '../../src/rpc.ts';
import { RunnerClient } from '../../src/client.ts';
import { makeHarness, tick } from '../helpers/fakes.ts';

test("a schedule's check or a button's command can't use Cloud, or hear its codes; the user's app can", async () => {
  const h = makeHarness();
  const did: string[] = [];
  const run = (name: string) => (...args: unknown[]) => (did.push([name, ...args].join(' ')), {} as never);
  const methods = cloudMethods({
    runner: { state: run('state'), connect: run('connect'), cancel: run('cancel'), create: run('create'), allow: run('allow'), move: run('move'), sprites: run('sprites'), remove: run('remove') },
    codex: { start: run('codex start'), cancel: run('codex cancel') },
    starts: { act: run('act') },
  });
  // A job is one of this runner's own child processes.
  const callers = [[process.pid], undefined];
  const server = new RpcServer({ host: '127.0.0.1', port: 0, token: 'test-token', runner: h.runner, log: nullLogger, methods, callerOf: async () => ({ kind: 'owner', pids: [4242], above: callers.shift() }) });
  const { port } = await server.listen();
  const connect = async () => {
    const c = await RunnerClient.connect(`ws://127.0.0.1:${port}/rpc`, 'test-token');
    const heard: string[] = [];
    c.onNotification((m) => heard.push(m));
    await c.call('auth.whoami');
    return Object.assign(c, { heard });
  };
  const job = await connect();
  const app = await connect();
  try {
    const asks: [string, Record<string, unknown>][] = [
      ['threads.cloudStart', { threadId: 't', action: 'other', email: 'two@example.com' }], ['cloudRunner.state', {}], ['cloudRunner.connect', {}], ['cloudRunner.cancel', {}],
      ['cloudRunner.create', { orgId: 'o', shareLogins: true, size: 'small' }], ['cloudRunner.allow', {}], ['cloudRunner.move', { to: 'iad' }], ['cloudRunner.sprites', {}], ['cloudRunner.remove', { runnerId: 'r' }], ['cloudRunner.codex', { action: 'start' }], ['cloudRunner.codex', { action: 'cancel' }],
    ];
    assert.deepEqual(Object.keys(methods).sort(), [...new Set(asks.map(([m]) => m))].sort());
    for (const [method, params] of asks) await assert.rejects(job.call(method, params), (e: RpcError) => e.code === ErrorCode.notAllowed, method);
    assert.deepEqual(did, []);
    for (const [method, params] of asks) await app.call(method, params);
    assert.deepEqual(did, ['act t other two@example.com', 'state', 'connect', 'cancel', 'create o true small', 'allow', 'move iad', 'sprites', 'remove r false', 'codex start', 'codex cancel']);
    await assert.rejects(app.call('cloudRunner.codex', { action: 'constructor' }), /start or cancel/);
    // Its state, with GitHub's code or Codex's.
    server.notifyClients({ method: 'cloudRunner.changed', params: { state: { fly: { step: 'idle' } } as never } });
    await app.call('cloudRunner.state', {});
    await job.call('auth.whoami');
    await tick();
    assert.deepEqual([app.heard, job.heard], [['cloudRunner.changed'], []]);
  } finally {
    job.close();
    app.close();
    await server.close();
  }
});
