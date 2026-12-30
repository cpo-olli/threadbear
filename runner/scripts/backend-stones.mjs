// Stepping stones for a backend deploy (deploy-backend.mjs, convex/stepping.ts,
// convex/migrations.ts).
//
// A schema change that makes a field required can only be deployed once every
// stored row has it: Convex checks every row against the new schema and
// refuses the deploy otherwise. Threadbear's backends upgrade themselves to
// whatever commit their main Mac's runner updates to, often skipping many
// commits, and forks carry schema changes of their own, so the deploy can't
// count on an earlier release having been deployed, nor deploy one of Mike's
// older commits in its place (a fork's rows wouldn't fit it).
//
// So a release that needs a backfill lists it in convex/migrations.json:
//
//   { "backfills": [{ "name": "commandState" }] }
//
// and the field is `requiredUnlessStepping` in its schema. Before deploying
// it, the deploy script asks the deployment which listed backfills have
// finished (`migrations:done`). For any that haven't, it deploys the same
// tree once with convex/stepping.ts naming them (the fields optional, their
// machines off), runs `migrations:run` until each says done, then deploys
// the tree as it is.
//
// Node built-ins only, like deploy-backend.mjs.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { Fail, networkDropped } from './deploy-steps.mjs';
import { gitResult, verifyRepositoryObjects } from './deploy-git.mjs';

export const MIGRATIONS_FILE = 'convex/migrations.json';
export const STEPPING_FILE = 'convex/stepping.ts';
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const STEPPING_LINE = /^export const STEPPING: readonly string\[\] = \[\];$/m;

/** The backfills a commit needs before it can be deployed, by name. */
export function backfillsAt(repo, commit) {
  verifyRepositoryObjects(repo, [commit]);
  const r = gitResult(repo, ['show', `${commit}:${MIGRATIONS_FILE}`]);
  if (!r.ok) return [];
  let parsed;
  try {
    parsed = JSON.parse(r.stdout);
  } catch (e) {
    throw new Error(`${MIGRATIONS_FILE} at ${commit.slice(0, 7)} isn't JSON: ${e.message}`);
  }
  const list = Array.isArray(parsed?.backfills) ? parsed.backfills : [];
  return list.map((b) => {
    if (!NAME.test(String(b?.name ?? ''))) throw new Error(`${MIGRATIONS_FILE} at ${commit.slice(0, 7)} has a backfill with no good name`);
    return b.name;
  });
}

export class BackfillStatusError extends Fail {}

// Start the installed CLI directly. Timing out npx can leave its child
// waiting on Convex with the output pipes open and the whole deploy stuck.
export function isBackfillDone(name, target, { cwd, env }, timeoutMs = 60_000) {
  // Its script, not .bin/convex: on Windows that's a shell script, not a link to this.
  const cli = path.join(cwd, 'node_modules', 'convex', 'bin', 'main.js');
  const r = spawnSync(process.execPath, [cli, 'run', 'migrations:done', JSON.stringify({ name }), ...target], {
    cwd, env, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024,
  });
  if (r.error?.code === 'ETIMEDOUT') throw new BackfillStatusError(`Checking ${name} with migrations:done timed out after ${timeoutMs / 1000}s.`);
  if (r.status === 0) {
    const done = lastJson(r.stdout);
    if (typeof done === 'boolean') return done;
  }
  // Deployments older than migrations.ts have never run this backfill.
  if (r.status === 1 && /Could not find (?:public )?function[^\n]*migrations:done|^No functions found\.$/m.test(r.stderr)) return false;
  // Keep credentials and response bodies out of the updater's log.
  let reason = r.error?.code ?? r.signal ?? (r.status === 0 ? 'invalid reply' : `exit ${r.status}`);
  if (/invalid authorization header|unauthorized|invalid deploy key/i.test(r.stderr)) reason = 'authorization failed, check the Convex deploy key';
  else if (networkDropped(r.stderr)) reason = 'network connection failed';
  throw new BackfillStatusError(`Could not check ${name} with migrations:done (${reason}).`);
}

/** convex/stepping.ts's text naming these backfills, from the file as the release has it. */
export function withStepping(text, names) {
  if (!STEPPING_LINE.test(text)) throw new Error(`${STEPPING_FILE} doesn't have its empty STEPPING list, so the backfills ${names.join(', ')} can't be run before this deploy`);
  return text.replace(STEPPING_LINE, `export const STEPPING: readonly string[] = ${JSON.stringify(names)};`);
}

/**
 * What machines:rearmFailed answered through `convex run`: the next page's
 * cursor, or null after the last page (the CLI prints nothing for a null).
 * Anything else throws rather than pass for done, or the deploy would stop
 * delivering failed timers again with pages still to go (19 Nov 2026).
 */
export function rearmCursor(stdout) {
  const out = String(stdout).trim();
  const next = out ? lastJson(out) : null;
  if (next === null || typeof next === 'string') return next;
  throw new Error(`it answered something other than a cursor: ${out.slice(-200)}`);
}

export const REARM_TRIES = 6;
export const REARM_GROW = 20;
/**
 * Runs machines:rearmFailed page by page to the last. `run(args)` is its
 * `convex run`. A page that fails is tried again after `wait()`, a fifth the
 * size each time, and pages stay at the size that got through,
 * trying up to 100 again every REARM_GROW pages: a run gets about a second, and
 * a self-hosted backend still busy from the deploy went past it with 500, which
 * failed the whole update after its functions were out (David Clark, 27 Dec
 * 2026). A page run twice is harmless: a timer already rearmed is skipped.
 */
export function rearmAll(run, { wait, describe }) {
  let cursor = null;
  let numItems = 500;
  for (let page = 0, misses = 0, good = 0; ; ) {
    const r = run({ cursor, numItems });
    if (r.status !== 0) {
      if (++misses >= REARM_TRIES) throw new Error(`Couldn't deliver again the timers that failed while a machine was off, in ${misses} tries: ${describe(r)}`);
      good = 0;
      numItems = Math.max(1, Math.floor(numItems / 5));
      wait();
      continue;
    }
    misses = 0;
    if (++good % REARM_GROW === 0) numItems = Math.max(numItems, 100);
    let next;
    try {
      next = rearmCursor(r.stdout);
    } catch (e) {
      throw new Error(`Delivering again the timers that failed: ${e.message}`);
    }
    if (next === null) return;
    if (++page > 20_000) throw new Error('Delivering again the timers that failed was still going after 20,000 pages.');
    cursor = next;
  }
}

/** The answer `npx convex run` printed: its last line of JSON, or the whole of it. */
export function lastJson(text) {
  const lines = String(text).trim().split('\n').reverse();
  for (const line of lines) {
    try {
      return JSON.parse(line);
    } catch {
      // not this one
    }
  }
  try {
    return JSON.parse(String(text));
  } catch {
    return undefined;
  }
}
