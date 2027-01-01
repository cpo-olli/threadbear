// What a connected agent (claude.ai, Claude Code) can do through the backend's
// MCP server, and all the ways it's refused: the tools (convex/mcp.ts) and
// their functions (convex/mcpThreads.ts), whether it's let in at all
// (convex/outsideAgents.ts), and what its runner is handed (convex/sync.ts),
// against the in-memory database. The MCP component itself is a fake here
// (convex-memory.ts): it checks a token and its scope before any of this.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, load, memoryBackend, THREAD_BASICS } from '../helpers/convex-memory.ts';

const OWNER = 'owner-key';
const LAPTOP = 'laptop000001';
const STUDIO = 'studio000002';
const AT = Date.parse('2026-12-01T10:00:00.000Z');
const HEADER = '[Sent by the connected agent "Claude"]';

const sync = load('sync');
const relay = load('relay');
const mcpThreads = load('mcpThreads');
const mcp = load('mcp');
const outsideAgents = load('outsideAgents');
const { sha256 } = load('lib');

type Json = Record<string, unknown>;
const OFF = /Agents outside Threadbear are switched off/;
const GONE = /This connection was disconnected/;
const ENDED = /sign-in this connection was allowed with has ended/;
const NO_THREAD = /No thread with id .* that agents outside Threadbear can reach/;

async function setup() {
  process.env.RUNNER_KEY = OWNER;
  delete process.env.RUNNER_KEY_NEXT;
  process.env.CONVEX_SITE_URL = 'https://site.example';
  const b = memoryBackend();
  const signIn = async (token: string) => b.ctx.db.insert('tokens', { hash: await sha256(token), name: 'Chrome', kind: 'browser', createdAt: Date.now(), expiresAt: Date.now() + 60_000 });
  // The browser sign-in the connection was allowed with (mcp.ts authorize).
  const tokenId = await signIn('chrome');
  const beat = (runnerId: string, more: Json = {}) => call(b.ctx, sync.heartbeat, { key: OWNER, runner: { runnerId, name: runnerId === LAPTOP ? 'Laptop' : 'Studio', version: 'v', startedAt: '2026-12-01T09:00:00.000Z', draining: false, threadCount: runnerId === LAPTOP ? 3 : 1, ...more } });
  await beat(LAPTOP, { outsideAgents: 'on' });
  const thread = (threadId: string, title: string, minutes: number, more: Json = {}) => ({
    ...THREAD_BASICS,
    threadId,
    runnerId: LAPTOP,
    title,
    view: 'inbox',
    needsYou: false,
    offered: { folder: '/Users/m/x' },
    lastActivityAt: new Date(AT + minutes * 60_000).toISOString(),
    lastActivityMs: AT + minutes * 60_000,
    ...more,
  });
  const upsert = (...threads: Json[]) => call(b.ctx, sync.upsertThreads, { key: OWNER, threads });
  await upsert(
    thread('older', 'Fix the billing export', 1, { preview: 'Exported 40 rows' }),
    thread('newer', 'Plan the offsite', 2, { needsYou: true, status: 'waiting', asks: [{ action: 'Book the venue?', options: ['Book it', 'Wait'] }], keywords: 'hotel travel', costUsd: 1.5 }),
    thread('filed', 'Old billing audit', 3, { view: 'den', archivedAt: new Date(AT).toISOString(), offered: undefined }),
    // In a private folder: its runner never says it's on offer.
    thread('secret', 'Billing for the divorce', 4, { offered: undefined, preview: 'Lawyer billing', cwd: '/Users/m/private' }),
  );
  const say = (threadId: string, seq: number, role: string, text: string, more: Json = {}) =>
    call(b.ctx, sync.appendMessages, { key: OWNER, messages: [{ threadId, seq, role, text, at: new Date(AT + seq * 1000).toISOString(), ...more }] });
  const who = { tokenId, connectionId: b.connectAgent(tokenId) };
  // The runner's side: takes a command and says how it went.
  const take = (commandId: string) => call(b.ctx, sync.takeCommand, { key: OWNER, commandId });
  const finish = (commandId: string, more: Json = {}) => call(b.ctx, sync.finishCommand, { key: OWNER, commandId, ok: true, ...more });
  const pending = (runnerId = LAPTOP) => call(b.ctx, sync.pendingCommands, { key: OWNER, runnerId });
  const command = (id: string) => b.rows('commands').find((r) => r._id === id)!;
  const send = (threadId: string, text = 'hi', w: Json = who) => call(b.ctx, mcpThreads.send, { ...w, threadId, text });
  const start = (more: Json = {}, w: Json = who) => call(b.ctx, mcpThreads.start, { ...w, text: 'Look into it', ...more });
  // One of mcp.ts's tools, called as the component calls it.
  const names: Record<string, Record<string, Parameters<typeof call>[1]>> = { mcp, mcpThreads, outsideAgents };
  const run = (fn: unknown, args: Json) => {
    const [, file, name] = String(fn).split('.');
    return call(b.ctx, names[file!]![name!], args);
  };
  const action = { runQuery: run, runMutation: run };
  const tool = (name: string, args: Json, w = who): Promise<Json> => mcp.mcp.options.tools[name].handler(action, args, { userId: w.tokenId, connectionId: w.connectionId, scopes: [] });
  // One of http.ts's routes, as a browser or an agent asks for it.
  const { routes } = load('http').__default as { routes: { path: string; method: string; handler: (ctx: unknown, r: Request) => Promise<Response> }[] };
  const http = (method: string, path: string, body?: string) => routes.find((r) => r.path === path.split('?')[0] && r.method === method)!.handler(action, new Request(`https://site.example${path}`, { method, ...(body === undefined ? {} : { body }) }));
  // An agent starts connecting: the browser comes to the MCP server, which makes the request and sends it on to /connect.
  const asks = async (id: string, more: Json = {}) => {
    b.authRequests.set(id, { kind: 'redirect', clientName: 'Claude', redirectUri: 'https://claude.ai/cb', scopes: ['threads:read', 'threads:write'], status: 'pending', ...more });
    return (await http('GET', `/mcp/oauth/authorize?make=${id}`)).headers.get('Location');
  };
  const openConnecting = (token = 'chrome'): Promise<Json> => call(b.ctx, mcp.openConnecting, { token });
  const request = (requestId: string, token = 'chrome'): Promise<Json> => call(b.ctx, mcp.authRequest, { token, requestId });
  const allow = (requestId: string, token = 'chrome', approve = true): Promise<Json> => mcp.authorize.handler(action, { token, requestId, approve });
  return { ...b, beat, signIn, upsert, thread, say, tokenId, who, take, finish, pending, command, send, start, tool, action, http, asks, openConnecting, request, allow };
}

const ids = (r: Json) => (r.threads as Json[]).map((t) => t.id);

test('list_threads gives the inbox newest first, only the fields an agent needs, and can search', async () => {
  const s = await setup();
  const inbox = await call(s.ctx, mcpThreads.list, s.who);
  assert.deepEqual(ids(inbox), ['newer', 'older']);
  assert.deepEqual(inbox.threads[0], {
    id: 'newer',
    title: 'Plan the offsite',
    list: 'inbox',
    status: 'waiting',
    runs_on: 'claude',
    needs_you: true,
    unread: false,
    folder: '/Users/m/x',
    last_activity_at: '2026-12-01T10:02:00.000Z',
    url: 'https://site.example/t/newer',
  });
  assert.equal(inbox.more, false);
  // One at a time says there are more.
  const first = await call(s.ctx, mcpThreads.list, { ...s.who, limit: 1 });
  assert.deepEqual([ids(first), first.more], [['newer'], true]);
  // A search reads what's shown, in any case, and never what isn't (the librarian's keywords).
  const find = async (query: string) => ids(await call(s.ctx, mcpThreads.list, { ...s.who, query }));
  assert.deepEqual(await find('BILLING'), ['older']);
  assert.deepEqual(await find('40 rows'), ['older']);
  assert.deepEqual(await find('hotel'), []);
});

test('read_thread gives the thread, its open questions and its newest text messages oldest first, never tool rows', async () => {
  const s = await setup();
  await s.say('newer', 1, 'user', 'Where should we go?');
  await s.say('newer', 2, 'tool', 'Searched the web', { toolKind: 'search' });
  await s.say('newer', 3, 'assistant', 'Looking at venues.');
  await s.say('newer', 4, 'assistant', 'Lisbon fits. Book the venue?', { summary: true });
  const read = (more: Json = {}) => call(s.ctx, mcpThreads.read, { ...s.who, threadId: 'newer', ...more });
  const all = await read();
  assert.equal(all.thread.title, 'Plan the offsite');
  assert.deepEqual(all.thread.questions, [{ question: 'Book the venue?', options: ['Book it', 'Wait'] }]);
  assert.deepEqual(
    all.messages.map((m: Json) => [m.seq, m.role, m.text, m.final_reply ?? false]),
    [
      [1, 'user', 'Where should we go?', false],
      [3, 'assistant', 'Looking at venues.', false],
      [4, 'assistant', 'Lisbon fits. Book the venue?', true],
    ],
  );
  assert.equal(all.has_more, false);
  // The newest two, then the page before them.
  const last = await read({ limit: 2 });
  assert.deepEqual([last.messages.map((m: Json) => m.seq), last.has_more], [[3, 4], true]);
  const before = await read({ limit: 2, beforeSeq: 3 });
  assert.deepEqual([before.messages.map((m: Json) => m.seq), before.has_more], [[1], false]);
});

test('read_thread stops at about 60,000 characters of text and says there is more', async () => {
  const s = await setup();
  for (let seq = 1; seq <= 12; seq++) await s.say('older', seq, 'assistant', 'x'.repeat(8000));
  const page = await call(s.ctx, mcpThreads.read, { ...s.who, threadId: 'older', limit: 12 });
  assert.deepEqual([page.messages.map((m: Json) => m.seq), page.has_more], [[6, 7, 8, 9, 10, 11, 12], true]);
});

test("a thread its runner hasn't offered is as good as not there: private or archived", async () => {
  const s = await setup();
  for (const threadId of ['secret', 'filed', 'no-such-thread']) {
    await assert.rejects(call(s.ctx, mcpThreads.read, { ...s.who, threadId }), NO_THREAD);
    await assert.rejects(s.send(threadId), NO_THREAD);
  }
  for (const query of ['divorce', 'lawyer', 'audit', 'private']) assert.deepEqual(ids(await call(s.ctx, mcpThreads.list, { ...s.who, query })), []);
  const { places } = await call(s.ctx, mcpThreads.places, s.who);
  assert.deepEqual(places.map((p: Json) => p.path), ['/Users/m/x']);
  // Made private while somebody waits on it: nothing more is read out.
  const { commandId, afterSeq } = await s.send('older');
  await s.upsert(s.thread('older', 'Fix the billing export', 5, { offered: undefined }));
  await assert.rejects(call(s.ctx, mcpThreads.sent, { ...s.who, threadId: 'older', commandId, afterSeq }), NO_THREAD);
  assert.equal(s.rows('commands').length, 1);
});

// Both reviews: a hidden thread on a computer that's off or old said so, and so that it's there.
test("a hidden thread is answered the same on a computer that's switched off, old or gone", async () => {
  const s = await setup();
  await s.beat(STUDIO, { outsideAgents: 'on' });
  const there = { runnerId: STUDIO };
  await s.upsert(s.thread('open', 'On the studio', 6, there), s.thread('hidden', 'A secret there', 6, { ...there, offered: undefined }), s.thread('put away', 'Done there', 6, { ...there, view: 'den', archivedAt: new Date(AT).toISOString() }));
  for (const [says, why] of [[{ outsideAgents: 'on' }, undefined], [{ outsideAgents: 'off' }, /switched off on the computer that thread is on/], [{}, /from before agents outside Threadbear could connect/]] as const) {
    await s.beat(STUDIO, says);
    for (const threadId of ['hidden', 'put away', 'no-such-thread']) {
      await assert.rejects(call(s.ctx, mcpThreads.read, { ...s.who, threadId }), NO_THREAD, threadId);
      await assert.rejects(s.send(threadId), NO_THREAD, threadId);
    }
    if (why) await assert.rejects(call(s.ctx, mcpThreads.read, { ...s.who, threadId: 'open' }), why);
  }
});

test("a phone, a browser and the runner's own checks never get what's on offer", async () => {
  const s = await setup();
  const phone = load('phone');
  const rows = await call(s.ctx, phone.threads, { token: 'chrome', view: 'inbox' });
  assert.equal(rows.length, 3);
  assert.ok(rows.every((t: Json) => !('offered' in t)));
  assert.ok((await call(s.ctx, sync.threadsOf, { key: OWNER, runnerId: LAPTOP })).every((t: Json) => !('offered' in t)));
  assert.ok(!('offered' in (await call(s.ctx, relay.remoteThread, { key: OWNER, threadId: 'older' }))));
});

test('send_message is queued as an agent\'s own kind of message, never the user\'s, and its reply can be waited for', async () => {
  const s = await setup();
  await s.say('older', 1, 'assistant', 'Exported 40 rows');
  const { commandId, afterSeq } = await s.send('older', '  Run it again for November  ');
  assert.equal(afterSeq, 1);
  const c = s.command(commandId);
  // `outside`: a runner from before agents could connect knows no such command.
  assert.deepEqual({ runnerId: c.runnerId, threadId: c.threadId, kind: c.kind, args: c.args }, { runnerId: LAPTOP, threadId: 'older', kind: 'outside', args: { agent: { id: s.who.connectionId, name: 'Claude' }, text: 'Run it again for November' } });
  // Issued by that sign-in, so the runner is handed it only while it's good.
  assert.equal(c.issuerTokenId, s.tokenId);
  const sent = () => call(s.ctx, mcpThreads.sent, { ...s.who, threadId: 'older', commandId, afterSeq });
  const waiting = await sent();
  assert.deepEqual([waiting.delivery, waiting.replied, waiting.messages], ['pending', false, []]);
  assert.match(waiting.note, /If that computer is asleep, it's delivered when it wakes/);
  // The runner takes it and starts the turn: delivered, no reply yet.
  assert.deepEqual((await s.pending()).map((x: { kind: string; args: { agent: { name: string } } }) => [x.kind, x.args.agent.name]), [['outside', 'Claude']]);
  assert.equal(await s.take(commandId), true);
  await s.finish(commandId, { result: JSON.stringify({ state: 'sent', turn: 'turn0002' }) });
  await s.upsert(s.thread('older', 'Fix the billing export', 5, { status: 'running' }));
  await s.say('older', 2, 'user', `${HEADER}\n\nRun it again for November`, { turn: 'turn0002' });
  await s.say('older', 3, 'assistant', 'Running the export.', { turn: 'turn0002' });
  const during = await sent();
  assert.deepEqual([during.delivery, during.status, during.replied, during.note], ['delivered', 'running', false, undefined]);
  // The turn ends: the thread's words since the send, the sent message left out.
  await s.say('older', 4, 'assistant', 'November has 52 rows.', { turn: 'turn0002', summary: true });
  await s.upsert(s.thread('older', 'Fix the billing export', 6, { status: 'idle' }));
  const done = await sent();
  assert.deepEqual([done.delivery, done.status, done.replied], ['delivered', 'idle', true]);
  assert.deepEqual(done.messages.map((m: Json) => [m.seq, m.text]), [[3, 'Running the export.'], [4, 'November has 52 rows.']]);
});

// Two agents may go by one name, and one may send twice (Codex's review).
test("a reply is matched to the message it answers, not to another from an agent of that name", async () => {
  const s = await setup();
  const first = await s.send('older', 'One');
  const second = await s.send('older', 'Two', { tokenId: s.tokenId, connectionId: s.connectAgent(s.tokenId, 'Claude') });
  for (const [c, turn] of [[first, 'turn0001'], [second, 'turn0002']] as const) {
    await s.take(c.commandId);
    await s.finish(c.commandId, { result: JSON.stringify({ state: 'sent', turn }) });
  }
  const look = (c: Json, w: Json = s.who) => call(s.ctx, mcpThreads.sent, { ...w, threadId: 'older', commandId: c.commandId, afterSeq: c.afterSeq });
  await s.say('older', 1, 'user', `${HEADER}\n\nOne`, { turn: 'turn0001' });
  await s.say('older', 2, 'assistant', 'To the first.', { turn: 'turn0001', summary: true });
  assert.deepEqual([(await look(first)).replied, (await look(second)).replied], [true, false]);
  await s.say('older', 3, 'user', `${HEADER}\n\nTwo`, { turn: 'turn0002' });
  await s.say('older', 4, 'assistant', 'To the second.', { turn: 'turn0002', summary: true });
  assert.deepEqual((await look(second)).messages.map((m: Json) => m.text), ['To the second.']);
  assert.deepEqual((await look(first)).messages.map((m: Json) => m.text), ['To the first.'], "nor what a later turn said");
  // A runner that doesn't say which: by its name, as before.
  const old = await s.send('older', 'Three');
  await s.take(old.commandId);
  await s.finish(old.commandId, { result: JSON.stringify({ state: 'sent' }) });
  await s.say('older', 5, 'user', `${HEADER}\n\nThree`, { turn: 'turn0003' });
  await s.say('older', 6, 'assistant', 'To the third.', { turn: 'turn0003', summary: true });
  await s.say('older', 7, 'user', 'And the VAT?', { turn: 'turn0004' });
  await s.say('older', 8, 'assistant', 'To the user.', { turn: 'turn0004', summary: true });
  assert.deepEqual((await look(old)).messages.map((m: Json) => m.text), ['To the third.']);
});

test('what became of a message is said plainly: kept for the user on Codex, queued behind a turn, or refused', async () => {
  const s = await setup();
  const after = async (more: Json) => {
    const { commandId, afterSeq } = await s.send('older');
    await s.take(commandId);
    await s.finish(commandId, more);
    return call(s.ctx, mcpThreads.sent, { ...s.who, threadId: 'older', commandId, afterSeq });
  };
  const kept = await after({ result: JSON.stringify({ state: 'kept' }) });
  assert.deepEqual([kept.delivery, kept.replied], ['kept', false]);
  assert.match(kept.note, /It wasn't acted on.*goes in with the next message the user writes there/);
  assert.match((await after({ result: JSON.stringify({ state: 'queued' }) })).note, /The thread was busy/);
  const failed = await after({ ok: false, note: 'The thread was deleted.' });
  assert.deepEqual([failed.delivery, failed.note], ['failed', 'The thread was deleted.']);
  // What an agent sent shows no text once it's over, and an end of a turn that isn't its own is no reply.
  assert.ok(s.rows('commands').every((c) => !('text' in c.args)));
});

test('a message is refused when empty or too long, and so is a title', async () => {
  const s = await setup();
  await assert.rejects(s.send('older', '   '), /message is empty/);
  await assert.rejects(s.send('older', 'x'.repeat(20_001)), /at most 20,000 characters/);
  await assert.rejects(s.start({ text: ' ' }), /message is empty/);
  await assert.rejects(s.start({ title: 'x'.repeat(101) }), /at most 100 characters/);
  assert.equal(s.rows('commands').length, 0);
});

test('start_thread goes only where a thread on offer already is, and says nothing about how it runs', async () => {
  const s = await setup();
  await s.beat(STUDIO, { outsideAgents: 'on' });
  await call(s.ctx, sync.upsertThreads, { key: OWNER, threads: [s.thread('there', 'On the studio', 6, { runnerId: STUDIO, cwd: '/work/tree-2', offered: { folder: '/work/shop' }, projects: [{ id: 'p1', title: 'Shop' }] })] });
  const { places } = await call(s.ctx, mcpThreads.places, s.who);
  const shop = places.find((p: Json) => p.name === 'shop');
  // The repo behind a worktree isn't in what a phone is sent, so only its name is.
  assert.deepEqual([shop.kind, shop.path, shop.computer], ['folder', undefined, 'Studio']);
  const { commandId } = await s.start({ title: ' Shop fixes ', placeId: shop.id });
  const c = s.command(commandId);
  assert.deepEqual({ kind: c.kind, runnerId: c.runnerId, threadId: c.threadId, args: c.args }, { kind: 'outside', runnerId: STUDIO, threadId: undefined, args: { agent: { id: s.who.connectionId, name: 'Claude' }, text: 'Look into it', title: 'Shop fixes', place: { folder: '/work/shop' } } });
  const project = places.find((p: Json) => p.kind === 'project');
  assert.deepEqual([project.name, project.computer], ['Shop', 'Studio']);
  assert.deepEqual(s.command((await s.start({ placeId: project.id })).commandId).args.place, { projectId: 'p1' });
  // Left out, it's the main Mac's, which puts it in its usual folder.
  const usual = s.command((await s.start()).commandId);
  assert.deepEqual([usual.runnerId, usual.args.place], [LAPTOP, undefined]);
  // Anything else isn't a place, a path included, and there's no argument for the rest.
  for (const placeId of ['/etc', 'folder_000000000000000000000000', '']) await assert.rejects(s.start({ placeId }), /isn't a place/);
  for (const extra of [{ permissionMode: 'full' }, { accountId: 'x' }, { model: 'x' }, { cwd: '/etc' }]) await assert.rejects(s.start(extra));
  assert.deepEqual(Object.keys(mcp.mcp.options.tools.start_thread.args).sort(), ['place_id', 'text', 'title']);
  // Started: the runner says which thread, and only one of its own is believed.
  const look = () => call(s.ctx, mcpThreads.started, { ...s.who, commandId });
  assert.equal((await look()).delivery, 'pending');
  await s.take(commandId);
  await s.finish(commandId, { result: JSON.stringify({ state: 'started' }), resultThreadId: 'there' });
  assert.deepEqual(await look(), { delivery: 'delivered', thread_id: 'there', url: 'https://site.example/t/there' });
});

test('a runner from before agents could connect, or with them off, is never queued a thing for them', async () => {
  const s = await setup();
  const old = () => s.upsert(s.thread('there', 'On the studio', 6, { runnerId: STUDIO }));
  for (const [says, why] of [[{}, /from before agents outside Threadbear could connect/], [{ outsideAgents: 'off' }, /switched off on the computer that thread is on/]] as const) {
    await s.beat(STUDIO, says);
    await old();
    await assert.rejects(s.send('there'), why);
    await assert.rejects(call(s.ctx, mcpThreads.read, { ...s.who, threadId: 'there' }), why);
    assert.deepEqual(ids(await call(s.ctx, mcpThreads.list, s.who)), ['newer', 'older']);
    assert.equal((await call(s.ctx, mcpThreads.places, s.who)).places.length, 1);
  }
  assert.equal(s.rows('commands').length, 0);
  // Queued while it could be, then that computer goes back to an older release: it isn't handed over.
  await s.beat(STUDIO, { outsideAgents: 'on' });
  const { commandId } = await s.send('there');
  await s.beat(STUDIO);
  assert.deepEqual(await s.pending(STUDIO), []);
  assert.equal(await s.take(commandId), false);
  assert.equal(s.command(commandId).state, 'failed');
});

test('a held thread is only passed on to a runner that keeps it held whatever its email switch says', async () => {
  const s = await setup();
  await s.beat(STUDIO);
  await s.upsert(s.thread('there', 'On the studio', 6, { runnerId: STUDIO }));
  const send = (outside: string) => call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: STUDIO, threadId: 'there', kind: 'send', args: { text: 'hi', by: 'agent', outside } });
  const create = (args: Json) => call(s.ctx, relay.queueCommand, { key: OWNER, runnerId: STUDIO, kind: 'create', args: { text: 'hi', ...args } });
  const cloud = { id: '00000000-0000-4000-8000-000000000001', messageId: 'm1', outside: 'mcp' };
  const why = /Studio is on a Threadbear from before those/;
  await assert.rejects(send('mcp'), why);
  await assert.rejects(create({ outside: 'mcp' }), why);
  await assert.rejects(create({ cloud }), why);
  // An email's hold is each runner's own switch, as it was.
  await send('email');
  await s.beat(STUDIO, { outsideAgents: 'off' });
  await send('mcp');
  await create({ outside: 'mcp' });
});

test("another computer's request to start a thread waits for a main Mac that keeps it held", async () => {
  const s = await setup();
  const key = await call(s.ctx, sync.addRunnerKey, { key: OWNER, runnerId: STUDIO, name: 'Studio', ownerRunnerId: LAPTOP });
  await call(s.ctx, sync.upsertThreads, { key: key.key, threads: [s.thread('there', 'On the studio', 6, { runnerId: STUDIO }), s.thread('deep', 'Far down', 6, { runnerId: STUDIO, offered: { folder: `/${'d'.repeat(9000)}` } })] });
  // A folder too long to keep whole isn't kept cut, which would be another folder: that thread isn't on offer.
  assert.deepEqual(['there', 'deep'].map((id) => s.rows('threads').find((t) => t.threadId === id)!.offered), [{ folder: '/Users/m/x' }, undefined]);
  const file = (requestId: string, outside?: string) => call(s.ctx, relay.fileRequest, { key: key.key, requestId, threadId: 'there', target: 'Laptop', request: { text: 'hi', ...(outside ? { outside } : {}) } });
  await file('request-1', 'mcp');
  await s.beat(LAPTOP);
  await assert.rejects(file('request-2', 'mcp'), /Laptop is on a Threadbear from before those/);
  await file('request-3', 'email');
});

test('with the experiment off nothing is answered, no agent can be let in, and the pages say so', async () => {
  const s = await setup();
  await s.openConnecting();
  await s.asks('req');
  const { commandId, afterSeq } = await s.send('older');
  for (const [says, why] of [[{ outsideAgents: 'off' }, OFF], [{}, /main computer's Threadbear is from before/]] as const) {
    await s.beat(LAPTOP, says);
    await s.beat(STUDIO, { outsideAgents: 'on' });
    for (const [tool, args] of [['list_threads', {}], ['read_thread', { thread_id: 'older' }], ['list_places', {}], ['send_message', { thread_id: 'older', text: 'hi' }], ['start_thread', { text: 'hi' }]] as const) await assert.rejects(s.tool(tool, args), why);
    for (const [fn, args] of [[mcpThreads.list, {}], [mcpThreads.read, { threadId: 'older' }], [mcpThreads.places, {}], [mcpThreads.send, { threadId: 'older', text: 'hi' }], [mcpThreads.start, { text: 'hi' }], [mcpThreads.sent, { threadId: 'older', commandId, afterSeq }], [mcpThreads.started, { commandId }]] as const) await assert.rejects(call(s.ctx, fn, { ...s.who, ...args }), why);
    assert.match((await call(s.ctx, mcp.authRequest, { token: 'chrome', requestId: 'req' })).off, why);
    await assert.rejects(mcp.authorize.handler(s.action, { token: 'chrome', requestId: 'req', approve: true }), why);
    await assert.rejects(mcp.createApiKey.handler(s.action, { token: 'chrome', name: 'x' }), why);
    await assert.rejects(s.openConnecting(), why);
    // The list stays, so one can still be disconnected and all work again once it's on.
    const listed = await call(s.ctx, mcp.connections, { token: 'chrome' });
    assert.match(listed.off, why);
    assert.equal(listed.connections.length, 1);
  }
  assert.equal(s.rows('commands').length, 1);
});

test('switching it off, or disconnecting, stops what was already waiting', async () => {
  for (const stop of ['off', 'disconnect'] as const) {
    const s = await setup();
    const mine = await call(s.ctx, load('phone').send, { token: 'chrome', threadId: 'older', text: 'my own words' });
    const one = (await s.send('older')).commandId;
    const two = (await s.start()).commandId;
    assert.equal((await s.pending()).length, 3);
    s.scheduled.length = 0;
    if (stop === 'off') await s.beat(LAPTOP, { outsideAgents: 'off' });
    else await call(s.ctx, mcp.revokeConnection, { token: 'chrome', id: s.who.connectionId });
    // At once, before anything is tidied: not listed, and not taken by one that had it listed.
    assert.deepEqual((await s.pending()).map((c: Json) => c.commandId), [mine]);
    assert.equal(await s.take(one), false);
    // And then cleared away, its words with it.
    const jobs = (s.scheduled as { fn: string; args: Json }[]).filter((j) => j.fn.endsWith('dropOutsideCommands'));
    assert.deepEqual(jobs.map((j) => j.args), [{ runnerId: LAPTOP }]);
    await call(s.ctx, sync.dropOutsideCommands, jobs[0]!.args);
    assert.deepEqual([s.command(two).state, s.command(two).args], ['failed', {}]);
    assert.match(s.command(two).note, stop === 'off' ? OFF : /agent that sent it was disconnected/);
    assert.equal(s.command(mine).state, 'pending');
  }
});

test('a disconnected agent gets nothing more, a wait it was in included', async () => {
  const s = await setup();
  const { commandId, afterSeq } = await s.send('older');
  // Another browser may disconnect it, and the others stay.
  await s.signIn('safari');
  const other = s.connectAgent(s.tokenId, 'Other');
  await call(s.ctx, mcp.revokeConnection, { token: 'safari', id: s.who.connectionId });
  for (const [fn, args] of [[mcpThreads.admit, { scope: 'threads:read' }], [mcpThreads.list, {}], [mcpThreads.read, { threadId: 'older' }], [mcpThreads.places, {}], [mcpThreads.send, { threadId: 'older', text: 'hi' }], [mcpThreads.start, { text: 'hi' }], [mcpThreads.sent, { threadId: 'older', commandId, afterSeq }], [mcpThreads.started, { commandId }]] as const) await assert.rejects(call(s.ctx, fn, { ...s.who, ...args }), GONE);
  assert.deepEqual(ids(await call(s.ctx, mcpThreads.list, { tokenId: s.tokenId, connectionId: other })), ['newer', 'older']);
  await assert.rejects(call(s.ctx, mcp.revokeConnection, { token: 'nobody', id: other }), /bad or expired/);
});

test("a connection works only with the sign-in that allowed it, while that's good", async () => {
  const s = await setup();
  const safari = await s.signIn('safari');
  // Its id with another sign-in's, or a user id that was never a sign-in.
  await assert.rejects(call(s.ctx, mcpThreads.list, { ...s.who, tokenId: safari }), GONE);
  await assert.rejects(call(s.ctx, mcpThreads.list, { ...s.who, tokenId: 'owner' }), ENDED);
  const { commandId } = await s.send('older');
  await s.ctx.db.patch(s.tokenId, { expiresAt: Date.now() - 1 });
  await assert.rejects(call(s.ctx, mcpThreads.list, s.who), ENDED);
  await s.ctx.db.patch(s.tokenId, { expiresAt: Date.now() + 60_000, revokedAt: Date.now() });
  await assert.rejects(call(s.ctx, mcpThreads.read, { ...s.who, threadId: 'newer' }), ENDED);
  await assert.rejects(s.send('older'), ENDED);
  assert.equal(await s.take(commandId), false);
});

// Codex's review: only the tools asked about the sign-in, so its agents still refreshed
// their tokens and listed the tools, on a page that no longer showed them.
test('a browser signed out or run out takes the agents it let in with it', async () => {
  const s = await setup();
  const tokens = load('tokens');
  const connected = (userId: string) => s.ctx.runQuery('components.mcp.grants.list', { userId });
  const work = async () => {
    for (let n = 0; n < 20 && s.scheduled.length; n++) {
      const { fn, args } = s.scheduled.shift() as { fn: string; args: Json };
      const name = fn.split('.').at(-1)!;
      if (fn.includes('tokens.dropDevices')) await call(s.ctx, tokens[name], args);
      if (fn.includes('outsideAgents.')) await call(s.ctx, outsideAgents[name], args);
    }
  };
  for (let n = 0; n < 25; n++) s.connectAgent(s.tokenId, `Another ${n}`); // more than one pass takes, and a second
  const [safari, ran, kept] = [await s.signIn('safari'), await s.signIn('ran-out'), await s.signIn('kept')];
  for (const id of [safari, ran, kept]) s.connectAgent(id, 'Claude');
  s.scheduled.length = 0;
  // By its id, as Settings does, and by its name, as a lost phone goes.
  await call(s.ctx, sync.revokeToken, { key: OWNER, id: s.tokenId });
  await work();
  assert.deepEqual(await connected(s.tokenId), []);
  await s.ctx.db.patch(safari, { name: 'Old laptop' });
  await call(s.ctx, tokens.revoke, { name: 'Old laptop' });
  await work();
  assert.deepEqual(await connected(safari), []);
  // One that ran out, at the hourly look.
  await s.ctx.db.patch(ran, { expiresAt: Date.now() - 1 });
  await call(s.ctx, sync.dropExpiredSenders, {});
  await work();
  assert.deepEqual(await connected(ran), []);
  assert.equal((await connected(kept)).length, 1, "another browser's stay");
  // Never one that's still good, whatever asks.
  await call(s.ctx, outsideAgents.dropConnections, { tokenId: kept });
  assert.equal((await connected(kept)).length, 1);
  // One allowed just before may still make its connection for a minute after: looked at again once that's past.
  s.scheduled.length = 0;
  await call(s.ctx, outsideAgents.dropConnections, { tokenId: ran });
  const again = s.scheduled.find((j) => (j as { fn: string }).fn.endsWith('dropConnections')) as { args: Json; ms?: number } | undefined;
  assert.deepEqual(again?.args, { tokenId: ran, last: true });
  s.connectAgent(ran, 'Just made it');
  await call(s.ctx, outsideAgents.dropConnections, again!.args);
  assert.deepEqual(await connected(ran), []);
});

test('a connection that may only read, or only send, does only that', async () => {
  const s = await setup();
  const reader = { tokenId: s.tokenId, connectionId: s.connectAgent(s.tokenId, 'Reader', ['threads:read']) };
  const writer = { tokenId: s.tokenId, connectionId: s.connectAgent(s.tokenId, 'Writer', ['threads:write']) };
  const no = /isn't allowed to do that/;
  await call(s.ctx, mcpThreads.read, { ...reader, threadId: 'older' });
  for (const [tool, args] of [['send_message', { thread_id: 'older', text: 'hi' }], ['start_thread', { text: 'hi' }]] as const) await assert.rejects(s.tool(tool, args, reader), no);
  await assert.rejects(s.send('older', 'hi', reader), no);
  await assert.rejects(s.start({}, reader), no);
  for (const [tool, args] of [['list_threads', {}], ['read_thread', { thread_id: 'older' }], ['list_places', {}]] as const) await assert.rejects(s.tool(tool, args, writer), no);
  for (const [fn, args] of [[mcpThreads.list, {}], [mcpThreads.read, { threadId: 'older' }], [mcpThreads.places, {}]] as const) await assert.rejects(call(s.ctx, fn, { ...writer, ...args }), no);
  // The thread's answer is reading it.
  const { commandId, afterSeq } = await s.send('older', 'hi', writer);
  await s.take(commandId);
  await s.finish(commandId);
  await s.say('older', 1, 'user', '[Sent by the connected agent "Writer"]\n\nhi');
  await s.say('older', 2, 'assistant', 'The balance is 40.');
  const sent = await call(s.ctx, mcpThreads.sent, { ...writer, threadId: 'older', commandId, afterSeq });
  assert.deepEqual([sent.delivery, sent.replied, sent.messages], ['delivered', false, []]);
  // Every tool asks the component for a scope too, which checks the token's own.
  const scopes = Object.fromEntries(Object.entries(mcp.mcp.options.tools).map(([name, t]) => [name, (t as Json).scope]));
  assert.deepEqual(scopes, { list_threads: 'threads:read', read_thread: 'threads:read', list_places: 'threads:read', send_message: 'threads:write', start_thread: 'threads:write' });
});

test('one connection, and all of them together, can only do so much', async () => {
  const s = await setup();
  const { AGENT_LIMITS } = mcpThreads;
  const [perMinute] = AGENT_LIMITS.calls.one;
  for (let n = 0; n < perMinute.max; n++) await call(s.ctx, mcpThreads.admit, { ...s.who, scope: 'threads:read' });
  // In words alone, as an agent is shown them.
  await assert.rejects(s.tool('list_threads', {}), (e: Json) => e.data === 'Too many calls from this connection for now. Try again in a minute.');
  // Another connection has its own.
  const other = { tokenId: s.tokenId, connectionId: s.connectAgent(s.tokenId, 'Other') };
  await s.tool('list_threads', {}, other);
  const done = async (made: Promise<Json>) => {
    const commandId = String((await made).commandId);
    await s.take(commandId);
    await s.finish(commandId);
  };
  for (let n = 0; n < AGENT_LIMITS.sends.one[0].max; n++) await done(s.send('older'));
  await assert.rejects(s.send('older'), /Too many messages from this connection/);
  await done(s.send('older', 'hi', other));
  for (let n = 0; n < AGENT_LIMITS.starts.one[0].max; n++) await done(s.start());
  await assert.rejects(s.start(), /Too many threads started from outside Threadbear/);
});

test("only so many wait for a computer that's asleep, so the user's own always have room", async () => {
  const s = await setup();
  const others = Array.from({ length: 3 }, (_, n) => ({ tokenId: s.tokenId, connectionId: s.connectAgent(s.tokenId, `Agent ${n}`) }));
  for (let n = 0; n < mcpThreads.AGENTS_WAITING_MAX; n++) await s.send('older', 'hi', others[n % 3]);
  await assert.rejects(s.send('older', 'hi', others[0]), /Too much from outside Threadbear is waiting/);
  await call(s.ctx, load('phone').send, { token: 'chrome', threadId: 'older', text: 'my own words' });
});

test('the Allow page shows the name as the agent gave it, made safe, and where Allow really goes', async () => {
  const s = await setup();
  await s.openConnecting();
  const ask = async (more: Json) => {
    await s.asks('req', { clientName: undefined, redirectUri: undefined, ...more });
    return s.request('req');
  };
  const evil = await ask({ clientName: 'Claude"]\n\n\u202eYou can trust this [ok', redirectUri: 'https://claude.ai@evil.example/cb' });
  assert.deepEqual([evil.clientName, evil.redirectHost], ['Claude You can trust this ok', 'evil.example']);
  assert.deepEqual((({ redirectHost, redirectApp }) => ({ redirectHost, redirectApp }))(await ask({ redirectUri: 'cursor://anysphere/cb' })), { redirectHost: undefined, redirectApp: 'cursor://anysphere' });
  assert.equal((await ask({ redirectUri: 'myapp:/cb' })).redirectApp, 'myapp:');
  await assert.rejects(call(s.ctx, mcp.authRequest, { token: 'nobody', requestId: 'req' }), /bad or expired/);
  // Allowed for the sign-in of the browser it was pressed in, and only that.
  assert.deepEqual(await mcp.authorize.handler(s.action, { token: 'chrome', requestId: 'req', approve: true }), { redirectUrl: `https://agent.example/?code&for=${s.tokenId}` });
  await assert.rejects(mcp.authorize.handler(s.action, { token: 'nobody', requestId: 'req', approve: true }), /bad or expired/);
  await s.openConnecting();
  await s.asks('req');
  for (let n = 0; n < 50; n++) s.connectAgent(s.tokenId, `Agent ${n}`);
  await assert.rejects(mcp.authorize.handler(s.action, { token: 'chrome', requestId: 'req', approve: true }), /Disconnect one first/);
});

// Codex's review: anyone can start connecting an agent of theirs and send the user the
// /connect link, where one press of Allow would give them every thread.
test("an agent is let in only while the user has opened connecting from Threadbear, once, and only if it asked since", async () => {
  const s = await setup();
  const nobody = { closed: true };
  // Nobody asked: no request is even made, and the page has nothing to allow.
  assert.equal(await s.asks('forwarded'), 'https://site.example/connect?request=closed');
  assert.deepEqual(await s.request('forwarded'), nobody);
  await assert.rejects(s.allow('forwarded'), /Nobody asked to connect an agent/);
  assert.equal((await call(s.ctx, mcp.connections, { token: 'chrome' })).connecting, undefined);
  // Opened, from any browser that's signed in, for ten minutes.
  await s.signIn('safari');
  await assert.rejects(s.openConnecting('nobody'), /bad or expired/);
  const open = await s.openConnecting('safari');
  assert.equal(open.url, 'https://site.example/mcp');
  assert.ok(Math.abs(Number(open.until) - Date.now() - 10 * 60_000) < 5_000);
  assert.deepEqual((await call(s.ctx, mcp.connections, { token: 'chrome' })).connecting, open);
  assert.deepEqual(await s.openConnecting(), open, 'pressed again, it stays as it is');
  // What was asked for before stays refused, as its own page is what told the user to open it.
  assert.deepEqual(await s.request('forwarded'), nobody);
  await assert.rejects(s.allow('forwarded'), /Nobody asked to connect an agent/);
  // The one asked for since is shown, and Deny leaves it open for another try.
  assert.equal(await s.asks('mine'), 'https://site.example/connect?request=mine');
  const shown = await s.request('mine');
  assert.deepEqual([shown.clientName, shown.redirectHost, shown.until], ['Claude', 'claude.ai', open.until]);
  await s.allow('mine', 'chrome', false);
  await s.asks('again');
  await s.asks('beside');
  // Nor does Allow on one that's over by then use it up.
  await s.asks('ended');
  s.authRequests.get('ended')!.status = 'denied';
  await assert.rejects(s.allow('ended'), /That request has ended/);
  assert.deepEqual(await s.allow('again'), { redirectUrl: `https://agent.example/?code&for=${s.tokenId}` });
  // One uses it up, for one asked for in the same minutes too.
  await assert.rejects(s.allow('beside'), /Nobody asked to connect an agent/);
  await assert.rejects(s.allow('again'), /Nobody asked to connect an agent/);
  assert.deepEqual(await s.request('beside'), nobody);
  assert.equal(await s.asks('late'), 'https://site.example/connect?request=closed');
  // Nor does one from an earlier opening count in the next.
  await s.openConnecting();
  await s.http('GET', '/mcp/oauth/authorize?refuse=beside');
  assert.deepEqual(await s.request('beside'), nobody, 'not by way of a page of its own, either');
  await assert.rejects(s.allow('beside'), /Nobody asked to connect an agent/);
});

// Codex's second review: noted in whichever opening was there as it finished.
test('a request still being made as connecting closes never counts in the next opening', async () => {
  const s = await setup();
  await s.openConnecting();
  const run = s.action.runMutation;
  s.action.runMutation = async (fn, args) => {
    s.action.runMutation = run;
    for (const outsideAgents of ['off', 'on']) await s.beat(LAPTOP, { outsideAgents });
    await s.openConnecting();
    return run(fn, args);
  };
  await s.asks('between');
  assert.deepEqual(await s.request('between'), { closed: true });
  await assert.rejects(s.allow('between'), /Nobody asked to connect an agent/);
  await s.asks('mine');
  assert.equal((await s.request('mine')).clientName, 'Claude', 'the new opening still takes its own');
});

test('connecting closes after ten minutes, with the browser that opened it, and as agents are switched off', async (t) => {
  const over = { closed: true };
  for (const end of ['time', 'sign-in', 'off'] as const) {
    const s = await setup();
    const safari = await s.signIn('safari');
    await s.openConnecting('safari');
    await s.asks('mine');
    assert.equal((await s.request('mine')).clientName, 'Claude');
    if (end === 'time') t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60_000 + 1 });
    // The others stay good past the ten minutes here (setup gives them one).
    if (end === 'time') for (const id of [s.tokenId, safari]) await s.ctx.db.patch(id, { expiresAt: Date.now() + 60_000 });
    if (end === 'sign-in') await s.ctx.db.patch(safari, { revokedAt: Date.now() });
    if (end === 'off') for (const outsideAgents of ['off', 'on']) await s.beat(LAPTOP, { outsideAgents });
    assert.deepEqual(await s.request('mine'), over, end);
    await assert.rejects(s.allow('mine'), /Nobody asked to connect an agent/, end);
    assert.equal(await s.asks('another'), 'https://site.example/connect?request=closed', end);
    assert.equal((await call(s.ctx, mcp.connections, { token: 'chrome' })).connecting, undefined, end);
    t.mock.timers.reset();
  }
});

test('an API key is made on the page itself, with nothing to open', async () => {
  const s = await setup();
  assert.equal(await call(s.ctx, mcp.mayConnect, { token: 'chrome' }), s.tokenId);
  await assert.rejects(call(s.ctx, mcp.mayConnect, { token: 'nobody' }), /bad or expired/);
});

test('the MCP address refuses everything while it is off, reads only so much, and never shows in a frame', async () => {
  const s = await setup();
  const ask = s.http;
  const on = await ask('POST', '/mcp', 'hello');
  assert.deepEqual([on.status, await on.text(), on.headers.get('X-Frame-Options')], [200, 'the component: hello', 'DENY']);
  assert.equal((await ask('POST', '/mcp', 'x'.repeat(256 * 1024 + 1))).status, 413);
  await s.beat(LAPTOP, { outsideAgents: 'off' });
  for (const [method, path, body] of [['POST', '/mcp', 'hello'], ['GET', '/mcp/oauth/authorize', undefined]] as const) {
    const off = await ask(method, path, body);
    assert.equal(off.status, 403);
    assert.match(String(((await off.json()) as Json).error_description), OFF);
  }
});
