// How long a test waits for something that should happen.
//
// Agents' builds and tests run at background priority (taskpolicy -b, Mike's
// rule for the M5), which keeps them on the efficiency cores with every other
// thread's check. There a test's node child can take 20 s just to start, so
// limits of 3 to 20 s failed tests that were fine, a different handful each
// run, and `tb land` refused for no real reason (2 Nov).
//
// Every wait here ends the moment its condition holds, so a long limit costs
// nothing when a test passes, only time on one that's really broken. Waits
// that expect nothing to happen, like f.next(800), keep their short limits.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type { TestContext } from 'node:test';

export const PATIENCE_MS = 60_000;

// For a test of a real file watch. On Linux a user's inotify instances run
// out (128 by default) and fs.watch throws, which the code takes as "no
// watch" and relies on its timed look. The test can't tell anything then, so
// it skips and says why, rather than failing a deploy (9 Nov). On a Mac the
// watch starts, and its 'error' event says EMFILE a moment later once the
// user's FSEvents streams have run out (other projects' dev servers), which
// a try/catch alone missed, failing tb land's check (Niko, 20 Nov).
export async function noFileWatches(t: TestContext): Promise<boolean> {
  let code: string | undefined;
  try {
    const w = fs.watch(os.tmpdir());
    code = await new Promise<string | undefined>((resolve, reject) => {
      const quiet = setTimeout(() => resolve(undefined), 500);
      w.on('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(quiet);
        if (e.code === 'EMFILE' || e.code === 'ENOSPC') resolve(e.code);
        else reject(e);
      });
    }).finally(() => w.close());
  } catch (e) {
    code = (e as NodeJS.ErrnoException).code;
    if (code !== 'EMFILE' && code !== 'ENOSPC') throw e;
  }
  if (!code) return false;
  t.skip(`this machine has no file watches left (${code})`);
  return true;
}

// Waits until cond holds or `ms` is up. It doesn't throw: the assert
// after it says what went wrong better than "timed out" would.
export async function patiently(cond: () => boolean, pollMs = 20, ms = PATIENCE_MS): Promise<void> {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, pollMs));
}

// A shell loop that waits for `file`, for a check a test holds open. It also
// gives up once this test process has gone: a test that failed or timed out
// before writing the file used to leave the check, and the `tb land` waiting
// on it, running for days on the check host (Tinker Desk, 7 to 11 Nov).
export const holdUntil = (file: string): string =>
  `while ! test -f '${file}' && kill -0 ${process.pid} 2>/dev/null; do sleep 0.05; done`;

// For a test that has a real process run at macOS's background priority. Those
// only get the efficiency cores' spare time, so with an iOS Simulator and an
// Android build going (a load of 320 on 10 cores, 30 Nov) an `sh` and a `ps`
// didn't get to run in five minutes, and no limit is long enough. While the
// test runs, this times a trivial background command over and over. A failure
// or a hang counts only if those came back promptly: otherwise it returns why
// the test can't tell, to skip with.
export async function unlessStarved(
  fn: () => Promise<void>,
  opts: { probe?: () => Promise<void>; starvedMs?: number; capMs?: number; gapMs?: number } = {},
): Promise<string | undefined> {
  const { probe = backgroundProbe, starvedMs = 5_000, capMs = 150_000, gapMs = 500 } = opts;
  let slowest = 0;
  let began: number | undefined;
  let over = false;
  const probing = (async () => {
    while (!over) {
      began = Date.now();
      await probe();
      slowest = Math.max(slowest, Date.now() - began);
      began = undefined;
      await new Promise((r) => setTimeout(r, gapMs));
    }
  })();
  // A probe that can't run at all is no evidence of starvation.
  probing.catch(() => (began = undefined));
  const work = fn();
  work.catch(() => {}); // It may fail after the cap has.
  let cap: NodeJS.Timeout | undefined;
  try {
    await Promise.race([work, new Promise<never>((_, reject) => (cap = setTimeout(() => reject(new Error(`still going after ${capMs / 1000} s`)), capMs)))]);
    return undefined;
  } catch (e) {
    const worst = Math.max(slowest, began === undefined ? 0 : Date.now() - began);
    if (worst < starvedMs) throw e;
    return `background processes are starved on this Mac: a trivial one took ${(worst / 1000).toFixed(1)} s or more`;
  } finally {
    over = true;
    clearTimeout(cap);
  }
}

const backgroundProbe = (): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile('/usr/sbin/taskpolicy', ['-b', '/bin/sh', '-c', 'ps -o pri= -p $$'], { timeout: PATIENCE_MS * 5 }, (err) => (err ? reject(err) : resolve()));
  });
