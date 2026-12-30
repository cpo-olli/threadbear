import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from '../helpers/tmp.ts';
import { makePng } from '../helpers/png.ts';
import { checkPanel } from '../helpers/protocol-check.ts';
import { badgeCount, CONVEX_DASHBOARD, CONVEX_LOCAL_DASHBOARD, convexDashboardUrl, convexSelfHostedDashboard, loadPatchSet, panelItem, parseEnvValue, projectPanels, renderPanel, runCommand, summaryText } from '../../src/patches.ts';
import { PatchTrust } from '../../src/patch-trust.ts';
import { trustNow } from '../helpers/trust.ts';

function project(home: string, rel: string, files: Record<string, string | null> = {}): string {
  const dir = path.join(home, rel);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const p = path.join(dir, name);
    if (text === null) fs.mkdirSync(p, { recursive: true });
    else fs.writeFileSync(p, text);
  }
  return dir;
}

test('a folder with convex/ gets the dashboard panel for its deployment', () => {
  const home = tmpDir();
  const dir = project(home, 'dev/app', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=dev:happy-otter-123 # team: alex\nCONVEX_URL=https://happy-otter-123.convex.cloud\n' });
  const panels = projectPanels(dir, home);
  assert.equal(panels.length, 1);
  assert.deepEqual(checkPanel(panels[0] as never), []);
  assert.deepEqual(panels[0], {
    id: 'convex.dashboard', title: 'Convex', kind: 'url', icon: 'cylinder.split.1x2', patch: 'convex',
    url: 'https://dashboard.convex.dev/d/happy-otter-123', note: 'happy-otter-123 (dev)',
    convex: { deployment: 'happy-otter-123', deploymentUrl: 'https://happy-otter-123.convex.cloud' },
  });
});

test('the Convex panel names the project convex dev noted after the deployment', () => {
  const home = tmpDir();
  const dir = project(home, 'dev/walkies', { convex: null, 'package.json': '{}', '.env.local': '# Deployment used by `npx convex dev`\nCONVEX_DEPLOYMENT=dev:happy-otter-123 # team: alex, project: walkies\nCONVEX_URL=https://happy-otter-123.convex.cloud\n' });
  assert.deepEqual(projectPanels(dir, home)[0].convex, {
    deployment: 'happy-otter-123', deploymentUrl: 'https://happy-otter-123.convex.cloud', team: 'alex', project: 'walkies',
  });
});

test('the Convex panel offers the embedded dashboard only for a cloud deployment with its URL', () => {
  const home = tmpDir();
  const vite = project(home, 'dev/vite', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=dev:calm-cat-1\nVITE_CONVEX_URL=https://calm-cat-1.eu-west-1.convex.cloud\nCONVEX_SITE_URL=https://calm-cat-1.convex.site\n' });
  assert.deepEqual(projectPanels(vite, home)[0].convex, { deployment: 'calm-cat-1', deploymentUrl: 'https://calm-cat-1.eu-west-1.convex.cloud' });
  const noUrl = project(home, 'dev/nourl', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=dev:calm-cat-2\n' });
  assert.equal(projectPanels(noUrl, home)[0].convex, undefined);
  // A local deployment (convex dev's own, on this Mac) gets it too, at its
  // loopback address and no other: Convex's own dashboard would ask the
  // panel for a sign-in it can't finish.
  const local = project(home, 'dev/local', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=local:local-alex-walkies # team: alex, project: walkies\nCONVEX_URL=http://127.0.0.1:3210\n' });
  assert.deepEqual(projectPanels(local, home)[0].convex, { deployment: 'local-alex-walkies', deploymentUrl: 'http://127.0.0.1:3210', team: 'alex', project: 'walkies' });
  const notLocal = ['https://127.0.0.1:3210', 'http://127.0.0.1', 'http://u:p@127.0.0.1:3210', 'http://192.168.1.5:3210', 'http://127.0.0.1.evil.example:3210', 'http://localhost.evil.example:3210', 'https://local-alex-walkies.convex.cloud']
    .map((url, i) => project(home, `dev/notlocal${i}`, { convex: null, 'package.json': '{}', '.env.local': `CONVEX_DEPLOYMENT=local:local-alex-walkies\nCONVEX_URL=${url}\n` }));
  for (const p of notLocal) assert.equal(projectPanels(p, home)[0].convex, undefined, fs.readFileSync(path.join(p, '.env.local'), 'utf8'));
  // A team or project with a hyphen in its name gets an underscore there.
  const underscore = project(home, 'dev/underscore', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=local:local-alex-my_app-1\nCONVEX_URL=http://127.0.0.1:3212\n' });
  assert.deepEqual(projectPanels(underscore, home)[0].convex, { deployment: 'local-alex-my_app-1', deploymentUrl: 'http://127.0.0.1:3212' });
  // Only under the CLI's own kind of name for one: not a cloud deployment's.
  const cloudNamed = project(home, 'dev/cloudnamed', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=local:happy-otter-123\nCONVEX_URL=http://127.0.0.1:3210\n' });
  assert.equal(projectPanels(cloudNamed, home)[0].convex, undefined);
  // A cloud deployment's key never goes to a loopback address.
  const cloudAtLocal = project(home, 'dev/cloudlocal', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=dev:calm-cat-5\nCONVEX_URL=http://127.0.0.1:3210\n' });
  assert.equal(projectPanels(cloudAtLocal, home)[0].convex, undefined);
  const anon = project(home, 'dev/anon', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=anonymous:anonymous-app\nCONVEX_URL=https://x.convex.cloud\n' });
  assert.equal(projectPanels(anon, home)[0].convex, undefined);
  // The name goes on a command line, so anything odd isn't offered.
  const odd = project(home, 'dev/odd', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=dev:x;rm -rf ~\nCONVEX_URL=https://x.convex.cloud\n' });
  assert.equal(projectPanels(odd, home)[0].convex, undefined);
  // The URL is handed a deploy key, and a cloned repo writes the env file:
  // only the deployment's own convex.cloud address gets the dashboard.
  const evil = ['https://evil.example', 'https://calm-cat-3.convex.cloud.evil.example', 'https://other-dog-4.convex.cloud',
    'https://calm-cat-3.convex.cloud:8443', 'https://u:p@calm-cat-3.convex.cloud', 'https://xcalm-cat-3.convex.cloud']
    .map((url, i) => project(home, `dev/evil${i}`, { convex: null, 'package.json': '{}', '.env.local': `CONVEX_DEPLOYMENT=dev:calm-cat-3\nCONVEX_URL=${url}\n` }));
  for (const p of evil) assert.equal(projectPanels(p, home)[0].convex, undefined, fs.readFileSync(path.join(p, '.env.local'), 'utf8'));
  for (const p of [vite, noUrl, local, anon, odd, ...evil]) assert.deepEqual(checkPanel(projectPanels(p, home)[0] as never), []);
});

test('a thread in a package of the project still gets the project panels; nothing above home', () => {
  const home = tmpDir();
  project(home, 'dev/app', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=prod:big-cat-9\n' });
  const sub = project(home, 'dev/app/packages/web');
  assert.equal(projectPanels(sub, home)[0]?.url, 'https://dashboard.convex.dev/d/big-cat-9');
  // A convex/ folder in the fake home's parent isn't found from inside home.
  fs.mkdirSync(path.join(path.dirname(home), 'convex'), { recursive: true });
  try {
    assert.deepEqual(projectPanels(project(home, 'dev/plain'), home), []);
  } finally {
    fs.rmSync(path.join(path.dirname(home), 'convex'), { recursive: true, force: true });
  }
});

test('dashboard URLs: no deployment, anonymous local, quoted .env values, .env.local first', () => {
  assert.deepEqual(convexDashboardUrl(undefined), { url: CONVEX_DASHBOARD, note: 'No deployment in .env.local yet' });
  assert.deepEqual(convexDashboardUrl('anonymous:anonymous-app'), { url: CONVEX_LOCAL_DASHBOARD, note: 'anonymous-app, local; the dashboard is up while convex dev runs' });
  assert.equal(convexDashboardUrl('local:my-local-1').url, 'https://dashboard.convex.dev/d/my-local-1');
  assert.equal(convexDashboardUrl('odd name').url, 'https://dashboard.convex.dev/d/odd%20name');
  assert.equal(parseEnvValue('export CONVEX_DEPLOYMENT="dev:quoted-1"\n', 'CONVEX_DEPLOYMENT'), 'dev:quoted-1');
  assert.equal(parseEnvValue("CONVEX_DEPLOYMENT='dev:single-1'", 'CONVEX_DEPLOYMENT'), 'dev:single-1');
  assert.equal(parseEnvValue('# CONVEX_DEPLOYMENT=dev:commented\nOTHER=1\n', 'CONVEX_DEPLOYMENT'), undefined);
  const home = tmpDir();
  const dir = project(home, 'p', { convex: null, 'package.json': '{}', '.env': 'CONVEX_DEPLOYMENT=prod:from-env\n', '.env.local': 'CONVEX_DEPLOYMENT=dev:from-local\n' });
  assert.equal(projectPanels(dir, home)[0]?.note, 'from-local (dev)');
});

test("a self-hosted backend's panel opens its own dashboard, not dashboard.convex.dev", () => {
  assert.deepEqual(convexSelfHostedDashboard('https://box.example.ts.net:3210'), { url: 'https://box.example.ts.net:6791', note: 'self-hosted, box.example.ts.net' });
  assert.equal(convexSelfHostedDashboard('http://127.0.0.1:13210')?.url, 'http://127.0.0.1:16791');
  assert.equal(convexSelfHostedDashboard('https://convex.example.com'), undefined);
  assert.equal(convexSelfHostedDashboard('not a url'), undefined);
  assert.equal(convexSelfHostedDashboard(undefined), undefined);
  const home = tmpDir();
  const dir = project(home, 'p', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_SELF_HOSTED_URL=https://box.example.ts.net:3210\n' });
  const [panel] = projectPanels(dir, home);
  assert.equal(panel?.url, 'https://box.example.ts.net:6791');
  assert.equal(panel?.note, 'self-hosted, box.example.ts.net');
  assert.equal(panel?.convex, undefined);
  // A local deployment left in .env from before the move doesn't take the panel back.
  const moved = project(home, 'moved', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210\n', '.env': 'CONVEX_DEPLOYMENT=local:local-alex-walkies\nCONVEX_URL=http://127.0.0.1:3210\n' });
  assert.equal(projectPanels(moved, home)[0].url, 'http://127.0.0.1:6791');
  assert.equal(projectPanels(moved, home)[0].convex, undefined);
  const movedElsewhere = project(home, 'moved2', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_SELF_HOSTED_URL=https://convex.example.com\n', '.env': 'CONVEX_DEPLOYMENT=local:local-alex-walkies\nCONVEX_URL=http://127.0.0.1:3210\n' });
  assert.equal(projectPanels(movedElsewhere, home)[0].convex, undefined);
});

test('an Xcode project gets the Simulator panel; both built-ins can apply', () => {
  const home = tmpDir();
  const ios = project(home, 'dev/Walkies', { 'Walkies.xcodeproj': null });
  const panels = projectPanels(ios, home);
  assert.deepEqual(panels, [{ id: 'xcode.simulator', title: 'Simulator', kind: 'image', icon: 'iphone', patch: 'xcode', note: 'Walkies' }]);
  assert.deepEqual(checkPanel(panels[0] as never), []);
  const both = project(home, 'dev/Both', { 'App.xcworkspace': null, convex: null, 'package.json': '{}' });
  assert.deepEqual(projectPanels(both, home).map((p) => p.id), ['convex.dashboard', 'xcode.simulator']);
  assert.deepEqual(projectPanels(project(home, 'dev/nothing'), home), []);
});

test('rendering the Simulator panel: a screenshot becomes an image ref, no device a note', async () => {
  const dir = path.join(tmpDir(), 'panels');
  const panel = { id: 'xcode.simulator', title: 'Simulator', kind: 'image' as const, patch: 'xcode' };
  const ok = await renderPanel(panel, dir, async (file) => fs.writeFileSync(file, makePng(40, 30)));
  assert.equal(ok.note, undefined);
  assert.equal(ok.image?.path, path.join(dir, 'xcode.simulator.png'));
  assert.equal(ok.image?.mediaType, 'image/png');
  assert.equal(ok.image?.width, 40);
  assert.equal(ok.image?.height, 30);
  // Rendered again: the same file, overwritten, no leftovers.
  await renderPanel(panel, dir, async (file) => fs.writeFileSync(file, makePng(10, 10)));
  assert.deepEqual(fs.readdirSync(dir), ['xcode.simulator.png']);
  const none = await renderPanel(panel, dir, async () => { throw new Error('No devices are booted.'); });
  assert.equal(none.image, undefined);
  assert.equal(none.note, 'No simulator is booted. Build and run, or open Simulator.');
  const other = await renderPanel(panel, dir, async () => { throw new Error('xcrun: error: unable to find utility "simctl"\nmore'); });
  assert.equal(other.note, 'Couldn\'t take a screenshot: xcrun: error: unable to find utility "simctl"');
  const url = await renderPanel({ id: 'convex.dashboard', title: 'Convex', kind: 'url', url: 'https://x', patch: 'convex' }, dir);
  assert.equal(url.note, 'This panel has nothing to render.');
});

test('runCommand: output, exit codes, the time limit and the size cap', async () => {
  const cwd = tmpDir();
  const sh = ['/bin/sh', '-c'];
  const env = { PATH: '/usr/bin:/bin', TB_TEST: 'yes' };
  const ok = await runCommand('echo "in $PWD $TB_TEST"; echo err >&2', { cwd, env, shell: sh });
  assert.equal(ok.ok, true);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.truncated, false);
  assert.match(ok.text, new RegExp(`in ${fs.realpathSync(cwd)} yes`));
  assert.match(ok.text, /err/);
  const failed = await runCommand('echo nope; exit 3', { cwd, env, shell: sh });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 3);
  assert.equal(failed.text.trim(), 'nope');
  // Long enough for a busy Mac's shell to say start before it's stopped.
  const slow = await runCommand('echo start; sleep 60; echo never', { cwd, env, shell: sh, timeoutMs: 2500 });
  assert.equal(slow.ok, false);
  assert.equal(slow.text, 'start\nStopped after 2.5 s.');
  assert.ok(slow.durationMs < 30_000);
  const big = await runCommand('yes abcdefghij | head -c 200000', { cwd, env, shell: sh });
  assert.equal(big.ok, true);
  assert.equal(big.truncated, true);
  assert.equal(big.text.length, 64 * 1024);
  const missing = await runCommand('true', { cwd, env, shell: ['/no/such/shell', '-c'] });
  assert.equal(missing.ok, false);
  assert.match(missing.text, /ENOENT/);
});

test('a folder that is only called convex is not a Convex project', async () => {
  const home = tmpDir();
  // Like ~/dev/work: a folder of repos, no package.json beside it.
  project(home, 'dev/work/some-repo');
  const thread = project(home, 'code/misc');
  assert.deepEqual(projectPanels(thread, home), []);
  assert.deepEqual((await loadPatchSet(thread, home)).patches, []);
  // convex.json alone is enough.
  const cfg = project(home, 'code/app', { convex: null, 'convex.json': '{}' });
  assert.equal(projectPanels(cfg, home)[0]?.id, 'convex.dashboard');
});

test("a project's folders add their built-in panels: tagged with the project, clashes renamed; their worktree setups stay theirs", async () => {
  const home = tmpDir();
  // The thread runs in misc; its project spans two repos.
  const misc = project(home, 'dev/misc', { '.threadbear': null });
  const app = project(home, 'dev/app', { convex: null, '.threadbear': null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=dev:app-1\n' });
  const web = project(home, 'dev/web', { convex: null, 'package.json': '{}', '.env.local': 'CONVEX_DEPLOYMENT=dev:web-2\n' });
  const setup = path.join(misc, '.threadbear/worktree.json');
  for (const dir of [misc, app]) fs.writeFileSync(path.join(dir, '.threadbear/worktree.json'), '{"check":"true"}');
  const folders = [
    { folder: app, projectId: 'p_1' },
    { folder: web, projectId: 'p_1' },
    { folder: misc, projectId: 'p_2' }, // the thread's own folder: already loaded as its own
  ];
  const set = await loadPatchSet(misc, home, folders);
  assert.deepEqual(set.patches, [
    { id: 'convex', source: 'builtin', folder: app, projectId: 'p_1' },
    { id: 'web:convex', source: 'builtin', folder: web, projectId: 'p_1' },
    { id: 'worktree-setup', source: 'project', file: setup },
  ]);
  // Same title, so each says its folder.
  assert.deepEqual(set.panels.map((p) => [p.id, p.title, p.url, p.projectId]), [
    ['convex.dashboard', 'Convex · app', 'https://dashboard.convex.dev/d/app-1', 'p_1'],
    ['web:convex.dashboard', 'Convex · web', 'https://dashboard.convex.dev/d/web-2', 'p_1'],
  ]);
  for (const p of set.panels) assert.deepEqual(checkPanel(p as never), [], p.id);
  // The quick set, drawn before the disk is read, agrees.
  assert.deepEqual(projectPanels(misc, home, folders), set.panels);
});

test("panels that share a title name their folders, the thread's own included", async () => {
  const home = tmpDir();
  const convex = { convex: null, 'package.json': '{}' };
  const own = project(home, 'dev/own', convex);
  // Two folders called site: the parent's name tells them apart.
  const folders = ['dev/other', 'dev/a/site', 'dev/b/site'].map((rel) => ({ folder: project(home, rel, convex), projectId: 'p_1' }));
  assert.deepEqual((await loadPatchSet(own, home, folders)).panels.map((p) => p.title), ['Convex · own', 'Convex · other', 'Convex · a/site', 'Convex · b/site']);
  // On its own a panel keeps its plain title.
  assert.deepEqual((await loadPatchSet(own, home)).panels.map((p) => p.title), ['Convex']);
});

test("a thread inside a project's folder keeps its own panels as they were", async () => {
  const home = tmpDir();
  const app = project(home, 'dev/app', { convex: null, 'package.json': '{}' });
  const sub = project(home, 'dev/app/packages/web');
  const plain = await loadPatchSet(sub, home);
  const withProject = await loadPatchSet(sub, home, [{ folder: app, projectId: 'p_1' }]);
  assert.deepEqual(withProject, plain);
});

// They were a repo's own code, which Threadbear ran once the repo was
// trusted, until 29 Dec 2026. A repo trusted for its worktree setup, and one
// trusted whatever it holds, still have them on people's disks.
test('a patch file is never imported or run, or on the list, however far its repo is trusted', async () => {
  const home = fs.realpathSync(tmpDir());
  const ran = path.join(home, 'ran');
  const app = project(home, 'dev/app', { 'package.json': '{"type":"module"}', '.threadbear': null, '.threadbear/patches': null });
  const evil = `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(ran)}, "x"); export default { icon: "bolt", actions: [{ title: "Go", run: "true" }], worktree: { setup: "touch ${ran}" } };`;
  for (const name of ['go.ts', 'go.js', 'go.mjs']) fs.writeFileSync(path.join(app, '.threadbear/patches', name), evil);
  fs.mkdirSync(path.join(home, '.threadbear/patches'), { recursive: true });
  fs.writeFileSync(path.join(home, '.threadbear/patches/mine.ts'), evil);
  const setup = path.join(app, '.threadbear/worktree.json');
  fs.writeFileSync(setup, '{"check":"true"}');
  const trusted = new PatchTrust();
  trustNow(trusted, setup);
  for (const gate of [trusted, new PatchTrust({ always: [home] })]) {
    const set = await loadPatchSet(app, home, [{ folder: app, projectId: 'p_1' }], undefined, gate);
    assert.deepEqual(set, { panels: [], actions: [], patches: [{ id: 'worktree-setup', source: 'project', file: setup }] });
  }
  assert.equal(fs.existsSync(ran), false);
});

test("a row, a badge and a summary are held to what a card can show", () => {
  assert.deepEqual(panelItem(' from-sh '), { title: 'from-sh' });
  assert.deepEqual(panelItem({ title: 'main', detail: 'd', tone: 'done', extra: 1 }), { title: 'main', detail: 'd', tone: 'done' });
  assert.deepEqual(panelItem({ title: 'odd', tone: 'loud', section: '  ', trailing: 3 }), { title: 'odd' });
  assert.deepEqual(panelItem({ title: 'x'.repeat(400), section: ` ${'s'.repeat(200)}`, trailing: 't'.repeat(50) }), { title: 'x'.repeat(300), section: 's'.repeat(80), trailing: 't'.repeat(24) });
  for (const none of ['', { title: '', detail: 'no title' }, 7, null, {}]) assert.equal(panelItem(none), undefined);
  assert.deepEqual([3.7, '4', [1, 2], 99_999, 0, -1, '', 'x', {}, true].map(badgeCount), [3, 4, 2, 9999, undefined, undefined, undefined, undefined, undefined, undefined]);
  assert.equal(summaryText(['one', ' ', 2, 'l'.repeat(200), 'three', 'four', 'five']), `one\n${'l'.repeat(120)}\nthree\nfour`);
  assert.equal(summaryText('a\n\nb'), 'a\nb');
  assert.equal(summaryText({}), undefined);
});
