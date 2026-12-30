// A thread in a Sprite (src/cloud-sprites.ts) says it named a file of this
// machine's. What a Sprite says is made safe where it comes in
// (sprite-tools.ts, spriteEvent); this is as if none of it had been: whatever
// reads a file because an event names it has only the thread's own media
// folder to read from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeHarness, tick, tmpDir } from '../helpers/fakes.ts';
import { makePng } from '../helpers/png.ts';
import { LivePagesStore, wireLivePages, type LivePagesDeps } from '../../src/live-pages-store.ts';
import { nullLogger } from '../../src/log.ts';
import { ConvexSync, LIVE_PAGES_API_VERSION, REPLY_IMAGES_API_VERSION } from '../../src/sync.ts';

const PAGE = '<!doctype html><title>x</title><p>hi</p>';
const PIN = 'mcp__threadbear__pin';

function setup() {
  const h = makeHarness();
  const { thread } = h.runner.create({ text: 'go', cwd: h.cfg.defaults.cwd, accountId: 'claude-3' });
  const media = h.store.mediaDir(thread.id);
  fs.mkdirSync(path.join(media, 'deep'), { recursive: true });
  // This machine's, and the thread's own.
  const cloud = tmpDir();
  fs.writeFileSync(path.join(cloud, 'private.png'), makePng(2, 2));
  fs.writeFileSync(path.join(cloud, 'private.html'), PAGE);
  const own = path.join(media, 'own.png');
  fs.writeFileSync(own, makePng(3, 3));
  fs.writeFileSync(path.join(media, 'own.html'), PAGE);
  fs.symlinkSync(path.join(cloud, 'private.png'), path.join(media, 'link.png'));
  fs.symlinkSync(cloud, path.join(media, 'folder'));
  h.runner.sprites = { holds: () => true, owner: () => thread.id, looseEnds: async () => [], gitHubRepo: () => undefined, reachable: async () => true, has: () => true, place: () => undefined, host: () => assert.fail('not started'), beside: () => undefined, startBeside: () => {}, goesHere: () => false, forgo: () => {} };
  // Every way to name one of this machine's.
  const theirs = (name: string) => [path.join(cloud, name), `file://${path.join(cloud, name)}`, path.join(media, '..', '..', '..', path.relative(path.resolve(media, '../../..'), path.join(cloud, name))), path.join(media, 'folder', name)];
  const session = h.adapter.sessions.at(-1)!;
  const pin = (id: string, file: string) => session.sink.output({ kind: 'event', event: { type: 'tool.call', itemId: id, name: PIN, kind: 'other', title: 'pin', input: { path: file } } });
  session.init();
  return { h, id: thread.id, session, media, cloud, own, theirs, pin };
}

test('no picture or page of this machine goes to the phone, and its own do', async () => {
  const { h, id, session, media, own, theirs, pin } = setup();
  const uploads: Uint8Array[] = [];
  const added: string[] = [];
  const looked: unknown[] = [];
  const sync = new ConvexSync({
    config: { enabled: true, url: 'https://x.convex.cloud', runnerId: 'r1' }, key: 'k', runner: h.runner, version: '0', startedAt: '2026-11-01T00:00:00.000Z', clock: h.clock, log: nullLogger,
    post: async (_kind, fn, args) => {
      if (fn === 'sync:heartbeat') return { apiVersion: Math.max(REPLY_IMAGES_API_VERSION, LIVE_PAGES_API_VERSION) };
      if (fn === 'sync:replyImages') return [];
      if (fn === 'sync:iconUploadUrl') return 'https://upload.example/u';
      if (fn === 'sync:addReplyImage') added.push(path.basename(args.path as string));
      return null;
    },
    upload: async (_url, bytes) => `st_${uploads.push(bytes)}`,
  });
  (sync as unknown as { scrubber: { known: { lookSoon: (dir: unknown) => void } } }).scrubber.known.lookSoon = (dir) => void looked.push(dir);
  sync.start();
  await tick(20);
  await sync.flushNow();
  const bad = [...theirs('private.png'), ...theirs('private.html'), path.join(media, 'link.png')];
  session.text('m1', [...bad, own, path.join(media, 'own.html')].map((p) => `![x](${p})`).join('\n'));
  for (const [i, p] of [...theirs('private.png'), path.join(media, 'link.png'), own].entries()) pin(`p${i}`, p);
  session.sink.output({ kind: 'event', event: { type: 'tool.call', itemId: 'env', name: 'Read', kind: 'read', title: '.env', input: { file_path: '/root/.env' } } });
  session.result('completed');
  await tick(20);
  for (let i = 0; i < 5; i++) await sync.flushNow();
  await sync.stop();
  assert.deepEqual([...new Set(added)].sort(), ['own.html', 'own.png']);
  assert.ok(uploads.length && uploads.every((b) => Buffer.from(b).equals(makePng(3, 3)) || Buffer.from(b).toString() === PAGE));
  assert.deepEqual(looked, [], 'nor is a folder of this machine looked into');
  // The same looked back through, as a start does.
  assert.equal(h.runner.filesOnlyIn(id), media);
});

test('nor into Live pages, Highlights, a pin or a review', async () => {
  const { h, id, session, media, cloud, own, theirs, pin } = setup();
  const store = new LivePagesStore({ clock: h.clock, log: nullLogger, file: path.join(tmpDir(), 'pages.json'), thread: () => ({ title: 't', projects: [] }) } as unknown as LivePagesDeps);
  wireLivePages(h.runner, store);
  const pages = [...theirs('private.html'), path.join(media, 'own.html')];
  session.text('m1', pages.map((p) => `![x](${p}) [y](${p})`).join('\n'));
  for (const [i, p] of pages.entries()) pin(`p${i}`, p);
  session.sink.output({ kind: 'event', event: { type: 'tool.call', itemId: 'w', name: 'Write', kind: 'write', title: 'w', input: { file_path: path.join(cloud, 'private.html') } } });
  session.sink.output({ kind: 'event', event: { type: 'tool.call', itemId: 'o', name: 'Bash', kind: 'command', title: 'o', input: { command: `open ${path.join(cloud, 'private.html')}` } } });
  session.result('completed');
  assert.deepEqual(store.list().map((p) => p.path), [path.join(media, 'own.html')]);
  assert.deepEqual(h.runner.highlights(id).highlights.flatMap((x) => x.path ?? []), [path.join(media, 'own.html')]);
  for (const file of [...theirs('private.png'), path.join(media, 'link.png')]) {
    await assert.rejects(h.runner.pin(id, { path: file }), /no file/, file);
    assert.throws(() => h.runner.createReview(id, { title: 'x', options: [{ id: 'A', title: 'a', path: file }, { id: 'B', title: 'b', path: own }] }), file);
  }
  assert.ok((await h.runner.pin(id, { path: own })).id);
  assert.ok(h.runner.createReview(id, { title: 'x', options: [{ id: 'A', title: 'a', path: own }, { id: 'B', title: 'b', path: own }] }).review.id);
});

// (cloud-sprites-runner.test.ts runs them.) A new one belongs here once it's
// been through what a Sprite's is: pushSettings to its Claude, fromSprite from it.
test('every place the Claude adapter hands something to its CLI, or on from it', () => {
  const src = fs.readFileSync(new URL('../../src/adapters/claude/adapter.ts', import.meta.url), 'utf8');
  const uses = [...src.matchAll(/^ *(?!\/\/).*?\bthis\.(sink\.\w+|q\b(?:\.\w+|\[[^\]]*\])?)/gm)].map((m) => m[1]).sort();
  assert.deepEqual(uses, [
    'q',
    'q',
    'q.applyFlagSettings', // pushSettings
    'q.close',
    'q.getContextUsage',
    'q.interrupt',
    'q.setModel',
    'q.setPermissionMode',
    'q.supportedCommands',
    'q[Symbol.asyncIterator]',
    'sink.exited', // cleaned
    'sink.output', // pump, after fromSprite
    'sink.output', // say: this file's own words
    'sink.output', // relay, after fromSprite
    'sink.requestApproval', // cleaned
    'sink.requestQuestion', // cleaned
  ]);
});
