// tb plugin new, check and preview: for writing a plugin that adds buttons,
// panels or sections in the thread list (docs/writing-plugins.md). No runner
// needed, and nothing here adds or allows one: that's the user's click on the
// Plugins page.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { repoTop } from './module-scan.ts';
import { loadAgentPlugin, readPluginFile, PLUGIN_SCHEMA_V1, type LoadedPlugin } from './agent-plugins.ts';
import { PluginEngine, PluginReadError } from './plugin-engine.ts';
import { NotSignedIn, siteAnswer, type SiteKeys } from './plugin-fetch.ts';
import { gitAnswer, runWords } from './plugin-host.ts';
import { readAnswer } from './plugin-panels.ts';
import { repoOfPlugin } from './plugin-projects.ts';
import { emptyFolder, readSectionRows, sectionHost, type SectionRow } from './plugin-sections.ts';
import { isSecret } from './plugin-sign-ins.ts';
import { commandsOf, inNoProject, namesOwnFile, PLUGIN_API, PLUGIN_FEATURES, PLUGIN_NAMESPACE, waitsForStart, whereAdded, type PluginUi } from './plugin-ui.ts';
import type { PanelItem } from './protocol.ts';

type Flags = Record<string, unknown>;

export async function pluginCommand(args: string[], flags: Flags): Promise<number> {
  const [what, folder] = args;
  if (!folder || !what || !['new', 'check', 'preview'].includes(what)) {
    console.error('tb plugin new <folder>, tb plugin check <folder> or tb plugin preview <folder>');
    return 1;
  }
  const dir = path.resolve(folder);
  if (what === 'new') return newPlugin(dir, Boolean(flags.section));
  if (what === 'check') return checkPlugin(dir, Boolean(flags.json));
  return previewPlugin(dir, flags);
}

function newPlugin(dir: string, section: boolean): number {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
    console.error(`${dir} already has files in it. Pick a new folder.`);
    return 1;
  }
  // Made first, as only the disk can say which folder this is: by another
  // spelling, or through a link.
  const first = fs.mkdirSync(dir, { recursive: true });
  const repo = section && repoOfPlugin(dir, os.homedir());
  if (repo) {
    // And taken away again, each only if it's still empty.
    try {
      for (let at = dir; first && at.length >= first.length; at = path.dirname(at)) fs.rmdirSync(at);
    } catch {
      // Something's been put in it since.
    }
    console.error(`A section in the thread list isn't any repo's, so a plugin in ${repo}'s own .threadbear folder can't add one. Make it in ~/.threadbear/plugins/${path.basename(dir)} instead.`);
    return 1;
  }
  const name = path.basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'my-plugin';
  const words = name.replace(/[.-]+/g, ' ');
  const title = words[0]!.toUpperCase() + words.slice(1);
  const ours = path.join(dir, PLUGIN_NAMESPACE);
  fs.mkdirSync(ours, { recursive: true });
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  fs.writeFileSync(path.join(dir, 'plugin.json'), json({ $schema: PLUGIN_SCHEMA_V1, name, version: '0.1.0', description: 'What it shows, in one line.', extensions: { [PLUGIN_NAMESPACE]: { api: PLUGIN_API, title: title.slice(0, 60), ui: `${PLUGIN_NAMESPACE}/ui.json`, page: `${PLUGIN_NAMESPACE}/page.json` } } }));
  if (section) return newSection(dir, name, ours, json);
  fs.writeFileSync(
    path.join(ours, 'ui.json'),
    json({
      reach: { git: true },
      contributions: [
        { id: 'recent', kind: 'panel', title: 'Recent work', icon: 'clock', read: { script: `${PLUGIN_NAMESPACE}/recent.js`, cacheMs: 30_000 } },
        { id: 'explain', kind: 'button', title: 'Explain the last commit', prompt: 'Explain what the last commit changed, and why.' },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(ours, 'recent.js'),
    `// Gives the panel its rows. No imports, files or network: only what's handed
// in, and only what "reach" in ui.json asks for.
export async function read({ git }) {
  const commits = await git("log");
  return {
    summary: commits.length ? commits[0].subject : "No commits yet",
    items: commits.slice(0, 20).map((c) => ({ title: c.subject, detail: c.sha.slice(0, 8), trailing: c.at.slice(0, 10) })),
  };
}
`,
  );
  // What its page says before anyone turns it on.
  fs.writeFileSync(
    path.join(ours, 'page.json'),
    json({
      icon: 'clock',
      color: 'blue',
      about: 'Say what it is for in two or three sentences: what you see, and when you would want it.',
      use: [
        { text: 'Open **Recent work** on the right of a thread' },
        { text: 'Click **Explain the last commit** above the message box' },
      ],
      how: ['Say what it reads or runs, when, and where it shows up.'],
      sample: { recent: { summary: 'Fix the login button', items: [{ title: 'Fix the login button', detail: '3f9a1c22', trailing: '2026-12-21' }, { title: 'Add dark mode', detail: '88d0be41', trailing: '2026-12-20' }] } },
    }),
  );
  return made(dir, name);
}

function made(dir: string, name: string): number {
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n\nWhat it's for, how to set it up, and what it reads.\n`);
  console.log(`Made ${dir}. Try it: tb plugin preview ${JSON.stringify(dir)}\n${neverSuggested(dir) ?? "Then list it in the .threadbear/plugins.json beside it, or add the folder on Threadbear's Plugins page."}`);
  return 0;
}

// `--section`: the pull requests waiting on you, as docs/writing-plugins.md has it.
function newSection(dir: string, name: string, ours: string, json: (v: unknown) => string): number {
  fs.writeFileSync(
    path.join(ours, 'ui.json'),
    json({
      reach: { links: ['github.com'] },
      contributions: [
        {
          id: 'reviews', kind: 'section', title: 'Review requests', icon: 'arrow.triangle.pull', needs: ['threadSection'],
          run: { waiting: ['gh', 'search', 'prs', '--review-requested=@me', '--state=open', '--limit=50', '--json', 'number,title,url,repository,author,createdAt'] },
          read: { script: `${PLUGIN_NAMESPACE}/reviews.js`, cacheMs: 300_000 },
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(ours, 'reviews.js'),
    `// Gives the section its rows. No imports, files or network: only what's handed
// in, and only the commands beside it in ui.json.
export async function read({ run }) {
  const prs = JSON.parse(await run("waiting"));
  return {
    items: prs.map((p) => {
      const days = Math.floor((Date.now() - Date.parse(p.createdAt)) / 86400000);
      return {
        title: p.title,
        detail: \`\${p.repository.nameWithOwner} #\${p.number} \\u00b7 \${p.author.login}\`,
        trailing: days ? \`\${days}d\` : "today",
        icon: "arrow.triangle.pull",
        tone: days > 2 ? "attention" : undefined,
        url: p.url,
      };
    }),
  };
}
`,
  );
  fs.writeFileSync(
    path.join(ours, 'page.json'),
    json({
      icon: 'arrow.triangle.pull',
      color: 'purple',
      about: 'Say what it is for in two or three sentences: what you see, and when you would want it.',
      use: [{ text: 'Look under **Review requests** in your thread list' }, { text: 'Click one to open it on GitHub' }],
      how: ['Say what it runs, how often, and what it needs (here `gh`, signed in to GitHub).'],
      sample: { reviews: { items: [{ title: 'Keep the draft when you switch threads', detail: 'acme/app #72 \u00b7 ian', trailing: '3d', icon: 'arrow.triangle.pull', tone: 'attention' }] } },
    }),
  );
  return made(dir, name);
}

/**
 * For a plugin in the `.threadbear/plugins` of a folder that's in no git repo:
 * Threadbear never reads the list there, so the user was told to turn on one
 * that wasn't on their Plugins page (28 Dec 2026).
 */
function neverSuggested(dir: string): string | undefined {
  const plugins = path.dirname(dir);
  const project = path.dirname(path.dirname(plugins));
  if (path.basename(plugins) !== 'plugins' || path.basename(path.dirname(plugins)) !== '.threadbear') return undefined;
  if (project === os.homedir() || fs.existsSync(path.join(repoTop(project), '.git'))) return undefined;
  return `${project} isn't in a git repo, so Threadbear won't list this on the Plugins page from there. Move it to ~/.threadbear/plugins/${path.basename(dir)} and list it in ~/.threadbear/plugins.json. From there it's on in every project, so give each thing it adds a "where" with a file only ${project} has.`;
}

function problemsOf(p: LoadedPlugin, dir: string): string[] {
  const out = [...p.errors, ...p.warnings];
  if (p.valid && !p.ui) out.push(`plugin.json has no "${PLUGIN_NAMESPACE}" section, so it adds nothing you can see.`);
  if (p.ui?.problem) out.push(p.ui.problem);
  for (const c of p.ui?.contributions ?? []) if (c.off) out.push(`${c.title}: ${c.off}`);
  // One from before these would show the button all the time, or not the panel, and say nothing of why.
  for (const c of p.ui?.contributions ?? []) {
    const needs = c.off || !c.read ? undefined : c.kind === 'section' ? 'threadSection' : c.kind === 'button' ? 'button.read' : c.url !== undefined ? 'panel.url.read' : undefined;
    if (c.app && !c.off && !c.needs?.includes('panel.app')) out.push(`${c.title}: list "panel.app" in its needs, for a Threadbear from before that, which would make it a thread's.`);
    if (c.server && !c.needs?.includes('panel.server')) out.push(`${c.title}: list "panel.server" in its needs, for a Threadbear from before that.`);
    if (c.countAt !== undefined && !c.needs?.includes('panel.server.badge')) out.push(`${c.title}: list "panel.server.badge" in its needs, for a Threadbear from before that.`);
    if (c.shared && !c.needs?.includes('panel.server.shared')) out.push(`${c.title}: list "panel.server.shared" in its needs, for a Threadbear from before that.`);
    if (needs && !c.needs?.includes(needs)) out.push(`${c.title}: list "${needs}" in its needs, for a Threadbear from before that.`);
  }
  for (const words of p.ui ? commandsOf(p.ui) : []) {
    const own = namesOwnFile(words, whereAdded(dir), [dir]);
    if (own) out.push(`A command runs ${own}, one of the plugin's own files, which isn't supported yet.`);
  }
  return out;
}

// What would make its page say more. None of it stops the plugin working.
function pageAdvice(p: LoadedPlugin): string[] {
  if (!p.ui || p.ui.problem) return [];
  const out: string[] = [];
  if (!p.page?.about) out.push('Say what it is for: "about" in its page file.');
  if (!p.page?.use) out.push('Say how it is used: "use" in its page file.');
  if (!p.page?.pictures) out.push('Show it: "pictures" in its page file, one to four screenshots with what each shows.');
  const rows = p.ui.contributions.find((c) => ((c.kind === 'panel' && c.read && c.url === undefined) || c.kind === 'section') && !c.off);
  if (rows && !p.page?.sample) out.push(`Give its ${rows.kind} made-up rows to be drawn with: "sample" in its page file.`);
  return out;
}

// As the runner would, wherever it is.
const loadHere = (dir: string) => loadAgentPlugin(dir, path.join(os.tmpdir(), 'plugin-data'), { repoOwn: repoOfPlugin(dir, os.homedir()) !== undefined });

function checkPlugin(dir: string, json: boolean): number {
  const p = loadHere(dir);
  const problems = [...problemsOf(p, dir), ...(p.pageProblems ?? [])];
  const advice = pageAdvice(p);
  if (json) {
    console.log(JSON.stringify({ name: p.name, title: p.title, version: p.version, access: p.uiOnly ? 'limited' : 'full', adds: p.ui?.contributions.map(({ id, kind, title, off }) => ({ id, kind, title, off })) ?? [], reach: p.ui?.reach ?? [], page: p.page, problems, advice }, null, 2));
  } else {
    if (p.name) console.log(`${p.title ? `${p.title} (${p.name})` : p.name}${p.version ? ` ${p.version}` : ''}`);
    if (p.ui && !p.ui.problem) {
      console.log(`\nAdds:\n${p.ui.contributions.filter((c) => !c.off).map((c) => `  ${c.kind} "${c.title}" (${c.id})`).join('\n') || '  nothing'}`);
      console.log(`\nCan reach:\n${p.ui.reach.map((r) => `  ${r.text}${r.code === undefined ? '' : ` ${r.code}`}`).join('\n') || '  nothing'}`);
      if (p.ui.contributions.some((c) => c.kind === 'section' && !c.off)) console.log('\nA section is in your thread list, not in a project: it is read by itself while the plugin is on, with no Start to press.');
      for (const c of p.ui.contributions) if (c.app && !c.off) console.log(`\n“${c.title}” is on the right whichever thread is open. ${inNoProject(c) ? 'It is in no project, so there is no Start to press.' : `It is for the project with ${c.files!.join(' or ')} in it.`}`);
      if (waitsForStart(p.ui, process.platform)) console.log('\nIt runs commands by itself, so in each project it waits until you press Start there, once.');
      if (waitsForStart(p.ui, process.platform) && p.ui.contributions.some((c) => c.app && !c.off && !inNoProject(c) && c.read)) console.log('Opening its panel that is on the right whichever thread is open counts as that Start where an agent with Full access has finished a turn, and none there asks first.');
      if (!p.uiOnly) console.log('\nIt has skills or MCP servers too, so it needs Full access: every change to it waits for a click.');
    }
    const unlisted = neverSuggested(dir);
    if (unlisted) console.log(`\nWhere it is:\n  ${unlisted}`);
    console.log(problems.length ? `\nTo fix:\n${problems.map((x) => `  ${x}`).join('\n')}` : '\nNothing to fix.');
    if (advice.length) console.log(`\nFor a better page:\n${advice.map((x) => `  ${x}`).join('\n')}`);
  }
  return problems.length ? 1 : 0;
}

// Runs the panel's script in the real engine, held to the plugin's own reach,
// with this command's own access (nobody has approved the plugin).
async function previewPlugin(dir: string, flags: Flags): Promise<number> {
  const p = loadHere(dir);
  const problems = problemsOf(p, dir);
  const reads = (p.ui?.contributions ?? []).filter((c) => c.read && !c.off);
  const panel = typeof flags.panel === 'string' ? reads.find((c) => c.id === flags.panel) : (reads.find((c) => c.kind !== 'button') ?? reads[0]);
  if (!panel?.read || !p.ui || !p.rootReal) {
    console.error(problems.join('\n') || (typeof flags.panel === 'string' ? `It has nothing with a script called ${flags.panel}.` : 'It has nothing with a script.'));
    return 1;
  }
  const section = panel.kind === 'section';
  // As it'll be: one in no project has an empty folder for its commands to run in.
  const alone = inNoProject(panel) ? fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-preview-')) : undefined;
  const cwd = alone ? emptyFolder(alone) : path.resolve(typeof flags.in === 'string' ? flags.in : '.');
  const ui = p.ui;
  const script = readPluginFile(p.rootReal, panel.read.script);
  if ('error' in script) {
    console.error(script.error);
    return 1;
  }
  const engine = new PluginEngine();
  const keys = keysFromEnv(ui);
  const ownHost = alone ? sectionHost(panel, [dir], () => cwd) : undefined;
  const started = Date.now();
  try {
    const { value, logs } = await engine.read({
      owner: dir,
      script: script.bytes.toString('utf8'),
      ctx: { panel: panel.id, features: PLUGIN_FEATURES, thread: section || panel.app ? {} : { ...(ui.thread.includes('title') ? { title: 'A thread' } : {}), ...(ui.thread.includes('projects') ? { projects: ['A project'] } : {}) } },
      host: async (kind, arg, signal) => {
        if (kind === 'fetch') return siteAnswer(ui, arg, { keys, signal });
        if (ownHost) return ownHost(kind, arg, signal);
        if (kind === 'git') {
          if (!ui.git) throw new Error('"git" isn\'t in its reach');
          return gitAnswer(arg, { cwd, signal });
        }
        const words = Object.hasOwn(ui.run, arg) ? ui.run[arg] : undefined;
        if (!words) throw new Error(`"${arg}" isn't a command in its reach`);
        const own = namesOwnFile(words, cwd, [dir]);
        if (own) throw new Error(`it runs ${own}, one of the plugin's own files`);
        return runWords(words, { cwd, signal });
      },
    });
    for (const l of logs) console.error(`log: ${l}`);
    const answer: Previewed = section ? { items: readSectionRows(value, ui.links), show: true } : await readAnswer(value, ui.links, alone ? undefined : cwd);
    if (flags.json) {
      console.log(JSON.stringify(answer, null, 2));
      return 0;
    }
    // A button has nothing to draw but its count.
    if (panel.kind === 'button') {
      console.log(`${panel.title}${answer.badge ? ` (${answer.badge})` : ''}: ${answer.show ? 'shows' : 'hidden just now'}, read in ${Date.now() - started} ms`);
      return 0;
    }
    const out = typeof flags.out === 'string' ? path.resolve(flags.out) : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-preview-')), `${panel.id}.html`);
    fs.writeFileSync(out, previewPage(panel.title, answer, section));
    console.log(`${panel.title}${answer.badge ? ` (${answer.badge})` : ''}${answer.show ? '' : ' (hidden just now)'}, read in ${Date.now() - started} ms`);
    if (answer.summary) console.log(answer.summary);
    for (const i of answer.items) console.log(`  ${i.section ? `[${i.section}] ` : ''}${i.title}${i.detail ? `: ${i.detail}` : ''}${i.trailing ? ` (${i.trailing})` : ''}${section ? ` -> ${goesTo(i)}` : ''}`);
    console.log(`Page: ${out}`);
    return 0;
  } catch (e) {
    if (e instanceof PluginReadError) for (const l of e.logs) console.error(`log: ${l}`);
    console.error(`Its script failed: ${(e as Error).message}`);
    return 1;
  } finally {
    engine.stop();
    if (alone) fs.rmSync(alone, { recursive: true, force: true });
  }
}

// Nobody has signed in to anything for a plugin that isn't on, so whoever's
// writing it gives the key: a command can have it from a file, and never say it.
function keysFromEnv(ui: PluginUi): SiteKeys {
  // Out of it, as the commands it runs are handed the rest.
  const given = new Map<string, string>();
  for (const k of Object.keys(process.env)) {
    if (!k.startsWith('THREADBEAR_SIGN_IN_')) continue;
    given.set(k, process.env[k]!.trim());
    delete process.env[k];
  }
  return async (name, refused) => {
    if (refused) throw new NotSignedIn(`${ui.signIns[name]!.title} didn't take that key`);
    const from = `THREADBEAR_SIGN_IN_${name.toUpperCase().replaceAll('-', '_')}`;
    const secret = given.get(from);
    if (secret && !isSecret(secret)) throw new Error(`what's in ${from} isn't one line of plain characters`);
    if (!secret) throw new NotSignedIn(`not signed in to ${ui.signIns[name]!.title}: put a key in ${from} to try it with one`);
    const { header = 'Authorization', prefix = 'Bearer ' } = ui.signIns[name]!.key ?? {};
    return { header, value: `${prefix}${secret}`, secrets: [secret], said: () => {} };
  };
}

type Previewed = { items: (PanelItem & { thread?: string })[]; badge?: number; summary?: string; show: boolean };

// One that goes nowhere had a host that isn't in its reach, or both a page and a thread.
const goesTo = (i: SectionRow) => (i.url ? new URL(i.url).host : i.thread ? `the thread ${i.thread}` : 'nowhere');

/** The rows on a page of their own, near enough to the panel, or the section in the thread list, to judge the words by. */
export function previewPage(title: string, a: { items: PanelItem[]; badge?: number; summary?: string }, list = false): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const tone: Record<string, string> = { attention: '#6cb0ff', failed: '#ff7b72', warning: '#e8b45a', working: '#b8a1ff', done: '#7bc77b' };
  let section: string | undefined;
  const rows = a.items.map((i) => {
    const head = i.section && i.section !== section ? `<h2>${esc(i.section)}</h2>` : '';
    section = i.section;
    return `${head}<div class="row"><i style="background:${tone[i.tone ?? ''] ?? '#555'}"></i><div><b>${esc(i.title)}</b>${i.detail ? `<p>${esc(i.detail)}</p>` : ''}</div>${i.trailing ? `<span>${esc(i.trailing)}</span>` : ''}</div>`;
  });
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(title)}</title>
<style>body{background:#1c1c1c;color:#ddd;font:13px -apple-system,"Segoe UI",sans-serif;margin:0;padding:16px;max-width:${list ? 300 : 440}px}h1{font-size:15px;margin:0 0 4px}h2{font-size:12px;color:#999;margin:14px 0 6px}.sum{color:#999;margin:0 0 12px;white-space:pre-line}.row{display:flex;gap:9px;align-items:flex-start;background:#262626;border-radius:8px;padding:9px 11px;margin-bottom:6px}.row div{flex:1;min-width:0;overflow-wrap:anywhere}.row i{width:7px;height:7px;border-radius:50%;margin-top:5px}.row p{color:#999;font-size:12px;margin:3px 0 0}.row span{color:#888;font-size:12px}${list ? '.row{background:none;padding:5px 4px;margin:0}.row b,.row p{display:block;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}h1{font-size:13px}' : ''}</style>
<h1>${esc(title)}${list ? ` · ${a.items.length}` : a.badge ? ` · ${a.badge}` : ''}</h1>${a.summary ? `<p class="sum">${esc(a.summary)}</p>` : ''}${rows.join('') || '<p class="sum">Nothing to show just now.</p>'}
`;
}
