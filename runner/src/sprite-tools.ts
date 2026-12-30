// What the agent of a thread in its own Sprite (cloud-sprites.ts) says to this
// runner, where it names files or asks for something to be run. Its paths are
// the Sprite's: a picture in a reply, a pin or a page to compare is brought
// here first, and nothing it says is ever opened on this machine as if it
// were a path here. Nor does it get to run anything here, or work in a folder
// here: the Sprite is what keeps a hostile repo away from the logins and keys
// on Cloud's own machine.
//
// So there's a list of the tools it has, and one that isn't on it is refused.
// Checked where a tool is answered, not in the CLI's hooks: those run in the
// Sprite, which has the last word on what it sends. What it says it called is
// in its transcript too, which is read again later by the phone's sync, Live
// pages and Highlights: spriteEvent makes that safe, and each of those looks
// only in the thread's own media folder whatever it says (Runner.filesOnlyIn).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SPRITE_NO_LOGINS } from './cloud-sprites.ts';
import { decodeURIComponentSafe } from './highlights.ts';
import { z } from 'zod';
import type { EventBody } from './protocol.ts';
import { markdownImageSources, PIN_TOOL } from './share-images.ts';
import { ToolImageQuota } from './tool-image-quota.ts';

const MAX_FILE = 10 * 1024 * 1024;
// In one reply or call.
const MAX_FILES = 20;

export type SpriteFiles = {
  home: string;
  read(file: string, max: number): Promise<Buffer | undefined>;
  // What it was given to sign in with, blotted out of what it says.
  clean(bytes: Buffer): Buffer;
};

/** Where a thread in a Sprite works, for its tools. */
export type SpritePlace = SpriteFiles & {
  // The checkout, and the folder in it the thread works in. The same path here, where they're empty.
  dir: string;
  cwd: string;
  mediaDir: string;
  // An answer to ask_secret, a file here, put there too.
  giveSecret(files: string[]): Promise<void>;
};

// The Sprite's path an address in Markdown means, or undefined for one that isn't a file.
function fileIn(src: string, home: string): string | undefined {
  let p = src.trim();
  if (p.startsWith('file:')) p = decodeURIComponentSafe(p.replace(/^file:(\/\/(localhost(?=\/))?)?/, ''));
  if (p.startsWith('~/')) p = home + p.slice(1);
  return p.startsWith('/') && !p.startsWith('//') && !p.includes('\0') ? path.posix.normalize(p) : undefined;
}

// Its bytes here, under a name made here. Undefined when it can't be had.
async function bring(file: string, sprite: SpriteFiles, mediaDir: string): Promise<string | undefined> {
  try {
    const read = await sprite.read(file, MAX_FILE);
    if (!read?.length) return undefined;
    const bytes = sprite.clean(read);
    const ext = /\.[a-z0-9]{1,5}$/i.exec(file)?.[0].toLowerCase() ?? '';
    const at = path.join(mediaDir, `sprite-${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24)}${ext}`);
    if (fs.existsSync(at)) return at;
    fs.mkdirSync(mediaDir, { recursive: true });
    new ToolImageQuota(mediaDir).reserve(bytes.length);
    fs.writeFileSync(at, bytes, { mode: 0o600 });
    return at;
  } catch {
    return undefined;
  }
}

/**
 * A reply with each picture, clip or page it shows by a path in the Sprite
 * shown by one here instead. One that can't be brought is left with no path at
 * all: the runner uploads what a reply shows, for the phone and shared pages,
 * so a path left as it was would be read from this machine.
 */
async function spritePictures(text: string, sprite: SpriteFiles, mediaDir: string): Promise<string> {
  const sources = [...new Set(markdownImageSources(text))].flatMap((src) => {
    const file = fileIn(src, sprite.home);
    return file || /^\s*(?:file:|[/~\\]|[a-z]:[\\/])/i.test(src) ? [{ src, file }] : [];
  });
  if (!sources.length) return text;
  const ours = new Set<string>();
  // Longest first, as one can be the start of another.
  for (const [i, { src, file }] of sources.sort((a, b) => b.src.length - a.src.length).entries()) {
    const at = file && i < MAX_FILES ? await bring(file, sprite, mediaDir) : undefined;
    const to = at ?? `sprite:${path.posix.basename(file ?? 'file').replace(/[^\w.-]/g, '_')}`;
    ours.add(to);
    text = text.split(src).join(to);
  }
  // Whatever putting those in place may have made of the rest.
  for (const src of markdownImageSources(text)) if (!ours.has(src) && !/^\s*(?:https?|data):/i.test(src)) text = text.split(src).join('sprite:file');
  return text;
}

const END_TURN = 'mcp__threadbear__end_turn';
const OURS = 'mcp__threadbear__';

// Every picture in a call's words, wherever they are in it, and the files its links lead to.
async function picturesIn(v: unknown, sprite: SpriteFiles, mediaDir: string, key = ''): Promise<unknown> {
  if (typeof v === 'string') {
    if (key === 'url') {
      const file = fileIn(v, sprite.home);
      return file || /^\s*(?:file:|[/~\\])/i.test(v) ? ((file && (await bring(file, sprite, mediaDir))) ?? 'sprite:file') : v;
    }
    return v.includes('![') ? spritePictures(v, sprite, mediaDir) : v;
  }
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) out.push(await picturesIn(x, sprite, mediaDir, key));
    return out;
  }
  if (!v || typeof v !== 'object') return v;
  const out: Args = {};
  for (const [k, x] of Object.entries(v)) out[k] = await picturesIn(x, sprite, mediaDir, k);
  return out;
}

/**
 * What a Sprite's Claude says happened, as it may go in the thread's
 * transcript. A pin has the file it was given here, and end_turn's words the
 * pictures; no other call of Threadbear's tools keeps a path. (Its own tools'
 * paths stay, as the transcript has to say what was edited: nothing here
 * opens them.)
 */
export async function spriteEvent(e: EventBody, sprite: SpriteFiles, mediaDir: string): Promise<EventBody> {
  if (e.type === 'assistant.text') return { ...e, text: await spritePictures(e.text, sprite, mediaDir) };
  if (e.type !== 'tool.call' || !e.name.startsWith(OURS)) return e;
  if (e.name === END_TURN) return { ...e, input: (await picturesIn(e.input, sprite, mediaDir)) as Args };
  const at = (v: unknown) => `sprite:${path.posix.basename(String(v)).replace(/[^\w.-]/g, '_') || 'file'}`;
  if (e.name === PIN_TOOL && e.input.path !== undefined) {
    const file = string(e.input.path) && fileIn(String(e.input.path), sprite.home);
    // (A relative one is from the thread's folder, which only the tool knows: it's as that said.)
    const brought = file ? await bring(file, sprite, mediaDir) : undefined;
    return { ...e, input: { ...e.input, path: brought ?? at(e.input.path) } };
  }
  const paths = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(paths);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, (k === 'path' || k === 'folder' || (k === 'icon' && /[/~\\]/.test(String(x)))) && typeof x === 'string' ? at(x) : paths(x)]));
  };
  return { ...e, input: paths(e.input) as Args };
}

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
type Args = Record<string, unknown>;
/** The thread itself: its id, and the schedule an id or the start of one means. */
export type SpriteSelf = { id: string; schedule(q: string): Promise<{ id: string; threadId?: string }> };

const HERE_ONLY = 'This thread works in its own Sprite, so';
const NO_THREADS = `${HERE_ONLY} it can't start other threads yet. Use your own subagents for help with this work, or give the user the words to start one with.`;
const string = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const no = (why: string): never => {
  throw new Error(why);
};

type May = (args: Args, place: SpritePlace, self: SpriteSelf) => Args | Promise<Args>;
// Words, ids and numbers only: nothing in it leads to a file, a folder or a machine.
const asItIs: May = (args) => args;

const file = async (v: unknown, place: SpritePlace): Promise<string> => {
  const named = fileIn(String(v), place.home) ?? path.posix.join(place.cwd, String(v));
  return (await bring(named, place, place.mediaDir)) ?? no(`There's no file at ${named} in this thread's Sprite, or it's over ${MAX_FILE / 1024 / 1024} MB.`);
};

const ownSchedule = async (args: Args, self: SpriteSelf): Promise<Args> => {
  const found = await self.schedule(String(args.scheduleId ?? ''));
  return found.threadId === self.id ? { ...args, scheduleId: found.id } : no(`${HERE_ONLY} it can only change this thread's own schedules.`);
};
const noCheck = (args: Args): void => {
  if (string(args.check)) no(`${HERE_ONLY} it can't add a check, which would run on Cloud's own machine. Leave check out: have the message ask for the look instead.`);
};
const noFolders = (args: Args, ...names: string[]): void => {
  if (names.some((k) => args[k] !== undefined && !(Array.isArray(args[k]) && !(args[k] as unknown[]).length))) no(`${HERE_ONLY} its folders mean nothing to a project elsewhere. Leave them out.`);
};

/** What it may call, and what each call may say. One that isn't here is refused (sprite-tools.test.ts has every tool on this list or the next). */
export const SPRITE_MAY: Record<string, May> = {
  // Its words can stand as a reply, which may show pictures.
  end_turn: async (args, place) => (await picturesIn(args, place, place.mediaDir)) as Args,
  pin: async (args, place) => {
    if (string(args.url) && !/^https?:\/\//i.test(String(args.url).trim())) no('A url here starts with http:// or https://. For a file, give path.');
    return args.path === undefined ? args : { ...args, path: await file(args.path, place) };
  },
  unpin: asItIs,
  show_panel: asItIs,
  show_options: async (args, place) => {
    let left = MAX_FILES;
    const shown = async (o: Args): Promise<Args> => {
      if (o.path === undefined) return o;
      if (!left--) no(`That's more than ${MAX_FILES} files. Show fewer.`);
      return { ...o, path: await file(o.path, place) };
    };
    const options: Args[] = [];
    for (const o of (args.options ?? []) as Args[]) {
      const shots: Args[] = [];
      for (const s of (o.shots ?? []) as Args[]) shots.push(await shown(s));
      options.push({ ...(await shown(o)), ...(o.shots ? { shots } : {}) });
    }
    return { ...args, options };
  },
  add_button: (args) => (args.start ? no(NO_THREADS) : args.panel ? no(`${HERE_ONLY} it has no panels to open.`) : args),
  ask_secret: asItIs,
  schedule_message: (args, _place, self) => {
    if (args.new_thread || string(args.runner)) no(NO_THREADS);
    noCheck(args);
    const { threadId, id, ...rest } = args;
    const to = string(threadId) ?? string(id);
    return to === undefined || self.id.startsWith(to) ? { ...rest, threadId: self.id } : no(`${HERE_ONLY} it can only schedule messages to this thread. Use send_message for another one.`);
  },
  list_schedules: asItIs,
  update_schedule: async (args, _place, self) => {
    noCheck(args);
    if (string(args.folder)) no(`${HERE_ONLY} its schedules have no folder to set.`);
    return ownSchedule(args, self);
  },
  delete_schedule: (args, _place, self) => ownSchedule(args, self),
  list_projects: asItIs,
  read_project: asItIs,
  create_project: (args) => (noFolders(args, 'folders'), args),
  update_project: async (args, place) => {
    noFolders(args, 'addFolders', 'removeFolders');
    const icon = string(args.icon);
    return icon && !/^[\w.-]+$/.test(icon) ? { ...args, icon: await file(icon, place) } : args;
  },
  join_project: asItIs,
  leave_project: asItIs,
  propose_rule: asItIs,
  list_tasks: asItIs,
  update_tasks: asItIs,
  search_threads: (args) => (string(args.folder) ? no(`${HERE_ONLY} it can't search by folder. Search by project, or leave folder out.`) : args),
  list_threads: asItIs,
  read_thread: asItIs,
  list_accounts: asItIs,
  send_message: asItIs,
  update_thread: (args) => (args.pool !== undefined ? no(SPRITE_NO_LOGINS) : args),
  interrupt_thread: asItIs,
  delete_thread: asItIs,
};

/**
 * The ones that can reach past the thread, whose handlers ask the user
 * themselves (threadbear-mcp.ts, confirm): the CLI that would have asked is in
 * the Sprite. So its own card for one is left out, or there'd be two. (The
 * thread's own projects are changed unasked there: ownProject.)
 */
export const SPRITE_ASKS = new Set(['send_message', 'update_thread', 'interrupt_thread', 'delete_thread', 'create_project', 'update_project', 'join_project', 'leave_project', 'update_tasks'].map((n) => OURS + n));

/** What it may not, and what it's told. */
export const SPRITE_MAY_NOT: Record<string, string> = {
  // It would reach every later thread.
  remember: `${HERE_ONLY} it can't save to the memory vault. Put what's worth remembering in your reply, for the user to keep.`,
  create_thread: NO_THREADS,
  move_thread: `${HERE_ONLY} it can't move threads: its folders aren't on any other machine. Push the work, and the user can start a thread for it anywhere.`,
  ask_council: `${HERE_ONLY} it can't have a council, whose seats work in a copy of the folder on Cloud's own machine.`,
  wait_for_app_restart: `${HERE_ONLY} it can't wait for the Mac app. Ask the user to say when it has restarted.`,
};

/** What a tool answered, once what it names there is there. */
async function toSprite(tool: string, result: Result, place: SpritePlace): Promise<Result> {
  if (tool !== 'ask_secret' || result.isError) return result;
  const files = [...new Set((result.content[0]?.text ?? '').matchAll(/'(\/[^'\n]+)'/g).map((m) => m[1]!))];
  if (!files.length) return result;
  try {
    await place.giveSecret(files);
  } catch {
    return { content: [{ type: 'text', text: "The user answered, but their secret couldn't be put in this thread's Sprite. Ask again in a moment." }], isError: true };
  }
  return result;
}

type Tool = { name: string; inputSchema: unknown; handler: (args: never, extra: unknown) => Promise<unknown> };

// A call as the tool will read it, so a name it hasn't got can't say anything
// here either. end_turn takes older names for things, and reads them itself.
function parsed(t: Tool, args: Args): Args {
  if (t.name === 'end_turn') return args;
  const shape = (t.inputSchema && typeof t.inputSchema === 'object' && '_zod' in t.inputSchema ? (t.inputSchema as unknown as z.ZodObject).shape : t.inputSchema) as z.ZodRawShape;
  const fits = z.object(shape).safeParse(args);
  return fits.success ? (fits.data as Args) : no(`Those arguments don't fit ${t.name}: ${z.prettifyError(fits.error)}`);
}

/** Threadbear's tools for a session in a Sprite, held to the above. With no place to be found, none of them. */
export function spriteTools<T extends Tool>(tools: T[], place: () => SpritePlace | undefined, self: SpriteSelf): T[] {
  return tools.map((t) => {
    const run = t.handler as unknown as (args: Args, extra: unknown) => Promise<Result>;
    const handler = async (args: Args, extra: unknown): Promise<Result> => {
      try {
        const at = place() ?? no(`${HERE_ONLY} Threadbear's tools need that Sprite, and it can't be found.`);
        const may = Object.hasOwn(SPRITE_MAY, t.name) ? SPRITE_MAY[t.name]! : no(SPRITE_MAY_NOT[t.name] ?? `${HERE_ONLY} it can't use ${t.name}.`);
        return await toSprite(t.name, await run(await may(parsed(t, args), at, self), extra), at);
      } catch (e) {
        return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
      }
    };
    return { ...t, handler } as unknown as T;
  });
}
