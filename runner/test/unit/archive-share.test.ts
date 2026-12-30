// Sending this computer's threads to Convex for the others to search
// (archive-share.ts): with thread search on, and only where the user turned
// that on themselves since 29 Dec 2026, or the computer was sending before
// (from 24 Dec that had a switch of its own). What it stops and starts is
// archive-schedule-shared.test.ts's; whose word Convex goes by,
// user-prefs.test.ts's and archive-backend.test.ts's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from '../helpers/tmp.ts';
import { archiveSwitches, ShareNote } from '../../src/archive-share.ts';
import { EXPERIMENTS } from '../../src/experiments.ts';
import { SettingsService, settingsMethods } from '../../src/settings.ts';
import { usersOnly } from '../../src/archive-access.ts';
import { RpcServer } from '../../src/rpc.ts';
import { RunnerClient } from '../../src/client.ts';
import { threadOfSocket } from '../../src/peer.ts';
import { nullLogger } from '../../src/log.ts';
import { makeHarness } from '../helpers/fakes.ts';
import { loadConfig, readRunnerJson } from '../../src/config.ts';

const homeWith = (json?: object) => {
  const home = tmpDir();
  if (json) fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify(json));
  return home;
};
const settingsAt = (home: string) => new SettingsService({ config: loadConfig({ THREADBEAR_HOME: home }, { readOnly: true }), publish: () => undefined });
const experiments = (home: string) => readRunnerJson(home).experiments;
// Whether it searches, sends, says it sends as the user turned it on, and what the heartbeat says.
const at = (home: string, copy = false) => {
  const s = archiveSwitches(home, copy);
  return [s.searches(), s.sends(), s.byUser(), s.here()];
};
const [NOTHING, SENDS, CHOSEN] = [[true, false, false, 'here'], [true, true, false, 'shared'], [true, true, true, 'shared']];
const USER = { user: true };
// Its text goes nowhere from a thread or a recipe turning search on.
const OTHERS = [undefined, { user: false }];
const again = (home: string, by: { user: boolean } | undefined) => {
  for (const archiveSearch of [false, true]) settingsAt(home).update({ experiments: { archiveSearch } }, by);
};
// What a runner of 24 to 28 Dec 2026, gone back to, makes of the file: a missing key is one that was sharing all along.
const olderSends = (home: string) => experiments(home)?.archiveShare === undefined || experiments(home)!.archiveShare === true;

test('there is one switch: thread search. The one there was for sending is no setting any more, and an app that still has it changes nothing', () => {
  assert.ok(EXPERIMENTS.some((x) => x.id === 'archiveSearch') && !EXPERIMENTS.some((x) => x.id === 'archiveShare'));
  const home = homeWith({ experiments: { archiveSearch: true, archiveShare: false } });
  const settings = settingsAt(home);
  assert.ok(!settings.get().experiments.some((x) => x.id === 'archiveShare'));
  settings.update({ experiments: { archiveShare: true } }, USER);
  assert.throws(() => settings.update({ experiments: { archiveShareByUser: true } }, USER), /No experiment called/);
  assert.deepEqual([experiments(home), at(home)], [{ archiveSearch: true, archiveShare: false }, NOTHING]);
});

test('an update starts no sending: with no old key, or any but true, nothing goes; with true it goes on, but never as the user chose it', () => {
  for (const [archiveShare, want] of [[undefined, NOTHING], [false, NOTHING], ['yes', NOTHING], ['true', NOTHING], [1, NOTHING], [null, NOTHING], [{}, NOTHING], [true, SENDS]] as const) {
    const home = homeWith({ experiments: { archiveSearch: true, ...(archiveShare === undefined ? {} : { archiveShare }) } });
    const was = experiments(home);
    assert.deepEqual(at(home), want, JSON.stringify(archiveShare));
    // Another experiment switched, or thread search said to be on that is on already.
    settingsAt(home).update({ experiments: { council: true, archiveSearch: true } }, USER);
    assert.deepEqual([at(home), experiments(home)], [want, { ...was, council: true }]);
  }
  for (const json of [undefined, {}, { experiments: {} }]) assert.deepEqual(at(homeWith(json)), [false, false, false, 'off']);
  // A copy of a real data folder sends nothing, whatever that one does.
  assert.deepEqual(at(homeWith({ experiments: { archiveSearch: true, archiveShare: true, archiveShareByUser: true } }), true), NOTHING);
});

test('thread search turned on by the user sends from then on, whatever the old key was, written for an older runner too; off, it ends', () => {
  for (const old of [{}, { archiveShare: false }, { archiveShare: true }]) {
    const home = homeWith({ experiments: { archiveSearch: true, ...old } });
    settingsAt(home).update({ experiments: { archiveSearch: false } }, USER);
    assert.deepEqual([at(home), experiments(home)], [[false, false, false, 'off'], { archiveSearch: false, archiveShare: false, archiveShareByUser: false }]);
    settingsAt(home).update({ experiments: { archiveSearch: true } }, USER);
    // Always said: one of 24 to 28 Dec 2026, gone back to in the middle of the look at what it sent before, takes none for shared all along and skips the rest of it.
    assert.deepEqual([at(home), experiments(home)], [CHOSEN, { archiveSearch: true, archiveShare: true, archiveShareByUser: true }], JSON.stringify(old));
  }
  const fresh = homeWith();
  settingsAt(fresh).update({ experiments: { archiveSearch: true } }, USER);
  assert.deepEqual([at(fresh), experiments(fresh)], [CHOSEN, { archiveSearch: true, archiveShare: true, archiveShareByUser: true }]);
});

test("a thread or a recipe turning thread search on sends nothing the user hadn't: search here alone, for an older runner too", () => {
  for (const by of OTHERS) {
    // Never on, on since before with nothing sent, and sending since before with no choice of the user's behind it.
    for (const old of [undefined, { archiveSearch: true }, { archiveSearch: true, archiveShare: false }, { archiveSearch: true, archiveShare: true }]) {
      const home = homeWith(old && { experiments: old });
      if (!old) settingsAt(home).update({ experiments: { archiveSearch: true } }, by);
      else again(home, by);
      assert.deepEqual([at(home), olderSends(home)], [NOTHING, false], JSON.stringify(old));
    }
    // Where the user had: off, it stops, and on again it follows them.
    const home = homeWith();
    settingsAt(home).update({ experiments: { archiveSearch: true } }, USER);
    settingsAt(home).update({ experiments: { archiveSearch: false } }, by);
    assert.deepEqual(at(home).slice(0, 1).concat(at(home).slice(2)), [false, false, 'off']);
    settingsAt(home).update({ experiments: { archiveSearch: true } }, by);
    assert.deepEqual(at(home), CHOSEN);    // Switched off by the switch of 24 to 28 Dec 2026, on a runner of then gone back to: that stands too.
    const back = homeWith({ experiments: { archiveSearch: true, archiveShare: false, archiveShareByUser: true } });
    again(back, by);
    assert.deepEqual([at(back), olderSends(back)], [NOTHING, false]);
    // The user's own off is their last word.
settingsAt(home).update({ experiments: { archiveSearch: false } }, USER);
    settingsAt(home).update({ experiments: { archiveSearch: true } }, by);
    assert.deepEqual([at(home), olderSends(home)], [NOTHING, false]);
  }
});

test('who the user is, over a connection: the app or a terminal of theirs, not what a thread or the runner started', async () => {
  const home = homeWith();
  const settings = settingsAt(home);
  // Over a connection: the app or a terminal may, and clear what another computer sent; what this runner (or one draining) started, a schedule's check say, may not.
  let calls = 0;
  const h = makeHarness();
  const over = async (server: RpcServer, does: (c: RunnerClient) => Promise<void>) => {
    const { port } = await server.listen();
    const client = await RunnerClient.connect(`ws://127.0.0.1:${port}/rpc`, 't');
    try {
      await does(client);
    } finally {
      client.close();
      await server.close();
    }
  };
  const offOn = async (c: RunnerClient) => {
    for (const archiveSearch of [false, true]) await c.call('settings.update', { experiments: { archiveSearch } });
  };
  for (const [above, user] of [[[700, process.pid], false], [[700, 4242], false], [[700, 600], true], [undefined, true]] as const) {
    fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify({ experiments: { archiveSearch: true, archiveShare: true } }));
    await over(new RpcServer({ host: '127.0.0.1', port: 0, token: 't', runner: h.runner, log: nullLogger, methods: { ...settingsMethods(settings), 'runners.clearArchive': (_p, by) => (usersOnly(by), calls++, {}) }, callerOf: async () => ({ kind: 'owner', pids: [700], ...(above ? { above: [...above] } : {}) }), isDrainingPid: (pid) => pid === 4242 }), async (client) => {
      await offOn(client);
      const clear = client.call('runners.clearArchive', {});
      if (user) await clear;
      else await assert.rejects(clear, /is the user's to/);
      assert.deepEqual(at(home), user ? CHOSEN : NOTHING);
    });
  }
  assert.equal(calls, 2);
  // A thread by its key, whatever its access.
  fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify({ experiments: { archiveSearch: true, archiveShare: true } }));
  await over(new RpcServer({ host: '127.0.0.1', port: 0, token: 't', runner: h.runner, log: nullLogger, methods: settingsMethods(settings), gate: { check: (_id: string, _m: string, p: object) => p } as never, callerOf: async () => ({ kind: 'thread', threadId: 't1' }) }), offOn);
  assert.deepEqual(at(home), NOTHING);
});

test("a process this runner started, a schedule's check say, is found to be under it", async () => {
  const table = async () => [{ pid: 900, ppid: 800, pgid: 800 }, { pid: 800, ppid: process.pid, pgid: 800 }, { pid: process.pid, ppid: 1, pgid: process.pid }, { pid: 700, ppid: 600, pgid: 700 }, { pid: 600, ppid: 1, pgid: 600 }];
  const at = async (pid: number) => threadOfSocket({ localAddress: '127.0.0.1', localPort: 1, remoteAddress: '127.0.0.1', remotePort: 2 } as never, { registry: { threadOfPid: () => undefined }, known: () => false, log: nullLogger, platform: 'darwin', lsof: async () => [pid], table, includeOwnerPids: true });
  assert.deepEqual(await at(900), { kind: 'owner', pids: [900], above: [900, 800, process.pid] });
  assert.deepEqual(await at(700), { kind: 'owner', pids: [700], above: [700, 600] });
});

test('what was noted: shared but not said yet, said, and off with when, over a restart; one from before it said when is taken as said', () => {
  const home = tmpDir();
  const at = () => { const n = new ShareNote(home); return [n.none(), n.has(), n.held(), n.offAt()]; };
  const note = new ShareNote(home);
  assert.deepEqual(at(), [true, false, false, undefined]);
  note.add();
  assert.deepEqual(at(), [false, true, true, undefined]);
  note.tell();
  note.add();
  assert.deepEqual(at(), [false, true, false, undefined]);
  // Switched off, seen but not answered: held once it's on again.
  note.leave();
  assert.deepEqual(at(), [false, true, false, undefined]);
  note.add();
  assert.deepEqual(at(), [false, true, true, undefined]);
  note.tell();
  note.add(true);
  assert.deepEqual(at(), [false, true, true, undefined]);
  note.off(1234);
  assert.deepEqual(at(), [false, false, false, 1234]);
  note.off(undefined);
  assert.deepEqual(at(), [false, false, false, undefined]);
  fs.writeFileSync(path.join(home, 'archive-search', 'shared'), '');
  assert.deepEqual(at(), [false, true, false, undefined]);
});

test("what was said with a key of its own is said with that key alone: not with another, nor one that wasn't noted", () => {
  const home = tmpDir();
  const note = () => new ShareNote(home);
  assert.equal(note().said(undefined), false);
  note().add();
  assert.deepEqual([note().said(undefined), note().said('key-1')], [false, false], 'held');
  note().tell('key-1');
  assert.deepEqual([note().held(), note().said('key-1'), note().said('key-2'), note().said(undefined)], [false, true, false, true]);
  note().tell('key-2');
  assert.deepEqual([note().said('key-1'), note().said('key-2')], [false, true]);
  // Noted before 29 Dec 2026, or on the main computer: with none.
  note().tell();
  assert.deepEqual([fs.readFileSync(path.join(home, 'archive-search', 'shared'), 'utf8'), note().said(undefined), note().said('key-1')], ['on', true, false]);
  for (const gone of ['telling', 'off'] as const) {
    note().tell('key-1');
    if (gone === 'off') note().off(1);
    else note().leave();
    assert.deepEqual([note().said('key-1'), note().said(undefined)], [false, false], gone);
  }
});
