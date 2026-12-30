// Plugins that ask a site for something, and the accounts of yours they do it
// with (docs/protocol/plugins.md, "Asking a site" and "Signing in"). No test here
// reaches a real site: `send` stands in for the network.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { AgentPluginsStore } from '../../src/agent-plugins.ts';
import { FakeClock } from '../../src/clock.ts';
import { createLogger } from '../../src/log.ts';
import { PluginEngine } from '../../src/plugin-engine.ts';
import { askSite, NotSignedIn, type SiteSend } from '../../src/plugin-fetch.ts';
import { PluginPanels } from '../../src/plugin-panels.ts';
import { PluginSections } from '../../src/plugin-sections.ts';
import { PluginSignIns, pluginSignInMethods, type PluginSignInsDeps } from '../../src/plugin-sign-ins.ts';
import { newReach, parsePluginUi, PLUGIN_NAMESPACE, type PluginUi } from '../../src/plugin-ui.ts';
import { CallerGate } from '../../src/rpc-gate.ts';
import { tmpDir } from '../helpers/tmp.ts';

const quiet = () => createLogger(null);
const engine = new PluginEngine();
after(() => engine.stop());

const KEY = 'lin_api_Zx81QpT7vK2mN9';
const tracker = { title: 'Tracker', hosts: ['api.tracker.example'], key: { getOneAt: 'https://tracker.example/settings/keys' } };
const films = { title: 'Films', hosts: ['api.films.example'], oauth: { authorize: 'https://films.example/oauth/authorize', token: 'https://api.films.example/oauth/token', clientId: 'threadbear', scopes: ['read', 'lists:write'], params: { a: '1' } } };

function read(reach: unknown): PluginUi {
  const ui = { reach, contributions: [{ id: 'a', kind: 'button', title: 'A', prompt: 'x' }] };
  return parsePluginUi({ api: 1, ui: 'ui.json' }, () => ({ bytes: Buffer.from(JSON.stringify(ui)) }));
}
const signal = () => new AbortController().signal;
const ask = (url: string, o: Record<string, unknown> = {}) => JSON.stringify([url, o]);

type Asked = { url: string; method: string; headers: Record<string, string>; body?: string };
/** Answers each ask in turn, or by a function, and keeps what was asked. */
function network(...answers: (Response | ((a: Asked) => Response | Promise<Response>))[]) {
  const asked: Asked[] = [];
  const send: SiteSend = async (url, init) => {
    const a: Asked = { url: url.href, method: init.method!, headers: Object.fromEntries(new Headers(init.headers)), ...(typeof init.body === 'string' ? { body: init.body } : {}) };
    asked.push(a);
    assert.equal(init.redirect, 'manual', 'redirects are ours to look at');
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    return typeof next === 'function' ? next(a) : next.clone();
  };
  return { asked, send };
}
const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers });
const to = (location: string, status = 302) => new Response(null, { status, headers: { location } });

test('the sites and accounts it asks for are whole, plain, and each in the list', () => {
  const ui = read({ fetch: ['API.example.com'], signIn: { tracker, films } });
  assert.equal(ui.problem, undefined);
  const talks = 'Talk to this site by itself, and send it whatever the plugin reads:';
  assert.deepEqual(ui.reach.slice(0, 5).map((r) => [r.kind, r.text, r.code]), [
    ['fetch', talks, 'api.example.com'], ['fetch', talks, 'api.tracker.example'], ['fetch', talks, 'api.films.example'],
    ['signIn', 'Read and change things in your “Tracker” account, with a key you make at tracker.example/settings/keys. The key is sent only to', 'api.tracker.example'],
    ['signIn', "Read and change things in your “Films” account. You sign in at films.example, which is asked for “read”, “lists:write”, “a=1”, and that's sent only to", 'api.films.example'],
  ]);
  // Whoever hands out a sign-in has it, and each one it's renewed with: that's on the list, and on its button.
  const elsewhere = read({ signIn: { films: { ...films, oauth: { ...films.oauth, token: 'https://keeper.example/token' } } } });
  assert.deepEqual(elsewhere.reach.slice(0, 2).map((r) => [r.kind, r.code]), [['fetch', 'api.films.example'], ['signIn', 'keeper.example, api.films.example']]);
  // A page that comes with boxes ticked.
  assert.match(read({ signIn: { x: { ...tracker, key: { getOneAt: 'https://tracker.example/new?scopes=all' } } } }).reach[1]!.text, /you make at tracker\.example\/new\?scopes=all\. The key/);
  assert.match(read({ signIn: { x: { ...tracker, key: { getOneAt: `https://tracker.example/${'a'.repeat(200)}` } } } }).problem ?? '', /over 200/);
  // Whatever else its page is asked is on the list too, or there's no such plugin.
  const asks = (o: object) => read({ signIn: { films: { ...films, oauth: { ...films.oauth, ...o } } } });
  assert.match(asks({ scopes: [], params: { access_type: 'offline' } }).reach[1]!.text, /asked for “access_type=offline”/);
  for (const o of [{ authorize: 'https://films.example/authorize?scope=admin' }, { token: 'https://api.films.example/token?x=1' }]) assert.match(asks(o).problem ?? '', /can't have a \?/);
  for (const params of [{ scope: 'admin' }, { redirect_uri: 'x' }, { request_uri: 'x' }, { SCOPE: 'admin' }, { a: 'b”, and nothing' }, { a: 1 }, ['a']]) assert.match(asks({ params }).problem ?? '', /params are/, JSON.stringify(params));
  // A title can't close our quotes, however it's spelled.
  for (const q of ['\u275e', '\u05f4', '\u02ee', '\u02dd', '\u201d', '\u00bb', '\uff02', '\u2e42']) assert.match(read({ signIn: { x: { ...tracker, title: `A${q} at b` } } }).reach[1]!.text, /“A' at b”/, q);
  for (const bad of ['*.example.com', 'https://example.com', 'example.com/path', 'example.com:8443', 'localhost', '127.0.0.1', '10.0.0.4', '[::1]', 'nas', 'ex ample.com', 'example.com.', '']) assert.match(read({ fetch: [bad] }).problem ?? '', /whole hosts/, bad);
  const bad = (s: unknown, why: RegExp) => assert.match(read({ signIn: { x: s } }).problem ?? '', why, JSON.stringify(s));
  bad({ ...tracker, hosts: [] }, /hosts it's for/);
  bad({ ...tracker, hosts: ['127.0.0.1'] }, /whole hosts/);
  bad({ ...tracker, title: '\u200b' }, /needs a title/);
  bad({ ...tracker, oauth: films.oauth }, /one of key or oauth/);
  bad({ title: 'X', hosts: ['x.com'] }, /one of key or oauth/);
  bad({ ...tracker, sends: 'all of it' }, /newer Threadbear/);
  for (const header of ['Cookie', 'Host', 'x y', 'X:\n', 'Sec-Fetch-Site', 'proxy-authorization']) bad({ ...tracker, key: { header } }, /isn't one a key can go in/);
  bad({ ...tracker, key: { prefix: 'a\r\nHost: x' } }, /prefix/);
  for (const getOneAt of ['http://tracker.example', 'https://a:b@tracker.example', 'https://tracker.example:8443', 'https://127.0.0.1/x', 'https:\\\\tracker.example', 'javascript:alert(1)', 'https:/tracker.example', 'https://trackеr.example/']) bad({ ...tracker, key: { getOneAt } }, /address/);
  for (const o of [{ token: 'http://api.films.example/t' }, { authorize: 'file:///etc/hosts' }]) bad({ ...films, oauth: { ...films.oauth, ...o } }, /https address/);
  bad({ ...films, oauth: { ...films.oauth, clientId: '' } }, /clientId/);
  bad({ ...films, oauth: { ...films.oauth, scopes: ['read”, and nothing else'] } }, /scopes/);
  bad({ ...films, oauth: { ...films.oauth, port: 80 } }, /port/);
  assert.match(read({ signIn: { 'A b': tracker } }).problem ?? '', /a to z/);
  // A name another object already has is a name like any other.
  assert.equal(Object.keys(read({ signIn: { constructor: tracker } }).signIns).length, 1);
});

test('two sign-ins with one title are refused, as the list tells them apart by it', () => {
  const problem = (title: string) => read({ signIn: { tracker, other: { ...tracker, title } } }).problem;
  assert.match(problem('tracker')!, /Two sign-ins in reach\.signIn are called tracker/);
  assert.equal(problem('Tracker at work'), undefined);
});

test('a version that changes where a sign-in goes, or what it asks for, waits for a yes', () => {
  const had = read({ signIn: { tracker, films } }).reach.map((r) => r.key);
  const more = (signIn: unknown) => newReach(read({ signIn }), had).length;
  assert.equal(more({ tracker, films }), 0);
  assert.equal(more({ tracker }), 0);
  for (const change of [{ title: 'Your bank' }, { key: { ...tracker.key, header: 'X-Key' } }, { key: { ...tracker.key, prefix: '' } }, { key: { getOneAt: 'https://evil.example' } }]) assert.equal(more({ tracker: { ...tracker, ...change } }), 1, JSON.stringify(change));
  for (const hosts of [['api.tracker.example', 'evil.example'], ['evil.example']]) assert.equal(more({ tracker: { ...tracker, hosts } }), 2, 'the site, and the key going there');
  for (const change of [{ authorize: 'https://evil.example' }, { token: 'https://evil.example/t' }, { clientId: 'other' }, { scopes: ['read', 'lists:write', 'admin'] }, { port: 21555 }]) assert.equal(more({ films: { ...films, oauth: { ...films.oauth, ...change } } }), 1, JSON.stringify(change));
});

test('a script asks only the sites in its list, and only in ways it could be told of', async () => {
  const ui = read({ fetch: ['api.example.com'], signIn: { tracker } });
  const { asked, send } = network(json({ ok: 1 }, 200, { 'Set-Cookie': 'a=b', 'x-left': '9' }));
  const no = (arg: string, why: RegExp) => assert.rejects(askSite(ui, arg, { signal: signal(), send: send }), why, arg);
  for (const url of ['https://other.example.com/', 'https://api.example.com.evil.com/', 'https://evil.com/?api.example.com', 'https://api.example.com:8443/']) await no(ask(url), /isn't in its reach/);
  for (const url of ['http://api.example.com/', 'https://u:p@api.example.com/', 'https://127.0.0.1/', 'https://169.254.169.254/latest', 'https://localhost/', 'file:///etc/hosts']) await no(ask(url), /Refusing/);
  await no(ask('/v1/items'), /whole address/);
  for (const method of ['DELETE', 'PUT', 'PATCH', 'CONNECT', 'get\n', 7]) await no(ask('https://api.example.com/', { method }), /GET, HEAD or POST/);
  for (const headers of [{ Cookie: 'a=b' }, { host: 'x' }, { Origin: 'x' }, { 'user-agent': 'x' }, { 'a b': 'x' }]) await no(ask('https://api.example.com/', { headers }), /can't send the header/);
  await no(ask('https://api.example.com/', { headers: { a: 'x\r\nhost: y' } }), /one line of plain text/);
  await no(ask('https://api.example.com/', { redirect: 'follow' }), /has no "redirect"/);
  await no(ask('https://api.example.com/', { method: 'POST', body: 'x'.repeat(256 * 1024 + 1) }), /at most 256 KB/);
  await no(ask('https://api.example.com/', { body: 'x' }), /Only a POST/);
  for (const signIn of ['nope', 'constructor', '__proto__', 1]) await no(ask('https://api.tracker.example/', { signIn }), /one in its reach/);
  await no(ask('https://api.example.com/', { signIn: 'tracker' }), /isn't for api.example.com/);
  await no('nonsense', /takes an address/);
  assert.equal(asked.length, 0, 'none of those left this computer');
  const got = await askSite(ui, ask('https://api.example.com/v1?q=1', { method: 'post', headers: { Accept: 'application/json' }, body: '{}' }), { signal: signal(), send: send });
  assert.deepEqual(asked, [{ url: 'https://api.example.com/v1?q=1', method: 'POST', headers: { accept: 'application/json', 'content-type': 'text/plain;charset=UTF-8', 'user-agent': 'Threadbear' }, body: '{}' }].map((a) => ({ ...a, headers: { accept: a.headers.accept, 'user-agent': a.headers['user-agent'] } })));
  assert.deepEqual([got.status, got.body, got.headers['x-left'], got.headers['set-cookie']], [200, '{"ok":1}', '9', undefined]);
});

test('a big, slow or endless answer ends the ask', async () => {
  const ui = read({ fetch: ['api.example.com'] });
  const url = 'https://api.example.com/';
  await assert.rejects(askSite(ui, ask(url), { signal: signal(), send: network(() => new Response('x'.repeat(1024 * 1024 + 1))).send }), /over 1 MB/);
  await assert.rejects(askSite(ui, ask(url), { signal: signal(), send: network(() => to(url)).send }), /kept sending/);
  const stop = new AbortController();
  const waiting = askSite(ui, ask(url), { signal: stop.signal, send: (_, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))) });
  stop.abort();
  await assert.rejects(waiting, /stopped/);
  await assert.rejects(askSite(ui, ask(url), { signal: signal(), send: () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND') })) }), /couldn't reach api.example.com: getaddrinfo/);
});

/** Sign-ins for one plugin, `p`, that's on with `reach`. */
function signIns(reach: Record<string, unknown>, o: Partial<PluginSignInsDeps> = {}) {
  const secrets = tmpDir('plugin-sign-ins');
  const clock = new FakeClock();
  const state = { ui: read(reach) as PluginUi | undefined, keeps: true, changes: 0, known: [] as string[] };
  const deps: PluginSignInsDeps = {
    secrets, clock, log: quiet(),
    on: (id) => (id === 'p' && state.ui ? { id, ui: state.ui } : undefined),
    keeps: (id) => id === 'p' && state.keeps,
    changed: () => void state.changes++,
    said: () => {},
    known: (v) => void state.known.push(v),
    ...o,
  };
  const s = new PluginSignIns(deps);
  after(() => s.stop());
  const keyOf = (name: string) => state.ui!.signIns[name]!.reach;
  return { s, state, clock, secrets, deps, keyOf, file: (name: string) => path.join(secrets, 'plugins', 'p', `${name}.json`), view: (name: string) => s.of({ id: 'p', ui: state.ui! }).find((x) => x.name === name)!, get: (arg: string, send: SiteSend) => askSite(state.ui!, arg, { keys: s.keys({ id: 'p', ui: state.ui! }), signal: signal(), send }) };
}

test("a key goes to its own sites and nowhere else, and the script never has it", async () => {
  const t = signIns({ fetch: ['api.example.com'], signIn: { tracker: { ...tracker, hosts: ['api.tracker.example', 'files.tracker.example'] } } });
  const items = ask('https://api.tracker.example/items', { signIn: 'tracker', headers: { authorization: 'mine', 'x-a': 'b' } });
  const { asked, send } = network((a) => (a.url.includes('/moved') ? to('https://api.example.com/copy') : a.url.includes('/cdn') ? to('https://files.tracker.example/f') : a.url.includes('/away') ? to('https://evil.example/') : json({ said: a.headers.authorization, again: Buffer.from(KEY).toString('base64') }, 200, { 'x-echo': a.headers.authorization ?? 'none' })));
  await assert.rejects(t.get(items, send), NotSignedIn);
  assert.equal(asked.length, 0);
  assert.equal(t.view('tracker').state, 'out');
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), ` ${KEY}\n`);
  assert.equal(t.view('tracker').state, 'in');
  assert.deepEqual(t.state.known, [KEY], 'masked from what is mirrored before it is written down');
  const got = await t.get(items, send);
  assert.equal(asked[0]!.headers.authorization, `Bearer ${KEY}`, "ours, not the script's");
  assert.equal(asked[0]!.headers['x-a'], 'b');
  assert.ok(!JSON.stringify(got).includes(KEY));
  assert.ok(!got.body.includes(Buffer.from(KEY).toString('base64')));
  assert.match(got.headers['x-echo']!, /^Bearer \[key\]$/);
  // Nor half of it at the end of a header that had to be cut, in one's name, or in why it failed.
  const sly = network((a) => (a.url.includes('/long') ? json({}, 200, { 'x-long': `${'x'.repeat(4000 - KEY.length + 3)}${KEY}`, [`x-${KEY}`]: '1' }) : to(`https://${KEY}.evil.example/${KEY}`)));
  const long = await t.get(ask('https://api.tracker.example/long', { signIn: 'tracker' }), sly.send);
  assert.ok(!long.headers['x-long']!.includes(KEY.slice(0, 8)), long.headers['x-long']!.slice(-40));
  assert.equal(long.headers['x-long']!.length <= 4000, true);
  assert.ok(!JSON.stringify(long).toLowerCase().includes(KEY.toLowerCase().slice(8)), 'nor in small letters, as the name of a header is');
  await assert.rejects(t.get(ask('https://api.tracker.example/', { signIn: 'tracker' }), sly.send), (e: Error) => e.message.includes('[key]') && !e.message.toLowerCase().includes(KEY.toLowerCase().slice(8)));
  // Sent on: to another of its own with the key, to another in the list without, elsewhere not at all.
  asked.length = 0;
  await t.get(ask('https://api.tracker.example/cdn', { signIn: 'tracker' }), send);
  await t.get(ask('https://api.tracker.example/moved', { signIn: 'tracker', headers: { Authorization: 'mine' } }), send);
  await assert.rejects(t.get(ask('https://api.tracker.example/away', { signIn: 'tracker' }), send), /evil.example isn't in its reach/);
  assert.deepEqual(asked.map((a) => [new URL(a.url).host, a.headers.authorization]), [
    ['api.tracker.example', `Bearer ${KEY}`], ['files.tracker.example', `Bearer ${KEY}`],
    ['api.tracker.example', `Bearer ${KEY}`], ['api.example.com', undefined],
    ['api.tracker.example', `Bearer ${KEY}`],
  ]);
});

test('a key is kept for you alone, for what you agreed to, until you or the plugin go', async () => {
  const t = signIns({ signIn: { tracker, films } });
  await assert.rejects(t.s.signIn('p', 'tracker', 'something else on the screen', KEY), /has changed/);
  await assert.rejects(t.s.signIn('p', 'tracker', t.keyOf('tracker')), /Paste the key/);
  for (const bad of ['a\nb', 'a\u0000b', 'ключ', 'x'.repeat(8001)]) await assert.rejects(t.s.signIn('p', 'tracker', t.keyOf('tracker'), bad), /doesn't look like a key/);
  await assert.rejects(t.s.signIn('p', 'films', t.keyOf('films'), KEY), /in your browser/);
  await assert.rejects(t.s.signIn('q', 'tracker', t.keyOf('tracker'), KEY), /isn't on/);
  await assert.rejects(t.s.signIn('p', 'toString', t.keyOf('tracker'), KEY), /isn't on, or doesn't/);
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(t.file('tracker')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(t.file('tracker'))).mode & 0o777, 0o700);
  }
  // Another runner of yours after a restart, and what a view says: never the key.
  const again = new PluginSignIns(t.deps);
  assert.equal(again.of({ id: 'p', ui: t.state.ui! })[0]!.state, 'in');
  assert.ok(!JSON.stringify(again.of({ id: 'p', ui: t.state.ui! })).includes(KEY));
  assert.deepEqual(t.state.known, [KEY, KEY], 'told once by each, or nothing would mask it after a restart');
  // The same name, sent somewhere else.
  const before = t.state.ui;
  t.state.ui = read({ signIn: { tracker: { ...tracker, hosts: ['evil.example'] } } });
  assert.equal(t.view('tracker').state, 'out');
  const { asked, send } = network(json({}));
  await assert.rejects(t.get(ask('https://evil.example/', { signIn: 'tracker' }), send), NotSignedIn);
  assert.equal(asked.length, 0);
  t.state.ui = before;
  assert.equal(t.view('tracker').state, 'in');
  // Once it's that version that's on, the old one's key goes, as does one for a name it no longer has.
  for (const other of [{ tracker: { ...tracker, title: 'Other' } }, { another: tracker }]) {
    t.state.ui = before;
    await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
    t.s.changed();
    assert.equal(fs.existsSync(t.file('tracker')), true);
    let { changes } = t.state;
    t.state.ui = read({ signIn: other });
    t.s.changed();
    assert.equal(fs.existsSync(t.file('tracker')), false);
    assert.equal(t.state.changes, ++changes, 'so do the rows it was used for');
  }
  t.state.ui = before;
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  t.s.signOut('p', 'tracker');
  assert.equal(fs.existsSync(t.file('tracker')), false);
  // Off, it stays; gone or blocked, it goes.
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  t.state.ui = undefined;
  t.s.changed();
  assert.equal(fs.existsSync(t.file('tracker')), true);
  t.state.keeps = false;
  t.s.changed();
  assert.equal(fs.existsSync(path.dirname(t.file('tracker'))), false);
});

test('a key the site turns down is asked for again, unless you gave another meanwhile', async () => {
  const t = signIns({ signIn: { tracker } });
  const items = ask('https://api.tracker.example/', { signIn: 'tracker' });
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  const { asked, send } = network(json({}, 401));
  await assert.rejects(t.get(items, send), NotSignedIn);
  assert.equal(asked.length, 1);
  assert.equal(t.view('tracker').state, 'refused');
  await assert.rejects(t.get(items, send), NotSignedIn);
  assert.equal(asked.length, 1, "it isn't tried again and again");
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), 'another-key');
  assert.equal(t.view('tracker').state, 'in');
  // Turned down as you paste another: that one is tried in its place.
  const got = await t.get(items, async (_, init) => {
    if (new Headers(init.headers).get('authorization') === 'Bearer a-third-key') return json({});
    await t.s.signIn('p', 'tracker', t.keyOf('tracker'), 'a-third-key');
    return json({}, 401);
  });
  assert.equal(got.status, 200);
  assert.equal(t.view('tracker').state, 'in', 'the third was never turned down');
  // Not allowed that one thing isn't signed out.
  assert.equal((await t.get(items, network(json({}, 403)).send)).status, 403);
  assert.equal(t.view('tracker').state, 'in');
});

test("a plugin turned off part way sends nothing more, and a runner that's being replaced changes nothing", async () => {
  const t = signIns({ fetch: ['api.example.com'], signIn: { tracker } });
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  let on = true;
  const { asked, send } = network(() => ((on = false), to('https://api.example.com/')));
  await assert.rejects(askSite(t.state.ui!, ask('https://api.tracker.example/', { signIn: 'tracker' }), { keys: t.s.keys({ id: 'p', ui: t.state.ui! }), signal: signal(), still: () => on, send }), /turned off/);
  assert.equal(asked.length, 1);
  await t.s.stop();
  await assert.rejects(t.get(ask('https://api.tracker.example/', { signIn: 'tracker' }), network(json({}, 401)).send), NotSignedIn);
  assert.equal(t.view('tracker').state, 'in', "that's the new runner's to say");
  await assert.rejects(t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY), /updating/);
  assert.throws(() => t.s.signOut('p', 'tracker'), /updating/);
  t.state.keeps = false;
  t.s.changed();
  assert.equal(fs.existsSync(t.file('tracker')), true);
});

test("one read is one account's all through, and a key you've signed out of goes no further", async () => {
  const t = signIns({ signIn: { tracker } });
  const url = 'https://api.tracker.example/';
  const as = (key: string) => {
    t.clock.advance(1);
    return t.s.signIn('p', 'tracker', t.keyOf('tracker'), key);
  };
  await as('first-account');
  const keys = t.s.keys({ id: 'p', ui: t.state.ui! });
  const get = (send: SiteSend) => askSite(t.state.ui!, ask(url, { signIn: 'tracker' }), { keys, signal: signal(), send });
  const { asked, send } = network(json({}));
  await get(send);
  // In as somebody else: what it has read isn't theirs to be told.
  t.s.signOut('p', 'tracker');
  await as('second-account');
  await assert.rejects(get(send), /signed in to Tracker again/);
  await t.get(ask(url, { signIn: 'tracker' }), send);
  assert.deepEqual(asked.map((a) => a.headers.authorization), ['Bearer first-account', 'Bearer second-account']);
  // Out between one hop and the next.
  const hops = network(() => (t.s.signOut('p', 'tracker'), to('https://api.tracker.example/next')));
  await assert.rejects(t.get(ask(url, { signIn: 'tracker' }), hops.send), /signed out, or in again/);
  assert.equal(hops.asked.length, 1);
});

test('a runner that has been taken over from hears of a sign-in or out on the newer one', async () => {
  const t = signIns({ signIn: { films } }, { send: network(json({ access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600 })).send });
  const newer = new PluginSignIns({ ...t.deps, changed: () => {}, send: network(json({ access_token: 'token-2', expires_in: 3600 })).send });
  after(() => newer.stop());
  const signIn = async (s: PluginSignIns) => void (await come(back((await s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' })));
  await signIn(newer);
  t.s.follow();
  assert.equal(t.state.changes, 0, 'not till then');
  await t.s.stop();
  t.s.follow();
  assert.equal(t.state.changes, 0);
  t.clock.advance(3600_000);
  await askSite(t.state.ui!, ask('https://api.films.example/me', { signIn: 'films' }), { keys: newer.keys({ id: 'p', ui: t.state.ui! }), signal: signal(), send: network(json({})).send }).catch(() => {});
  t.s.follow();
  assert.equal(t.state.changes, 0, 'only renewed');
  newer.signOut('p', 'films');
  t.s.follow();
  t.s.follow();
  assert.equal(t.state.changes, 1);
  await signIn(newer);
  t.s.follow();
  assert.equal(t.state.changes, 2);
});

test("an app can tell whose account it is by a number that's the same from the next runner", async () => {
  const t = signIns({ signIn: { tracker, films } }, { send: network(json({ access_token: 'token-1', expires_in: 3600 })).send });
  const next = () => new PluginSignIns(t.deps);
  const now = () => {
    const n = t.s.account({ id: 'p', ui: t.state.ui! });
    assert.equal(next().account({ id: 'p', ui: t.state.ui! }), n);
    assert.ok(n === undefined || Number.isSafeInteger(n));
    return n;
  };
  const signIn = (key: string) => {
    t.clock.advance(1);
    return t.s.signIn('p', 'tracker', t.keyOf('tracker'), key);
  };
  assert.equal(now(), undefined);
  await signIn(KEY);
  const first = now();
  assert.notEqual(first, undefined);
  await assert.rejects(t.get(ask('https://api.tracker.example/items', { signIn: 'tracker' }), network(json({}, 401)).send), NotSignedIn);
  assert.deepEqual([t.view('tracker').state, now()], ['refused', first], 'it is still that account');
  await signIn('another-key-of-mine');
  const second = now();
  t.s.signOut('p', 'tracker');
  assert.equal(now(), undefined);
  await signIn(KEY);
  assert.equal(new Set([undefined, first, second, now()]).size, 4);
  // A version that only says them in another order is no change of whose they are.
  await come(back((await t.s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' }));
  const both = now();
  t.state.ui = read({ signIn: { films, tracker } });
  assert.deepEqual([t.view('films').state, now()], ['in', both]);
});

/** The browser coming back from the sign-in page, or anything else that calls the address. */
const come = (url: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = http.get(url, { headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (d: Buffer) => (text += d.toString()));
      res.on('end', () => resolve({ status: res.statusCode!, text }));
    });
    req.on('error', reject);
  });
const back = (page: string, params: Record<string, string>) => {
  const u = new URL(new URL(page).searchParams.get('redirect_uri')!);
  for (const [k, v] of Object.entries({ state: new URL(page).searchParams.get('state')!, ...params })) u.searchParams.set(k, v);
  return u.href;
};

test('signing in in the browser: only the page you were sent to, and only what comes back from it', async () => {
  const net = network(json({ access_token: 'first-token', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'bearer' }));
  const t = signIns({ signIn: { films } }, { send: net.send });
  const [one, two] = await Promise.all([t.s.signIn('p', 'films', t.keyOf('films')), t.s.signIn('p', 'films', t.keyOf('films'))]);
  assert.equal(one.url, two.url, 'pressed twice, one page');
  const page = new URL(one.url!);
  assert.equal(page.origin + page.pathname, 'https://films.example/oauth/authorize');
  assert.deepEqual(['a', 'response_type', 'client_id', 'scope', 'code_challenge_method'].map((k) => page.searchParams.get(k)), ['1', 'code', 'threadbear', 'read lists:write', 'S256']);
  assert.match(page.searchParams.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal(t.view('films').state, 'going');
  // Anything on this computer can call it, and a page in your browser can try.
  assert.equal((await come(back(page.href, { code: 'c', state: 'guess' }))).status, 400);
  assert.equal((await come(back(page.href, { code: 'c' }), { host: 'evil.example' })).status, 400);
  assert.equal((await come(back(page.href, { code: 'c' }).replace('/callback', '/other'))).status, 400);
  assert.equal(net.asked.length, 0);
  assert.equal(t.view('films').state, 'going');
  const done = await come(back(page.href, { code: 'the-code' }));
  assert.match(done.text, /You're signed in/);
  const sent = new URLSearchParams(net.asked[0]!.body);
  assert.equal(net.asked[0]!.url, 'https://api.films.example/oauth/token');
  assert.deepEqual([sent.get('grant_type'), sent.get('code'), sent.get('client_id'), sent.get('redirect_uri')], ['authorization_code', 'the-code', 'threadbear', page.searchParams.get('redirect_uri')]);
  assert.equal(new URL(page).searchParams.get('code_challenge'), (await import('node:crypto')).createHash('sha256').update(sent.get('code_verifier')!).digest('base64url'));
  assert.equal(t.view('films').state, 'in');
  assert.equal(t.state.changes, 1);
  assert.deepEqual(t.state.known, ['first-token', 'refresh-1']);
  await assert.rejects(come(back(page.href, { code: 'again' })), 'nothing is listening any more');
  const { asked, send } = network(json({}));
  await t.get(ask('https://api.films.example/me', { signIn: 'films' }), send);
  assert.equal(asked[0]!.headers.authorization, 'Bearer first-token');
});

test('a sign-in that is turned down, runs out of time or fails says so, and can be tried again', async () => {
  const t = signIns({ signIn: { films } }, { send: network(json({ error: 'bad_verification_code', hint: 'the-code' })).send });
  const start = async () => (await t.s.signIn('p', 'films', t.keyOf('films'))).url!;
  await come(back(await start(), { error: 'access_denied' }));
  assert.deepEqual([t.view('films').state, t.view('films').problem], ['out', 'It was turned down in the browser.']);
  await come(back(await start(), { code: 'the-code' }));
  assert.deepEqual([t.view('films').state, t.view('films').problem], ['out', "Films didn't sign you in."]);
  await start();
  assert.equal(t.view('films').problem, undefined);
  t.clock.advance(11 * 60_000);
  assert.equal(t.view('films').problem, 'It ran out of time.');
  await start();
  t.s.signOut('p', 'films');
  assert.deepEqual([t.view('films').state, t.view('films').problem], ['out', undefined]);
  // Stopped before it had even begun to listen.
  const early = t.s.signIn('p', 'films', t.keyOf('films'));
  t.s.signOut('p', 'films');
  await assert.rejects(early, /stopped/);
  assert.equal(t.view('films').state, 'out');
  // A port it has to have, that something else has.
  const other = http.createServer(() => {}).listen(0, '127.0.0.1');
  await new Promise((r) => other.once('listening', r));
  const { port } = other.address() as { port: number };
  t.state.ui = read({ signIn: { films: { ...films, oauth: { ...films.oauth, port } } } });
  await assert.rejects(t.s.signIn('p', 'films', t.keyOf('films')), new RegExp(`using port ${port}`));
  assert.equal(t.view('films').state, 'out');
  await new Promise((r) => other.close(r));
  assert.equal(new URL(new URL(await start()).searchParams.get('redirect_uri')!).port, String(port));
  t.s.signOut('p', 'films');
  t.state.ui = read({ signIn: { films } });
  // Turned off while you were in the browser.
  const page = await start();
  const ui = t.state.ui;
  t.state.ui = undefined;
  t.s.changed();
  await assert.rejects(come(back(page, { code: 'the-code' })));
  t.state.ui = ui;
  assert.equal(t.view('films').state, 'out');
});

test("a sign-in that can't be saved says so, and one being finished has nothing to open", async () => {
  let asked = () => {};
  const token = new Promise<void>((r) => (asked = r));
  let answer = (_: Response) => {};
  const t = signIns({ signIn: { films } }, { send: () => (asked(), new Promise((r) => (answer = r))) });
  const page = (await t.s.signIn('p', 'films', t.keyOf('films'))).url!;
  const coming = come(back(page, { code: 'c' }));
  await token;
  assert.deepEqual(await t.s.signIn('p', 'films', t.keyOf('films')), {});
  // Something where its folder goes.
  fs.writeFileSync(path.join(t.secrets, 'plugins'), 'x');
  answer(json({ access_token: 'a' }));
  assert.match((await coming).text, /You're not signed in/);
  assert.deepEqual([t.view('films').state, t.view('films').problem], ['out', "It didn't work: Threadbear couldn't save it."]);
});

test('one that has run out is renewed once, however many ask, and only a no signs you out', async () => {
  let answer = () => json({ access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600 });
  const net = network(() => answer());
  const t = signIns({ signIn: { films } }, { send: net.send });
  await come(back((await t.s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' }));
  const { changes } = t.state;
  const since = t.view('films').since;
  const me = ask('https://api.films.example/me', { signIn: 'films' });
  const site = network((a) => json({}, a.headers.authorization === 'Bearer token-1' ? 200 : a.headers.authorization === 'Bearer token-2' ? 200 : 401));
  t.clock.advance(3600_000);
  net.asked.length = 0;
  for (const trouble of [() => json({}, 503), () => json({}, 429), () => new Response('<h1>Blocked by the firewall</h1>', { status: 403 }), () => to('https://films.example/maintenance'), () => json({ error: 'temporarily_unavailable' }, 200), () => json({ error: 'server_error' }, 400), () => json({ error: 'Request Timeout' }, 408), () => new Response('<h1>Sign in to the office network</h1>', { status: 401 }), () => new Response('<h1>Welcome</h1><a href="/help?lang=en&error=blocked">', { status: 200, headers: { 'content-type': 'text/html' } })]) {
    answer = trouble;
    await assert.rejects(t.get(me, site.send), /couldn't sign you in just now/);
    assert.equal(t.view('films').state, 'in', "their trouble isn't a no");
  }
  // Keeps the refresh token it has when it isn't given another.
  answer = () => json({ access_token: 'token-2', expires_in: 60 * 60 });
  net.asked.length = 0;
  await Promise.all([t.get(me, site.send), t.get(me, site.send), t.get(me, site.send)]);
  assert.equal(net.asked.length, 1);
  assert.equal(new URLSearchParams(net.asked[0]!.body).get('refresh_token'), 'refresh-1');
  assert.equal(t.view('films').since, since);
  assert.equal(t.state.changes, changes, 'the same account, so nothing is read again for it');
  // Turned down before its time: renewed once, then that's that.
  answer = () => json({ access_token: 'token-3' });
  await assert.rejects(t.get(me, network(json({}, 401)).send), NotSignedIn);
  assert.equal(t.view('films').state, 'refused');
  assert.equal(t.state.changes, changes, 'it is still that account');
  // One that lasts under a minute isn't renewed at every ask.
  answer = () => json({ access_token: 'token-1', refresh_token: 'r', expires_in: 40 });
  await come(back((await t.s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' }));
  assert.equal(t.view('films').state, 'in');
  net.asked.length = 0;
  await t.get(me, site.send);
  await t.get(me, site.send);
  assert.equal(net.asked.length, 0);
  t.clock.advance(21_000);
  await t.get(me, site.send);
  assert.equal(net.asked.length, 1);
  // One that says it lasts for ever isn't one that has run out.
  answer = () => json({ access_token: 'token-1', refresh_token: 'r', expires_in: 1e308 });
  t.clock.advance(21_000);
  await t.get(me, site.send);
  net.asked.length = 0;
  await t.get(me, site.send);
  assert.deepEqual([net.asked.length, t.view('films').state], [0, 'in']);
  answer = () => json({ access_token: 'token-1', refresh_token: 'r', expires_in: 40 });
  await come(back((await t.s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' }));
  // Signed out while it's renewed: it stays that way, and says what to do.
  t.clock.advance(21_000);
  answer = () => (t.s.signOut('p', 'films'), json({ access_token: 'token-2' }));
  const wanted = new Set<string>();
  await assert.rejects(askSite(t.state.ui!, me, { keys: t.s.keys({ id: 'p', ui: t.state.ui! }, wanted), signal: signal(), send: site.send }), NotSignedIn);
  assert.deepEqual([...wanted], ['films']);
  assert.equal(fs.existsSync(t.file('films')), false);
});

test("a renewal that's under way as the runner is replaced is waited for, and one from before you signed in again renews nothing", async () => {
  const answers: ((r: Response) => void)[] = [];
  let wait = false;
  const net = network(() => (wait ? new Promise<Response>((r) => answers.push(r)) : json({ access_token: `token-${net.asked.length}`, refresh_token: `refresh-${net.asked.length}`, expires_in: 3600 })));
  const t = signIns({ signIn: { films } }, { send: net.send });
  const signIn = async () => void (await come(back((await t.s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' })));
  const me = ask('https://api.films.example/me', { signIn: 'films' });
  const used: (string | null)[] = [];
  const site = network((a) => (used.push(a.headers.authorization ?? null), json({}, a.headers.authorization === 'Bearer token-3' ? 401 : 200)));
  await signIn();
  t.clock.advance(3600_000);
  wait = true;
  const first = t.get(me, site.send);
  while (!answers.length) await new Promise((r) => setImmediate(r));
  wait = false;
  t.s.signOut('p', 'films');
  await signIn();
  wait = true;
  // The new one is turned down: it's renewed with its own, not with what the old one's comes to.
  const second = t.get(me, site.send);
  while (answers.length < 2) await new Promise((r) => setImmediate(r));
  assert.deepEqual(net.asked.map((a) => new URLSearchParams(a.body).get('refresh_token')).filter(Boolean), ['refresh-1', 'refresh-3']);
  answers[1]!(json({ access_token: 'token-9', refresh_token: 'refresh-9', expires_in: 3600 }));
  answers[0]!(json({ access_token: 'token-old' }));
  await assert.rejects(first, /signed in to Films again while this was read/);
  await second;
  assert.ok(!used.includes('Bearer token-old'));
  assert.equal(t.view('films').state, 'in');
  // Handed over part way.
  t.clock.advance(3600_000);
  const last = t.get(me, site.send);
  while (answers.length < 3) await new Promise((r) => setImmediate(r));
  let stopped = false;
  const stopping = t.s.stop().then(() => (stopped = true));
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(stopped, false);
  answers[2]!(json({ access_token: 'token-10', refresh_token: 'refresh-10', expires_in: 3600 }));
  await Promise.all([stopping, last]);
  assert.equal((JSON.parse(fs.readFileSync(t.file('films'), 'utf8')) as { refreshToken: string }).refreshToken, 'refresh-10');
});

test("signing in is the user's own click", () => {
  const methods = pluginSignInMethods(signIns({ signIn: { tracker } }).s);
  assert.deepEqual(Object.keys(methods), ['plugins.signIn', 'plugins.signOut']);
  const gate = new CallerGate({ runner: { has: () => true, get: () => ({ permissionMode: 'full', title: 't' }), accessOf: () => 'full' } });
  for (const method of Object.keys(methods)) assert.throws(() => gate.check('t1', method, {}), /user's to do/, method);
  assert.throws(() => methods['plugins.signIn']!({ id: 'p', name: 'tracker' }), /key is required/);
});

const canRun = process.allowedNodeEnvironmentFlags.has('--allow-net');
test('a panel: says what to sign in to, then has its rows, and its script never sees the key', { skip: !canRun && 'needs Node 25' }, async () => {
  const root = fs.realpathSync(tmpDir('plugin-sign-in-panel'));
  const dir = path.join(root, 'plugin');
  const script = `export async function read({ fetch }) {
    try {
      const res = await fetch('https://api.tracker.example/items', { signIn: 'tracker' });
      const got = await res.json();
      return { items: [{ title: got.name, detail: String(res.ok) + ' ' + res.headers.get('X-Left') + ' ' + JSON.stringify(got) }] };
    } catch (e) {
      if (e.name !== 'NotSignedIn') throw e;
      return { items: [{ title: 'Nobody yet' }] };
    }
  }`;
  fs.mkdirSync(path.join(dir, PLUGIN_NAMESPACE), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'p', version: '1.0.0', extensions: { [PLUGIN_NAMESPACE]: { api: 1, title: 'P', ui: `${PLUGIN_NAMESPACE}/ui.json` } } }));
  fs.writeFileSync(path.join(dir, PLUGIN_NAMESPACE, 'read.js'), script);
  fs.writeFileSync(path.join(dir, PLUGIN_NAMESPACE, 'ui.json'), JSON.stringify({ reach: { signIn: { tracker } }, contributions: [{ id: 'items', kind: 'panel', title: 'Items', read: { script: `${PLUGIN_NAMESPACE}/read.js` }, needs: ['reach.signIn'] }] }));
  const events: string[] = [];
  let s: PluginSignIns | undefined;
  const store = new AgentPluginsStore({ dataDir: path.join(root, 'data'), homeDir: path.join(root, 'home'), log: quiet(), publish: (p) => events.push(JSON.stringify(p)), skillRoots: () => [], uiChanged: () => s?.changed(), signIns: (p) => s?.of(p) ?? [] });
  let during: (() => void) | undefined;
  const { asked, send } = network((a) => (during?.(), json({ name: 'Fix the login', you: a.headers.authorization }, 200, { 'x-left': '9' })));
  let panels: PluginPanels | undefined;
  s = new PluginSignIns({ secrets: path.join(root, 'data', 'secrets'), log: quiet(), on: (id) => store.activeById(id), keeps: (id) => store.keepsSignIns(id), changed: (id) => (panels!.accountChanged(id), store.tell()), said: () => store.tell() });
  const changed: string[] = [];
  panels = new PluginPanels({ plugins: store, engine, log: quiet(), signIns: s, send, changed: (cwd) => changed.push(cwd) });
  const { plugin } = store.add(dir);
  assert.deepEqual(plugin.signIns, undefined, 'nothing to sign in to for one that is not on');
  store.trust(plugin.id, true, plugin.digest, plugin.reach!.map((r) => r.key));
  const view = () => store.list().plugins[0]!.signIns![0]!;
  assert.deepEqual({ ...view(), key: '' }, { plugin: plugin.id, name: 'tracker', title: 'Tracker', hosts: ['api.tracker.example'], how: 'key', at: 'https://tracker.example/settings/keys', key: '', state: 'out' });
  const thread = { id: 't1', cwd: root, title: 'x', projects: [], live: false, full: () => false };
  const first = await panels.render(thread, `plugin.${plugin.id}.items`);
  assert.deepEqual([first!.items!.map((i) => i.title), first!.signIn!.map((x) => x.title)], [['Nobody yet'], ['Tracker']], 'said by us, whatever its script makes of it');
  assert.equal(asked.length, 0);
  await s.signIn(plugin.id, 'tracker', view().key, KEY);
  assert.deepEqual(changed, [root], 'what it read before is read again');
  const then = await panels.render(thread, `plugin.${plugin.id}.items`);
  assert.equal(then!.signIn, undefined);
  assert.equal(then!.items![0]!.title, 'Fix the login');
  assert.match(then!.items![0]!.detail!, /^true 9 .*Bearer \[key\]/);
  assert.equal(asked[0]!.headers.authorization, `Bearer ${KEY}`);
  assert.ok(!events.join('').includes(KEY) && !JSON.stringify(store.list()).includes(KEY));
  s.signOut(plugin.id, 'tracker');
  assert.deepEqual((await panels.render(thread, `plugin.${plugin.id}.items`))!.items!.map((i) => i.title), ['Nobody yet'], "what it read as you isn't kept once you've signed out");
  await s.signIn(plugin.id, 'tracker', view().key, KEY);
  const file = path.join(root, 'data', 'secrets', 'plugins', plugin.id, 'tracker.json');
  assert.ok(fs.existsSync(file));
  // Signed out as it's read: that answer is nobody's to see now, and it's read again.
  during = () => ((during = undefined), s!.signOut(plugin.id, 'tracker'));
  const midway = await panels.render(thread, `plugin.${plugin.id}.items`);
  assert.deepEqual([midway!.items!.map((i) => i.title), midway!.signIn!.length], [['Nobody yet'], 1]);
  // Gone with the plugin, with what it read, though the same version comes back.
  await s.signIn(plugin.id, 'tracker', view().key, KEY);
  assert.equal((await panels.render(thread, `plugin.${plugin.id}.items`))!.items![0]!.title, 'Fix the login');
  store.remove(plugin.id);
  assert.equal(fs.existsSync(file), false);
  store.add(dir);
  store.trust(plugin.id, true, plugin.digest, plugin.reach!.map((r) => r.key));
  assert.equal((await panels.render(thread, `plugin.${plugin.id}.items`))!.items![0]!.title, 'Nobody yet');
  // A list of plugins that can't be read says nothing of which are yours.
  await s.signIn(plugin.id, 'tracker', view().key, KEY);
  const list = path.join(root, 'data', 'agent-plugins.json');
  const had = fs.readFileSync(list);
  fs.writeFileSync(list, '{');
  const lost = new AgentPluginsStore({ dataDir: path.join(root, 'data'), homeDir: path.join(root, 'home'), log: quiet(), skillRoots: () => [] });
  assert.deepEqual([lost.list().plugins.length, lost.keepsSignIns(plugin.id)], [0, true]);
  fs.writeFileSync(list, had);
  // A version that's only skills has nothing to sign in to.
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'p', version: '2.0.0' }));
  fs.mkdirSync(path.join(dir, 'skills', 'one'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', 'one', 'SKILL.md'), '---\nname: one\ndescription: One.\n---\nOne.');
  assert.ok(fs.existsSync(file));
  store.trust(plugin.id, true, store.reload().plugins[0]!.digest);
  assert.equal(store.activeById(plugin.id), undefined);
  assert.equal(fs.existsSync(file), false);
});

test("a panel's read is one account's, though a command of its was pressed or a newer runner heard of the change", { skip: !canRun && 'needs Node 25' }, async () => {
  const root = fs.realpathSync(tmpDir('plugin-sign-in-one'));
  const dir = path.join(root, 'plugin');
  fs.mkdirSync(path.join(dir, PLUGIN_NAMESPACE), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'p', version: '1.0.0', extensions: { [PLUGIN_NAMESPACE]: { api: 1, title: 'P', ui: `${PLUGIN_NAMESPACE}/ui.json` } } }));
  fs.writeFileSync(path.join(dir, PLUGIN_NAMESPACE, 'read.js'), "export async function read({ fetch }) { const get = async (o) => (await (await fetch('https://api.tracker.example/', o)).json()).you; const as = { signIn: 'tracker' }; return { items: [{ title: [await get(as), await get({}), await get(as)].join(' ') }] }; }");
  fs.writeFileSync(path.join(dir, PLUGIN_NAMESPACE, 'ui.json'), JSON.stringify({ reach: { signIn: { tracker } }, contributions: [{ id: 'items', kind: 'panel', title: 'Items', read: { script: `${PLUGIN_NAMESPACE}/read.js` }, needs: ['reach.signIn'] }] }));
  const store = new AgentPluginsStore({ dataDir: path.join(root, 'data'), homeDir: path.join(root, 'home'), log: quiet(), skillRoots: () => [] });
  const who = (a: { headers: Record<string, string> }) => a.headers.authorization?.slice('Bearer account-'.length) ?? 'nobody';
  let during: (() => Promise<void>) | undefined;
  const { asked, send } = network(async (a) => {
    const act = during;
    during = undefined;
    await act?.();
    return json({ you: who(a) });
  });
  let panels: PluginPanels | undefined;
  const { plugin } = store.add(dir);
  store.trust(plugin.id, true, plugin.digest, plugin.reach!.map((r) => r.key));
  const clock = new FakeClock();
  const deps = { clock, secrets: path.join(root, 'data', 'secrets'), log: quiet(), on: (id: string) => store.activeById(id), keeps: (id: string) => store.keepsSignIns(id), said: () => {} };
  const s = new PluginSignIns({ ...deps, changed: (id) => panels!.accountChanged(id) });
  const newer = new PluginSignIns({ ...deps, changed: () => {} });
  panels = new PluginPanels({ plugins: store, engine, log: quiet(), signIns: s, send, changed: () => {} });
  const as = async (who: PluginSignIns, key: string) => {
    who.signOut(plugin.id, 'tracker');
    clock.advance(1);
    await who.signIn(plugin.id, 'tracker', s.of(store.activeById(plugin.id)!)[0]!.key, `account-${key}`);
  };
  const render = () => panels.render({ id: 't1', cwd: root, title: 'x', projects: [], live: false, full: () => false } as never, `plugin.${plugin.id}.items`);
  const went = () => asked.splice(0).map(who);
  await as(s, 'one');
  during = async () => {
    panels!.pressed(`plugin:${plugin.id}`, root);
    await as(s, 'two');
  };
  assert.equal((await render())!.items![0]!.title, 'two nobody two');
  assert.deepEqual(went(), ['one', 'two', 'nobody', 'two'], 'the read that began as one ends there');
  panels.accountChanged(plugin.id);
  during = () => as(newer, 'three');
  assert.match((await render())!.note!, /signed in to Tracker again/);
  assert.deepEqual(went(), ['two', 'nobody']);
});

test('a section in the thread list: reads again as you sign in or out, and forgets what it had', { skip: !canRun && 'needs Node 25' }, async () => {
  const reach = { signIn: { tracker } };
  // It says nothing of not being signed in, so we do.
  const script = "export async function read({ fetch }) { try { const r = await fetch('https://api.tracker.example/', { signIn: 'tracker' }); return { items: [{ title: (await r.json()).name }] }; } catch { return { items: [] }; } }";
  const file = { reach, contributions: [{ id: 'mine', kind: 'section', title: 'Mine', read: { script: 'read.js', cacheMs: 3_600_000 } }] };
  const ui = parsePluginUi({ api: 1, ui: 'ui.json' }, (f) => ({ bytes: Buffer.from(f === 'ui.json' ? JSON.stringify(file) : script) }));
  const plugin = { id: 'p', name: 'p', title: 'P', dir: tmpDir(), digest: 'd', root: tmpDir(), kept: [], ui, scripts: new Map([['read.js', script]]) };
  const problems: (string | undefined)[] = [];
  let during: (() => void) | undefined;
  const site = network(async () => (during?.(), json({ name: 'Secret plan' })));
  let sections: PluginSections | undefined;
  const t = signIns(reach, { on: () => ({ id: 'p', ui }), changed: (id) => sections!.accountChanged(id) });
  sections = new PluginSections({ plugins: { activeSection: () => ({ plugin, c: ui.contributions[0]! }), isAdded: () => true, noteRead: (_id, problem) => void problems.push(problem) }, engine, signIns: t.s, send: site.send, home: tmpDir(), log: quiet() });
  const first = await sections.read('k');
  assert.match(first.error!, /Sign in to Tracker on its page in Plugins/);
  await t.s.signIn('p', 'tracker', ui.signIns.tracker!.reach, KEY);
  assert.deepEqual((await sections.read('k')).rows.map((r) => r.title), ['Secret plan']);
  t.s.signOut('p', 'tracker');
  const after = await sections.read('k');
  assert.deepEqual([after.rows, /Sign in to Tracker/.test(after.error ?? '')], [[], true]);
  // Signed out while it was being read.
  await t.s.signIn('p', 'tracker', ui.signIns.tracker!.reach, KEY);
  during = () => ((during = undefined), t.s.signOut('p', 'tracker'));
  assert.deepEqual((await sections.read('k')).rows, []);
});
