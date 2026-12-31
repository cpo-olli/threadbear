// Google Drive, Docs and Sheets: Google's own MCP servers, on one Google
// sign-in of their own (connector-engine/src/google/files.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpDir } from '../helpers/fakes.ts';
import { patiently } from '../helpers/patience.ts';
import { loadConfig } from '../../src/connector-engine/src/config.ts';
import { makeLayout } from '../../src/connector-engine/src/layout.ts';
import { UpstreamManager } from '../../src/connector-engine/src/upstreams.ts';
import { SharedConnectors } from '../../src/shared-connectors.ts';
import { SecretStore } from '../../src/secrets.ts';

const EXAMPLES = path.join(import.meta.dirname, '..', '..', 'src', 'connector-engine', 'config');
const READ_ALL = 'https://www.googleapis.com/auth/drive.readonly';
const OWN_FILES = 'https://www.googleapis.com/auth/drive.file';
const IDS = ['gdrive', 'gdocs', 'gsheets'];

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
}

const text = { type: 'string' };
// A few of the tools Google lists, with the hints and arguments it gives them.
const TOOLS = [
  { name: 'read_file_content', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { fileId: text } }, outputSchema: { type: 'object' } },
  { name: 'create_file', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: { title: text, textContent: text, parentId: text, inheritedPermissionsDisabled: { type: 'boolean' } }, required: ['title'] } },
  { name: 'update_file', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: { fileId: text, title: text, parentId: text, writersCanShare: { type: 'boolean' } } } },
  { name: 'update_doc', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: { documentId: text, requests: { type: 'array' } } } },
  { name: 'trash_file', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: { fileId: text } } },
  { name: 'share_file', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: { fileId: text } } },
  // Ones Google might add, with a wrong hint or none.
  { name: 'publish_file', annotations: { readOnlyHint: true }, inputSchema: { type: 'object' } },
  { name: 'mystery', inputSchema: { type: 'object' } },
];

// Stands in for Google: a token endpoint, and an MCP server that lists its
// tools to anyone and checks the sign-in only on a call, as Google's do.
async function startGoogle(t: TestContext) {
  const google = {
    base: '',
    valid: 'token-1',
    refreshes: 0,
    connects: 0,
    refreshAnswer: 200,
    // Set to hold those requests for a token until it resolves.
    hold: {} as { sign_in?: Promise<void>; refresh_token?: Promise<void> },
    grantScope: READ_ALL + ' ' + OWN_FILES,
    refuse: undefined as undefined | 'forbidden' | 'scope' | 'token',
    calls: [] as { authorization: string; body: string }[],
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const answer = (status: number, value: unknown, headers = {}) =>
      void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value));
    if (req.url === '/token') {
      const renewing = new URLSearchParams(body).get('grant_type') === 'refresh_token';
      if (renewing) google.refreshes++;
      await (renewing ? google.hold.refresh_token : google.hold.sign_in);
      if (google.refreshAnswer !== 200) return answer(google.refreshAnswer, google.refreshAnswer === 400 ? { error: 'invalid_grant' } : {});
      google.valid = 'renewed-' + google.refreshes;
      return answer(200, { access_token: google.valid, refresh_token: 'refresh', expires_in: 3600, scope: google.grantScope });
    }
    if (req.method !== 'POST') return void res.writeHead(405).end();
    const { id, method } = JSON.parse(body) as { id?: number; method: string };
    if (id === undefined) return void res.writeHead(202).end();
    const result = (value: unknown) => answer(200, { jsonrpc: '2.0', id, result: value });
    if (method === 'initialize') google.connects++;
    if (method === 'initialize') return result({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } });
    if (method === 'tools/list') return result({ tools: TOOLS });
    const authorization = req.headers.authorization ?? '';
    google.calls.push({ authorization, body });
    if (google.refuse === 'token' || authorization !== 'Bearer ' + google.valid) return answer(401, { error: 'invalid_token' }, { 'www-authenticate': 'Bearer error="invalid_token"' });
    if (google.refuse === 'forbidden') return answer(403, { error: 'not a file this app made' });
    if (google.refuse === 'scope') return answer(403, {}, { 'www-authenticate': `Bearer error="insufficient_scope", scope="https://www.googleapis.com/auth/drive"` });
    return result({ content: [{ type: 'text', text: 'the words in it' }], structuredContent: {} });
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  google.base = `http://127.0.0.1:${address.port}`;
  return google;
}

const savedSignIn = (more = {}) => ({
  accessToken: 'token-1',
  refreshToken: 'refresh',
  expiresAt: Date.now() + 3_600_000,
  scope: READ_ALL + ' ' + OWN_FILES,
  email: 'me@example.test',
  ...more,
});

async function connectFiles(t: TestContext, signIn: Record<string, unknown> | undefined) {
  const google = await startGoogle(t);
  const layout = makeLayout({ root: tmpDir() });
  writeJson(path.join(layout.clientsDir, 'google-drive.json'), { client_id: 'client', client_secret: 'sample-secret' });
  if (signIn) writeJson(path.join(layout.oauthDir, 'google-drive.json'), signIn);
  const upstreams = loadConfig({ configDir: tmpDir(), examplesDir: EXAMPLES })
    .upstreams.filter((u) => IDS.includes(u.id))
    .map((u) => ({ ...u, enabled: true, url: google.base + '/mcp' }) as typeof u);
  const manager = new UpstreamManager(upstreams, {
    layout,
    publicUrl: 'http://127.0.0.1:8796',
    fetch,
    googleEndpoints: { authorize: google.base + '/authorize', token: google.base + '/token' },
  });
  t.after(() => manager.stop());
  const [drive, docs, sheets] = IDS.map((id) => manager.get(id)!);
  const all = [drive, docs, sheets];
  await Promise.all(all.map((c) => c.connect()));
  return { google, drive, docs, sheets, all, states: () => all.map((c) => c.state) };
}

test("the sign-in goes only to Google's own Drive, Docs and Sheets servers, and never shares Gmail's", () => {
  const load = (entry: Record<string, unknown> = {}, ...others: unknown[]) => {
    const configDir = tmpDir();
    writeJson(path.join(configDir, 'upstreams.json'), [
      { id: 'd', title: 'D', prefix: 'd', type: 'http', url: 'https://drivemcp.googleapis.com/mcp/v1self', auth: { type: 'google' }, ...entry },
      ...others,
    ]);
    return loadConfig({ configDir, examplesDir: EXAMPLES });
  };
  assert.doesNotThrow(() => load());
  for (const url of [
    'https://example.com/mcp/v1self',
    'https://drivemcp.googleapis.com.example.com/mcp/v1self',
    'https://storage.googleapis.com/mcp/v1self',
    'http://drivemcp.googleapis.com/mcp/v1self',
    'https://drivemcp.googleapis.com:8443/mcp/v1self',
    // Has share_file and request_access.
    'https://drivemcp.googleapis.com/mcp/v1',
  ])
    assert.throws(() => load({ url }), /d: /, url);
  assert.throws(() => load({ scopes: ['https://www.googleapis.com/auth/drive'] }), /scopes/);
  assert.throws(() => load({}, { id: 'google-drive', title: 'X', prefix: 'x', type: 'http', url: 'https://example.com/mcp', auth: { type: 'none' } }), /same id/);
  assert.throws(() => load({ auth: { type: 'google', account: 'google' } }, { id: 'gmail', title: 'Gmail', prefix: 'gmail', type: 'google', service: 'gmail' }), /sign-in of their own/);

  const { upstreams } = loadConfig({ configDir: tmpDir(), examplesDir: EXAMPLES });
  for (const id of IDS) assert.equal(upstreams.find((u) => u.id === id)?.enabled, false, id);
});

test('one sign-in connects all three, asking to read everything and change only its own files', async (t) => {
  const { google, drive, states } = await connectFiles(t, undefined);
  // Google lists its tools to anyone, so signed out has to be checked for.
  assert.deepEqual(states(), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
  const url = (await drive.beginSignIn('state'))!;
  assert.deepEqual(new Set(url.searchParams.get('scope')!.split(' ')), new Set(['openid', 'email', READ_ALL, OWN_FILES]));
  // Or Google adds whatever else this project was ever allowed.
  assert.notEqual(url.searchParams.get('include_granted_scopes'), 'true');
  assert.equal(url.searchParams.get('access_type'), 'offline');

  google.grantScope = OWN_FILES;
  await assert.rejects(drive.finishSignIn('code', undefined), /tick every box/);
  assert.deepEqual(states(), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
  assert.match(drive.status().message, /tick every box/);

  google.grantScope = READ_ALL + ' ' + OWN_FILES;
  await drive.beginSignIn('state');
  const before = google.connects;
  await drive.finishSignIn('code', undefined);
  await patiently(() => states().every((s) => s === 'ready'));
  assert.equal(google.connects, before + 3, 'each connects once');
});

test('the token goes in the header only, and a refused one is renewed once', async (t) => {
  const { google, drive, docs, sheets, states } = await connectFiles(t, savedSignIn());
  assert.equal(drive.accountEmail, 'me@example.test');
  assert.match(JSON.stringify(await drive.callTool('read_file_content', { fileId: 'f' })), /the words in it/);
  assert.equal(google.calls[0].authorization, 'Bearer token-1');
  assert.doesNotMatch(google.calls[0].body, /token-1/);

  google.valid = 'something else';
  assert.match(JSON.stringify(await docs.callTool('read_file_content', { fileId: 'f' })), /the words in it/);
  assert.equal(google.refreshes, 1);

  // Refusing one file isn't a sign-out, however Google words it.
  for (const refuse of ['forbidden', 'scope'] as const) {
    google.refuse = refuse;
    await assert.rejects(sheets.callTool('read_file_content', { fileId: 'f' }));
    assert.deepEqual(states(), ['ready', 'ready', 'ready'], refuse);
  }
  google.refuse = undefined;

  // Calls refused together replace the token once, however late each hears.
  google.valid = 'something else';
  const before = google.refreshes;
  await Promise.all([drive, docs, sheets].flatMap((c) => [1, 2, 3].map(() => c.callTool('read_file_content', { fileId: 'f' }))));
  assert.equal(google.refreshes, before + 1);

  // Nor is Google's token page being down.
  google.valid = 'something else';
  google.refreshAnswer = 503;
  await assert.rejects(drive.callTool('read_file_content', { fileId: 'f' }));
  assert.deepEqual(states(), ['ready', 'ready', 'ready']);

  google.refreshAnswer = 400;
  await assert.rejects(drive.callTool('read_file_content', { fileId: 'f' }));
  assert.deepEqual(states(), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
});

test('a sign-in Google refuses even with a new token is signed out for all three', async (t) => {
  const { google, drive, docs, states } = await connectFiles(t, savedSignIn());
  google.refuse = 'token';
  await assert.rejects(drive.callTool('read_file_content', { fileId: 'f' }));
  assert.deepEqual(states(), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
  assert.match(docs.status().message, /AI-powered agent/);
});

test('a sign-in that can change more of Drive is refused', async (t) => {
  const wider = [READ_ALL, OWN_FILES, 'https://www.googleapis.com/auth/drive'].join(' ');
  const saved = await connectFiles(t, savedSignIn({ scope: wider }));
  assert.deepEqual(saved.states(), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
  assert.match(saved.docs.status().message, /more access/);

  // Also when it only turns up as the token is renewed, before it's used.
  const { google, drive, states } = await connectFiles(t, savedSignIn());
  google.valid = 'something else';
  google.grantScope = wider;
  await assert.rejects(drive.callTool('read_file_content', { fileId: 'f' }));
  assert.equal(google.calls.length, 1);
  assert.deepEqual(states(), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
  // Signed out for good, so a setup thread can put in another client.
  assert.equal(drive.account?.isSignedIn(), false);
});

test('a sign-in that lands while a service is still connecting connects it', async (t) => {
  const { google, drive, states } = await connectFiles(t, savedSignIn({ expiresAt: 0 }));
  const held = Promise.withResolvers<void>();
  google.hold.refresh_token = held.promise;
  const before = google.refreshes;
  drive.account!.signOut();
  fs.writeFileSync(path.join(drive['deps'].layout.oauthDir, 'google-drive.json'), JSON.stringify(savedSignIn({ expiresAt: 0 })));
  const old = drive.connect();
  await patiently(() => google.refreshes > before);
  drive.account!.signOut();
  await drive.beginSignIn('state');
  const signedIn = drive.finishSignIn('code', undefined);
  await patiently(() => drive.account!.isSignedIn());
  held.resolve();
  await Promise.all([old, signedIn]);
  await patiently(() => states().every((s) => s === 'ready'));
});

test('disconnecting while Google answers a sign-in stands', async (t) => {
  const { google, drive, states } = await connectFiles(t, undefined);
  await drive.beginSignIn('state');
  const held = Promise.withResolvers<void>();
  google.hold.sign_in = held.promise;
  const finishing = assert.rejects(drive.finishSignIn('code', undefined), /replaced or cancelled/);
  await drive.disconnect();
  held.resolve();
  await finishing;
  assert.deepEqual(states(), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
  assert.equal(drive.account?.isSignedIn(), false);
});

test('agents never get a tool that shares or bins a file, whatever the policy says', async (t) => {
  const { google, drive } = await connectFiles(t, savedSignIn());
  assert.deepEqual(
    drive.tools.map((tool) => tool.name).sort(),
    ['gdrive__create_file', 'gdrive__read_file_content', 'gdrive__update_doc', 'gdrive__update_file'],
  );
  for (const tool of ['trash_file', 'share_file', 'publish_file', 'mystery']) await assert.rejects(drive.callTool(tool, { fileId: 'f' }), /can't use/, tool);

  // Moving a file into a shared folder shares it, so where a file lives and
  // who can reach it aren't offered, nor taken under another spelling.
  const create = drive.tools.find((tool) => tool.name === 'gdrive__create_file')!;
  assert.deepEqual(Object.keys(create.inputSchema.properties as object), ['title', 'textContent']);
  assert.deepEqual(create.inputSchema.required, ['title']);
  for (const [tool, args] of [
    ['create_file', { title: 'T', parentId: 'shared' }],
    ['create_file', { title: 'T', parent_id: 'shared' }],
    ['create_file', { title: 'T', inheritedPermissionsDisabled: false }],
    ['update_file', { fileId: 'f', parentId: 'shared' }],
    ['update_file', { fileId: 'f', writersCanShare: false }],
    ['update_file', { fileId: 'f', writers_can_share: true }],
  ] as const)
    await assert.rejects(drive.callTool(tool, args), /can't set/, JSON.stringify(args));
  // Who may edit those cells.
  for (const kind of ['addProtectedRange', 'updateProtectedRange', 'delete_protected_range', 'updateNamedRange'])
    await assert.rejects(drive.callTool('update_spreadsheet', { spreadsheetId: 's', requests: [{ updateCells: {} }, { [kind]: {} }] }), /protected ranges/, kind);
  assert.equal(google.calls.length, 0, 'nothing refused reaches Google');

  await drive.callTool('create_file', { title: 'T', textContent: 'Hello' });
  await drive.callTool('update_file', { fileId: 'f', title: 'New name' });
  await drive.callTool('update_doc', { documentId: 'd', requests: [] });
  assert.equal(google.calls.length, 3);
  // Google repeats 17 KB of these for each Drive tool.
  assert.ok(drive.tools.every((tool) => tool.outputSchema === undefined));
});

test('setting up any of the three saves one client and adds them all', async (t) => {
  const home = tmpDir();
  const store = new SecretStore(path.join(home, 'secrets'));
  const started: string[] = [];
  const hub = new SharedConnectors({
    home,
    port: 0,
    startSetup: (p) => {
      started.push(p.text);
      return { id: 'setup' };
    },
    askedDirs: () => store.dirs(),
    answerOwner: (name) => store.ownerOf(name),
    open: async () => assert.fail('a thread never opens the sign-in'),
  });
  t.after(() => hub.stop());
  const row = (id: string) => hub.status().services.find((s) => s.id === id);
  const save = (id: string, clientId: string) =>
    hub.saveClient({ id, clientIdFile: store.write(clientId, 'setup').file, secretFile: store.write('sample-secret', 'setup').file, byThread: 'setup' });

  for (const id of IDS) assert.equal(row(id)?.setup, 'agent', id);
  // An entry of the user's own that signs in some other way has no limits, so no guide that promises them.
  const own = path.join(home, 'secrets', 'shared-connectors', 'config', 'upstreams.json');
  writeJson(own, [{ id: 'gdrive', title: 'Mine', prefix: 'gdrive', type: 'http', url: 'https://drivemcp.googleapis.com/mcp/v1self', auth: { type: 'oauth', client: 'static' } }]);
  assert.equal(row('gdrive')?.setup, undefined);
  fs.rmSync(own);
  await assert.rejects(hub.configure({ action: 'enable', id: 'gsheets' }), /Set up with an agent/);
  // Set up from another row, the thread before it can't save keys any more.
  await hub.configure({ action: 'setup', id: 'gdrive' });
  await hub.configure({ action: 'setup', id: 'gdocs' });
  await assert.rejects(save('gdrive', '123-abc.apps.googleusercontent.com'), /Only the thread/);
  assert.match(started[0], /Set up Google Drive, Docs and Sheets/);
  assert.match(started[0], /127\.0\.0\.1:0\/oauth\/callback/);
  assert.doesNotMatch(started[0], /\{\{/);
  await assert.rejects(save('gdocs', 'GOCSPX-a-secret'), /Client ID doesn't look right.*Google Cloud/);
  await save('gdocs', '123-abc.apps.googleusercontent.com');

  const secrets = path.join(home, 'secrets', 'shared-connectors', 'secrets');
  assert.deepEqual(fs.readdirSync(path.join(secrets, 'clients')), ['google-drive.json']);
  for (const id of IDS) assert.deepEqual([row(id)?.enabled, row(id)?.setup], [true, undefined], id);

  // Once signed in, only the user swaps the client, and the old sign-in goes with it.
  const signIn = path.join(secrets, 'oauth', 'google-drive.json');
  writeJson(signIn, savedSignIn());
  await hub.configure({ action: 'setup', id: 'gsheets' });
  await assert.rejects(save('gsheets', '9-z.apps.googleusercontent.com'), /already signed in/);
  await hub.saveClient({ id: 'gsheets', clientId: '9-z.apps.googleusercontent.com', clientSecret: 'other' });
  assert.equal(fs.existsSync(signIn), false);
});
