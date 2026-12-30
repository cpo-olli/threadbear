// The upload routes claim their one-use ticket before reading a byte
// (convex/uploads.ts takeUpload; Daybreak finding 128, 15 Nov 2026): a
// read-only check first let many requests with one ticket each read and
// store a body before the one redemption that counted, the rest thrown
// away uncounted. Each test plays a route as convex/http.ts does, with the
// backend's real claim and finish mutations over the in-memory database.
// Convex runs mutations one at a time as far as any one can tell, so the
// action's mutations here go through one at a time too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, load, memoryBackend } from '../helpers/convex-memory.ts';
import { storedType } from '../../../convex/uploads.ts';

const OWNER = 'owner-key';
const MINI_KEY = 'tbr_mac-mini';
const MINI = 'cb921b2447ea';
const TOKEN = 'phone-token';
const DAY = 24 * 60 * 60_000;
const MB = 1024 * 1024;

const { sha256 } = load('lib') as { sha256: (s: string) => Promise<string> };
const sync = load('sync');
const phone = load('phone');
const relay = load('relay');
const { takeUpload } = load('uploads');

async function setup() {
  process.env.RUNNER_KEY = OWNER;
  delete process.env.RUNNER_KEY_NEXT;
  process.env.CONVEX_SITE_URL = 'https://site.example';
  const b = memoryBackend();
  await b.ctx.db.insert('runnerKeys', { runnerId: MINI, keyHash: await sha256(MINI_KEY), name: 'mac-mini', createdAt: 1 });
  const now = Date.now();
  const tokenId = await b.ctx.db.insert('tokens', { hash: await sha256(TOKEN), name: 'iphone', kind: 'phone', expiresAt: now + 100 * DAY, createdAt: now });
  await b.ctx.db.insert('runners', { runnerId: MINI, name: 'mac-mini', version: 'v', startedAt: 'x', draining: false, threadCount: 1, lastSeenAt: now });
  return { ...b, tokenId };
}
type S = Awaited<ReturnType<typeof setup>>;

// An HTTP action's ctx: the real mutations, one at a time, with a hook to fail one.
function actionCtx(s: S, fail?: (ref: string) => boolean) {
  let chain: Promise<unknown> = Promise.resolve();
  const fns: Record<string, Record<string, any>> = { sync, phone, relay };
  const stores: string[] = [];
  return {
    stores,
    ctx: {
      runMutation(ref: unknown, args: Record<string, unknown>) {
        const [, mod, name] = String(ref).split('.');
        const run = async () => {
          if (fail?.(String(ref))) throw new Error('the mutation failed');
          return call(s.ctx, fns[mod!]![name!], args);
        };
        const p = chain.then(run, run);
        chain = p.catch(() => undefined);
        return p;
      },
      storage: {
        async store(blob: Blob) {
          const id = await s.ctx.storage.store(blob);
          stores.push(id);
          return id;
        },
        delete: (id: string) => s.ctx.storage.delete(id),
      },
    },
  };
}

// A body of `n` bytes that counts how much of it the route read (nothing is
// pulled ahead of a read), and can break off partway.
function body(n: number, opts: { breakAt?: number } = {}) {
  const seen = { bytes: 0 };
  let left = n;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (opts.breakAt !== undefined && seen.bytes >= opts.breakAt) return c.error(new Error('connection reset'));
        if (left <= 0) return c.close();
        const k = Math.min(left, 256 * 1024);
        left -= k;
        seen.bytes += k;
        c.enqueue(new Uint8Array(k));
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, seen };
}

// What takeUpload reads of a Request (a real one buffers its body ahead of the reader).
function post(url: string, stream: ReadableStream<Uint8Array>, headers: Record<string, string> = {}): Request {
  return { url, method: 'POST', body: stream, headers: new Headers({ 'Content-Type': 'application/octet-stream', ...headers }) } as unknown as Request;
}

type Route = { name: string; url: (s: S) => Promise<string>; claim: unknown; finish: unknown; maxBytes: number };
const ROUTES: Route[] = [
  { name: '/runner/upload', url: (s) => call(s.ctx, sync.iconUploadUrl, { key: MINI_KEY }), claim: 'internal.sync.claimUpload', finish: 'internal.sync.finishUpload', maxBytes: 10 * MB },
  { name: '/phone/upload', url: (s) => call(s.ctx, phone.imageUploadUrl, { token: TOKEN }), claim: 'internal.phone.claimPhoneUpload', finish: 'internal.phone.finishPhoneUpload', maxBytes: 10 * MB },
  { name: '/relay/upload', url: (s) => call(s.ctx, relay.pictureUploadUrl, { key: OWNER }), claim: 'internal.relay.claimRelayUpload', finish: 'internal.relay.finishRelayUpload', maxBytes: 10 * MB },
];
const take = (a: ReturnType<typeof actionCtx>, r: Route, req: Request) => takeUpload(a.ctx, req, { maxBytes: r.maxBytes, claim: r.claim, finish: r.finish, refused: 'refused' }) as Promise<Response>;

for (const r of ROUTES) {
  test(`${r.name}: of many requests with one ticket at once, only one reads its body or stores anything`, async () => {
    const s = await setup();
    const url = await r.url(s);
    const a = actionCtx(s);
    const bodies = Array.from({ length: 8 }, () => body(2 * MB));
    const answers = await Promise.all(bodies.map((b) => take(a, r, post(url, b.stream))));
    assert.deepEqual(answers.map((x) => x.status).sort(), [200, 403, 403, 403, 403, 403, 403, 403]);
    assert.equal(bodies.filter((b) => b.seen.bytes > 0).length, 1, 'one body read');
    assert.equal(a.stores.length, 1, 'one file stored');
    assert.equal(s.hasFile(a.stores[0]!), true);
    const won = (await answers.find((x) => x.status === 200)!.json()) as { storageId: string };
    assert.equal(won.storageId, a.stores[0]);
  });

  test(`${r.name}: a body bigger than the cap is stopped at the cap, whatever Content-Length says, and the ticket is spent`, async () => {
    for (const said of [undefined, 'nonsense', '10', '-5', ' 12 ']) {
      const s = await setup();
      const url = await r.url(s);
      const a = actionCtx(s);
      const b = body(r.maxBytes + MB);
      const answer = await take(a, r, post(url, b.stream, said === undefined ? {} : { 'Content-Length': said }));
      assert.equal(answer.status, 413, `Content-Length ${said}`);
      assert.ok(b.seen.bytes <= r.maxBytes + 256 * 1024, `read ${b.seen.bytes} bytes with Content-Length ${said}`);
      assert.equal(a.stores.length, 0, 'nothing stored');
      // Spent: the same ticket again with a small body is refused before reading it.
      const again = body(10);
      assert.equal((await take(a, r, post(url, again.stream))).status, 403);
      assert.equal(again.seen.bytes, 0);
    }
  });

  test(`${r.name}: an honest Content-Length over the cap is refused before the ticket is claimed`, async () => {
    const s = await setup();
    const url = await r.url(s);
    const a = actionCtx(s);
    const big = body(r.maxBytes + 1);
    assert.equal((await take(a, r, post(url, big.stream, { 'Content-Length': String(r.maxBytes + 1) }))).status, 413);
    assert.equal(big.seen.bytes, 0);
    const ok = body(1000);
    assert.equal((await take(a, r, post(url, ok.stream))).status, 200, 'the ticket is still good');
  });

  test(`${r.name}: a body that breaks off spends the ticket and stores nothing`, async () => {
    const s = await setup();
    const url = await r.url(s);
    const a = actionCtx(s);
    const b = body(2 * MB, { breakAt: MB });
    assert.equal((await take(a, r, post(url, b.stream))).status, 400);
    assert.equal(a.stores.length, 0);
    const again = body(10);
    assert.equal((await take(a, r, post(url, again.stream))).status, 403);
    assert.equal(again.seen.bytes, 0);
  });

  test(`${r.name}: a finish that fails takes the stored file with it`, async () => {
    const s = await setup();
    const url = await r.url(s);
    const a = actionCtx(s, (ref) => ref === r.finish);
    await assert.rejects(take(a, r, post(url, body(1000).stream)), /the mutation failed/);
    assert.equal(a.stores.length, 1);
    assert.equal(s.hasFile(a.stores[0]!), false, 'deleted');
  });

  test(`${r.name}: a bad ticket reads nothing`, async () => {
    const s = await setup();
    const a = actionCtx(s);
    const url = await r.url(s);
    for (const bad of ['', 'nope', 'f'.repeat(48)]) {
      const b = body(1000);
      const u = new URL(url);
      u.searchParams.set('ticket', bad);
      assert.equal((await take(a, r, post(u.href, b.stream))).status, 403);
      assert.equal(b.seen.bytes, 0, bad);
    }
    assert.equal(a.stores.length, 0);
  });

  test(`${r.name}: a finish needs the claim it was given, so a request that didn't claim can't store with the ticket`, async () => {
    const s = await setup();
    const url = await r.url(s);
    const ticket = new URL(url).searchParams.get('ticket');
    const mod = { sync, phone, relay }[String(r.claim).split('.')[1]!]!;
    const finish = mod[String(r.finish).split('.')[2]!];
    const claimed = await call(s.ctx, mod[String(r.claim).split('.')[2]!], { ticket });
    assert.equal(typeof claimed.claim, 'string');
    assert.equal(await call(s.ctx, finish, { ticket, claim: 'f'.repeat(32), storageId: s.file('x'), bytes: 10 }), false, 'a guessed claim');
    assert.equal(await call(s.ctx, finish, { ticket, claim: claimed.claim, storageId: s.file('y'), bytes: 10 }), true);
    assert.equal(await call(s.ctx, finish, { ticket, claim: claimed.claim, storageId: s.file('z'), bytes: 10 }), false, 'finished once only');
  });
}

test('/runner/upload: a ticket whose key was revoked, that has run out, or whose move ended reads nothing', async () => {
  const r = ROUTES[0]!;
  // Revoked.
  {
    const s = await setup();
    const url = await r.url(s);
    await call(s.ctx, sync.revokeRunnerKey, { key: OWNER, runnerId: MINI });
    const b = body(1000);
    assert.equal((await take(actionCtx(s), r, post(url, b.stream))).status, 403);
    assert.equal(b.seen.bytes, 0);
  }
  // Run out (an hour on).
  {
    const s = await setup();
    const url = await r.url(s);
    const realNow = Date.now;
    Date.now = () => realNow() + 61 * 60_000;
    try {
      const b = body(1000);
      assert.equal((await take(actionCtx(s), r, post(url, b.stream))).status, 403);
      assert.equal(b.seen.bytes, 0);
    } finally {
      Date.now = realNow;
    }
  }
  // A move's ticket once the move has ended.
  {
    const s = await setup();
    const now = Date.now();
    await s.ctx.db.insert('threadMoves', { moveId: 'm1', threadId: 'T', from: MINI, to: 'laptop000001', state: 'failed', createdAt: now, updatedAt: now });
    const ticket = 'a'.repeat(48);
    const keyId = s.rows('runnerKeys')[0]!._id;
    await s.ctx.db.insert('uploadTickets', { ticketHash: await sha256(ticket), runnerId: MINI, keyId, issuedAt: now, moveId: 'm1' });
    const b = body(1000);
    assert.equal((await take(actionCtx(s), r, post(`https://site.example/runner/upload?ticket=${ticket}`, b.stream))).status, 403);
    assert.equal(b.seen.bytes, 0);
  }
});

test('/phone/upload: a revoked phone or one over its day reads nothing', async () => {
  const r = ROUTES[1]!;
  const s = await setup();
  const url = await r.url(s);
  await call(s.ctx, sync.revokeToken, { key: OWNER, id: s.tokenId });
  const b = body(1000);
  assert.equal((await take(actionCtx(s), r, post(url, b.stream))).status, 403);
  assert.equal(b.seen.bytes, 0);
  // Over the day's bytes: 429 before anything is read.
  const s2 = await setup();
  const url2 = await r.url(s2);
  const now = Date.now();
  for (let i = 0; i < 30; i++) await s2.ctx.db.insert('phoneUploads', { ticketHash: `h${i}`, tokenId: s2.tokenId, issuedAt: now - 2 * 60 * 60_000 - i, usedAt: now, bytes: 10 * MB });
  const b2 = body(1000);
  assert.equal((await take(actionCtx(s2), r, post(url2, b2.stream))).status, 429);
  assert.equal(b2.seen.bytes, 0);
});

// Issue #205: a second Mac's storage filled up, which was answered as the
// hour's allowance is, so its runner tried again for ever and nothing said why.
test("/runner/upload: a runner's storage being full is said apart from the hour's allowance, to the main Mac too, until there's room", async () => {
  const r = ROUTES[0]!;
  const s = await setup();
  const beat = async (key: string, runnerId: string) => (await call(s.ctx, sync.heartbeat, { key, runner: { runnerId, name: runnerId === MINI ? 'mac-mini' : 'laptop', version: 'v', startedAt: 'x', draining: false, threadCount: 1 } })) as { storageFull?: unknown };
  const LAPTOP = 'laptop000001';
  const send = async (n: number) => {
    const b = body(n);
    const a = actionCtx(s);
    const answer = await take(a, r, post(await r.url(s), b.stream));
    return { status: answer.status, said: (await answer.json()) as { full?: unknown; storageId?: string }, read: b.seen.bytes, left: a.stores.filter((id) => s.hasFile(id)).length };
  };
  const limit = 150 * MB;
  await s.ctx.db.insert('runnerStorage', { runnerId: MINI, bytes: limit - MB });
  // One that doesn't fit is read, and not kept; a smaller one still goes.
  const big = await send(2 * MB);
  assert.deepEqual([big.status, big.said.full, big.left], [429, { held: limit - MB, limit }, 0]);
  // However many keys filled up and were revoked before it, this one's said.
  for (let i = 0; i < 20; i++) await s.ctx.db.insert('storageFull', { runnerId: `gone${i}`, held: 1, limit: 1, at: Date.now() - (i % 2 ? 0 : 60 * 60_000) });
  for (const x of s.rows('storageFull').filter((x) => x.runnerId === 'gone1')) x.at = Date.now() + 1;
  assert.deepEqual((await beat(OWNER, LAPTOP)).storageFull, [{ runnerId: MINI, name: 'mac-mini', held: limit - MB, limit }]);
  assert.equal((await beat(MINI_KEY, MINI)).storageFull, undefined, 'only the owner hears of the others');
  assert.equal((await send(MB)).status, 200);
  assert.equal((await beat(OWNER, LAPTOP)).storageFull, undefined, 'one was kept');
  // Full to the brim: nothing is read.
  const next = await send(1000);
  assert.deepEqual([next.status, next.said.full, next.read], [429, { held: limit, limit }, 0]);
  // Not tried again for a while (nothing waits there now, or it's off): not said.
  s.rows('storageFull').find((x) => x.runnerId === MINI)!.at = Date.now() - 46 * 60_000;
  assert.equal((await beat(OWNER, LAPTOP)).storageFull, undefined);
  s.rows('storageFull').find((x) => x.runnerId === MINI)!.at = Date.now();
  // The owner sees who's full, and more room lets it go.
  const list = await call(s.ctx, sync.storedFiles, { key: OWNER });
  assert.deepEqual(list, { limit, isDefault: true, min: 10 * MB, max: 1024 * 1024 * MB, runners: [{ runnerId: MINI, name: 'mac-mini', held: limit, full: true }] });
  const more = await call(s.ctx, sync.setStoredLimit, { key: OWNER, limit: 1024 * MB });
  assert.deepEqual([more.limit, more.isDefault, more.runners[0].full], [1024 * MB, false, undefined]);
  assert.equal((await beat(OWNER, LAPTOP)).storageFull, undefined);
  assert.equal((await send(MB)).status, 200);
  // The hour's allowance used up, with room left: only for now.
  for (let i = 0; i < 20; i++) await s.ctx.db.insert('uploadTickets', { ticketHash: `h${i}`, runnerId: MINI, issuedAt: Date.now(), usedAt: Date.now(), bytes: 10 * MB });
  const hour = await send(1000);
  assert.deepEqual([hour.status, hour.said.full], [429, undefined]);
  assert.equal(s.rows('storageFull').length, 0);
  // Both at once: the one no waiting fixes is said.
  await call(s.ctx, sync.setStoredLimit, { key: OWNER, limit: limit + MB });
  assert.deepEqual((await send(1000)).said.full, { held: limit + MB, limit: limit + MB });
  // One too big for the room left, which only the hour is said to stop: still full.
  s.rows('runnerStorage').find((x) => x.runnerId === MINI)!.bytes = limit;
  s.rows('storageFull')[0]!.at = Date.now() - 44 * 60_000;
  assert.deepEqual((await send(2 * MB)).said.full, undefined);
  assert.ok(s.rows('storageFull')[0]!.at > Date.now() - 60_000);
  s.rows('runnerStorage').find((x) => x.runnerId === MINI)!.bytes = limit + MB;
  // Never lowered under what one keeps, the default included; one whose key is revoked doesn't count.
  for (const lower of [null, limit]) await assert.rejects(call(s.ctx, sync.setStoredLimit, { key: OWNER, limit: lower }), (e: { data?: { message?: string } }) => /mac-mini keeps 151 MB already.*set it to 151M/.test(e.data?.message ?? ''));
  assert.equal((await call(s.ctx, sync.storedFiles, { key: OWNER })).limit, limit + MB);
  await call(s.ctx, sync.revokeRunnerKey, { key: OWNER, runnerId: MINI });
  assert.equal((await call(s.ctx, sync.setStoredLimit, { key: OWNER, limit: null })).limit, limit);
});

test("what each runner may keep is the main Mac's alone to see and set, within bounds", async () => {
  const s = await setup();
  const refused = async (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e as { data?: { kind?: string } }).data?.kind);
  assert.equal(await refused(call(s.ctx, sync.storedFiles, { key: MINI_KEY })), 'forbidden');
  assert.equal(await refused(call(s.ctx, sync.setStoredLimit, { key: MINI_KEY, limit: 1024 * MB })), 'forbidden');
  for (const limit of [0, -1, 10 * MB - 1, 1.5 * MB + 0.5, 1024 * 1024 * MB + 1, NaN]) assert.equal(await refused(call(s.ctx, sync.setStoredLimit, { key: OWNER, limit })), 'badArgs', String(limit));
  assert.equal(s.rows('storageSettings').length, 0);
  await call(s.ctx, sync.setStoredLimit, { key: OWNER, limit: 500 * MB });
  await call(s.ctx, sync.setStoredLimit, { key: OWNER, limit: 600 * MB });
  assert.deepEqual(s.rows('storageSettings').map((x) => x.runnerLimit), [600 * MB]);
  assert.equal((await call(s.ctx, sync.setStoredLimit, { key: OWNER, limit: null })).isDefault, true);
  assert.equal(s.rows('storageSettings').length, 0);
});

test("an upload is kept as a picture's or video's type, anything else as plain bytes, so its URL never opens as a page", () => {
  assert.equal(storedType('image/png'), 'image/png');
  assert.equal(storedType('Video/MP4; codecs=avc1'), 'video/mp4');
  for (const said of ['text/html', 'text/html; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', '', null]) {
    assert.equal(storedType(said), 'application/octet-stream', String(said));
  }
});


test('a runner upload validates image bytes even under an octet-stream label', async () => {
  for (const type of ['image/png', 'application/octet-stream']) {
    const s = await setup(); const a = actionCtx(s); const route = ROUTES[0];
    const url = await route.url(s);
    const png = new Uint8Array(24); const v = new DataView(png.buffer);
    v.setUint32(0, 0x89504e47); v.setUint32(4, 0x0d0a1a0a); v.setUint32(16, 65535); v.setUint32(20, 65535);
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(png); c.close(); } });
    const answer = await take(a, route, post(url, stream, { 'Content-Type': type }));
    assert.equal(answer.status, 415); assert.equal(a.stores.length, 0);
    const replay = await take(a, route, post(url, new ReadableStream({ start(c) { c.close(); } })));
    assert.equal(replay.status, 403, 'refused image still spends the upload ticket');
  }
});
