import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { engineProblem } from '../../src/plugin-engine.ts';
import { pluginCommand, previewPage } from '../../src/plugin-cli.ts';
import { tmpDir } from '../helpers/tmp.ts';

// tb plugin new, check and preview (docs/writing-plugins.md).
async function run(args: string[], flags: Record<string, unknown> = {}): Promise<{ code: number; out: string; err: string }> {
  const { log, error } = console;
  const out: string[] = [];
  const err: string[] = [];
  console.log = (...a: unknown[]) => void out.push(a.join(' '));
  console.error = (...a: unknown[]) => void err.push(a.join(' '));
  try {
    return { code: await pluginCommand(args, flags), out: out.join('\n'), err: err.join('\n') };
  } finally {
    Object.assign(console, { log, error });
  }
}
const ui = (dir: string) => path.join(dir, 'app.mikecann.threadbear', 'ui.json');

test('the example it starts from passes its own check and draws a page', { skip: process.platform === 'win32' || engineProblem() }, async () => {
  const root = tmpDir();
  const dir = path.join(root, 'Build times');
  assert.equal((await run(['new', dir])).code, 0);
  const again = await run(['new', dir]);
  assert.equal(again.code, 1);
  assert.match(again.err, /already has files/);

  const check = JSON.parse((await run(['check', dir], { json: true })).out) as { name: string; access: string; adds: unknown[]; problems: string[] };
  assert.deepEqual([check.name, check.access, check.adds.length, check.problems], ['build-times', 'limited', 2, []]);

  const repo = path.join(root, 'repo');
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'pipe' });
  fs.mkdirSync(repo);
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'first <b>one</b>');
  const out = path.join(root, 'page.html');
  // Through tb itself, which reads the options before any of this does.
  const tb = path.join(import.meta.dirname, '../../src/cli.ts');
  const shown = execFileSync(process.execPath, [tb, 'plugin', 'preview', dir, '--in', repo, '--panel', 'recent', '--out', out], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, THREADBEAR_HOME: path.join(root, 'home') } });
  assert.match(shown, /first <b>one<\/b>/);
  const page = fs.readFileSync(out, 'utf8');
  assert.match(page, /first &#60;b&#62;one/);
  assert.doesNotMatch(page, /<b>one/);
});

test('a section starts from a working example too, and is read in an empty folder', { skip: process.platform === 'win32' || engineProblem() }, async () => {
  const root = fs.realpathSync(tmpDir());
  const dir = path.join(root, 'reviews');
  assert.equal((await run(['new', dir], { section: true })).code, 0);
  const checked = await run(['check', dir]);
  assert.equal(checked.code, 0, checked.out);
  assert.match(checked.out, /section "Review requests" \(reviews\)/);
  assert.match(checked.out, /every 5 minutes while Threadbear is open, in no project, gh search prs --review-requested=@me/);
  assert.match(checked.out, /in your thread list, not in a project: .*no Start to press/);
  assert.doesNotMatch(checked.out, /waits until you press Start/);
  // The same script, told by something that isn't GitHub.
  const written = JSON.parse(fs.readFileSync(ui(dir), 'utf8')) as { contributions: { run: Record<string, string[]>; needs?: string[] }[] };
  const pr = (n: number, title: string, url: string) => ({ number: n, title, url, repository: { nameWithOwner: 'acme/app' }, author: { login: 'ian' }, createdAt: '2020-01-01T00:00:00Z' });
  written.contributions[0]!.run = { waiting: ['printf', '%s', JSON.stringify([pr(72, 'Keep the <draft>', 'https://github.com/acme/app/pull/72'), pr(9, 'Elsewhere', 'https://evil.example/9')])] };
  delete written.contributions[0]!.needs;
  fs.writeFileSync(ui(dir), JSON.stringify(written));
  assert.match((await run(['check', dir])).out, /list "threadSection" in its needs/);
  const out = path.join(root, 'page.html');
  const shown = await run(['preview', dir], { out });
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /Keep the <draft>: acme\/app #72 \u00b7 ian \(\d+d\) -> github\.com/);
  assert.match(shown.out, /Elsewhere.* -> nowhere/);
  assert.match(fs.readFileSync(out, 'utf8'), /Review requests \u00b7 2.*Keep the &#60;draft/s);
  // A repo's own can't have one: none is started there, and one moved there is told.
  const repo = path.join(root, 'repo');
  execFileSync('git', ['init', '-q', repo]);
  const its = path.join(repo, '.threadbear', 'plugins', 'reviews');
  const refused = await run(['new', its], { section: true });
  assert.deepEqual([refused.code, fs.existsSync(its)], [1, false]);
  assert.match(refused.err, /~\/\.threadbear\/plugins\/reviews instead/);
  assert.equal(fs.existsSync(path.join(repo, '.threadbear')), false, 'nor any of the folders on the way');
  // However it's spelled, on a disk that doesn't mind, or whatever link leads there.
  const other = path.join(root, 'linked');
  execFileSync('git', ['init', '-q', other]);
  fs.mkdirSync(path.join(other, 'tools'));
  fs.symlinkSync('./tools', path.join(other, '.threadbear'));
  fs.symlinkSync(path.join(other, '.threadbear'), path.join(root, 'link'));
  const reached = [path.join(other, '.threadbear', 'plugins', 'a'), path.join(other, 'tools', 'plugins', 'a'), path.join(root, 'link', 'a'), ...(fs.existsSync(path.join(repo, '.GIT')) ? [its.replace('.threadbear', '.Threadbear')] : [])];
  for (const at of reached) assert.deepEqual([(await run(['new', at], { section: true })).code, fs.existsSync(at)], [1, false], at);
  assert.deepEqual([fs.readdirSync(path.join(other, 'tools')), fs.readdirSync(repo)], [[], ['.git']]);
  // An empty folder that was there stays.
  fs.mkdirSync(its, { recursive: true });
  assert.deepEqual([(await run(['new', its], { section: true })).code, fs.existsSync(its)], [1, true]);
  fs.cpSync(dir, its, { recursive: true });
  const moved = await run(['check', its]);
  assert.deepEqual([moved.code, /Review requests: A repo's own plugin is on only in that repo/.test(moved.out)], [1, true]);
});

test("new and check say when a plugin is where the Plugins page won't list it", { skip: process.platform === 'win32' }, async () => {
  const root = fs.realpathSync(tmpDir());
  const dir = path.join(root, 'notes', '.threadbear', 'plugins', 'p');
  const said = /notes isn't in a git repo.*~\/\.threadbear\/plugins\/p .*"where" with a file only .*notes has/;
  assert.match((await run(['new', dir])).out, said);
  assert.match((await run(['check', dir])).out, said);
  execFileSync('git', ['init', '-q', path.join(root, 'notes')], { stdio: 'pipe' });
  assert.doesNotMatch((await run(['check', dir])).out, /git repo/);
  // Anywhere else is for Add a folder, which works wherever it is.
  assert.match((await run(['new', path.join(root, 'q')])).out, /add the folder/);
});

test("check says what's wrong and runs none of it; preview stays in the plugin's reach", { skip: process.platform === 'win32' || engineProblem() }, async () => {
  const root = tmpDir();
  const dir = path.join(root, 'p');
  await run(['new', dir]);
  const file = JSON.parse(fs.readFileSync(ui(dir), 'utf8')) as Record<string, unknown>;
  fs.writeFileSync(ui(dir), JSON.stringify({ ...file, reach: { run: { mark: ['touch', path.join(root, 'ran')] } } }));
  assert.equal((await run(['check', dir])).code, 0);
  assert.ok(!fs.existsSync(path.join(root, 'ran')));
  const refused = await run(['preview', dir], { in: root });
  assert.equal(refused.code, 1);
  assert.match(refused.err, /isn't in its reach/);

  fs.writeFileSync(ui(dir), JSON.stringify({ ...file, reach: { files: ['~'] } }));
  const bad = await run(['check', dir]);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /files/);
});

test("a button's script is previewed too, and check says what an older Threadbear has to be told", { skip: process.platform === 'win32' || engineProblem() }, async () => {
  const root = tmpDir();
  const dir = path.join(root, 'p');
  await run(['new', dir]);
  const read = { script: 'app.mikecann.threadbear/read.js' };
  fs.writeFileSync(path.join(path.dirname(ui(dir)), 'page.json'), '{}');
  fs.writeFileSync(path.join(path.dirname(ui(dir)), 'read.js'), 'export async function read({ panel }) { return { show: panel === "release", badge: 2 }; }');
  const put = (contributions: unknown[]) => fs.writeFileSync(ui(dir), JSON.stringify({ contributions }));
  put([{ id: 'release', kind: 'button', title: 'Release it', prompt: 'x', read }, { id: 'web', kind: 'panel', title: 'Web', url: 'http://localhost:1/', read }]);
  const told = await run(['check', dir]);
  assert.equal(told.code, 1);
  assert.match(told.out, /Release it: list "button\.read"/);
  assert.match(told.out, /Web: list "panel\.url\.read"/);
  put([{ id: 'release', kind: 'button', title: 'Release it', prompt: 'x', read, needs: ['button.read'] }, { id: 'build', kind: 'button', title: 'Build it', prompt: 'x', read, needs: ['button.read'] }]);
  assert.equal((await run(['check', dir])).code, 0);
  assert.match((await run(['preview', dir], { in: root })).out, /^Release it \(2\): shows, read in/);
  assert.match((await run(['preview', dir], { in: root, panel: 'build' })).out, /^Build it \(2\): hidden just now/);
});

test('a panel in no thread is checked, and previewed as it will be read', { skip: process.platform === 'win32' || engineProblem() }, async () => {
  const root = fs.realpathSync(tmpDir());
  const dir = path.join(root, 'p');
  await run(['new', dir]);
  fs.writeFileSync(path.join(path.dirname(ui(dir)), 'page.json'), '{}');
  fs.writeFileSync(path.join(path.dirname(ui(dir)), 'read.js'), 'export async function read({ run, thread }) { return { items: [{ title: `${(await run("where")).trim()} ${JSON.stringify(thread)}` }] }; }');
  const put = (more: object, reach: object = {}) => fs.writeFileSync(ui(dir), JSON.stringify({ reach: { thread: ['title'], ...reach }, contributions: [{ id: 'tube', kind: 'panel', scope: 'app', title: 'YouTube', read: { script: 'app.mikecann.threadbear/read.js' }, ...more }] }));
  put({ run: { where: ['pwd'] } });
  const told = await run(['check', dir]);
  assert.deepEqual([told.code, /YouTube: list "panel\.app" in its needs.*would make it a thread's/.test(told.out)], [1, true]);
  put({ run: { where: ['pwd'] }, needs: ['panel.app'] });
  const checked = await run(['check', dir]);
  assert.equal(checked.code, 0, checked.out);
  assert.match(checked.out, /on the right whichever thread is open\. It is in no project/);
  assert.doesNotMatch(checked.out, /waits until you press Start/);
  assert.match((await run(['preview', dir], { in: root })).out, /\/plugin-empty \{\}/);
  put({ where: { files: ['tube.mjs'] }, needs: ['panel.app'] }, { run: { where: ['pwd'] } });
  assert.match((await run(['check', dir])).out, /for the project with tube\.mjs in it.*waits until you press Start/s);
  const shown = await run(['preview', dir], { in: root });
  assert.ok(shown.out.includes(`${root} {}`), shown.out + shown.err);
});

test('a preview page has nothing in it that runs', () => {
  const page = previewPage('<script>x</script>', { items: [{ title: '<img src=x onerror=1>', section: '"\'&' }] as never });
  assert.doesNotMatch(page, /<script|<img/);
  assert.match(page, /default-src 'none'/);
});
