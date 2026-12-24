// Pictures of a design review's HTML pages, made with their scripts run.
//
// Quick Look made them until 24 Dec 2026, and it never runs a script, so a
// mockup whose script draws it came out as an empty sheet. The phone and the
// website show that picture, and Crispaul, on his phone, got four reviews of
// blank sheets in two days (32 pages). Here WebKit draws each page as it looks
// a moment after it opens, sealed (page-stills/draw.jxa). Mac only: anywhere
// else, or if it fails, review-media.ts makes the still as before.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PageSize } from './review-media.ts';

// Time for a page to draw itself after it loads.
const SETTLE_MS = 800;
// A page whose script loops is given up on, and the others still come.
const PAGE_MS = 8_000;
// draw.jxa runs six pages at a time.
const AT_ONCE = 6;
const START_MS = 20_000;
const UNSIZED: PageSize = { width: 1024, height: 1024 };

// failed: a script on the page threw. blank: one flat colour.
export type PageProblem = 'blank' | 'failed' | 'undrawn';
/** A page's picture, and the page it's of by its contents, in case the file changes before the review copies it. */
export type DrawnPage = { still: string; sha: string; problem?: PageProblem; error?: string };

export const shaOf = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Draws copies of pages, each to a PNG in `out`, keyed by the copy. One it can't draw is left out. */
export async function drawPages(out: string, pages: { file: string; size?: PageSize }[], px: number): Promise<Map<string, DrawnPage>> {
  const drawn = new Map<string, DrawnPage>();
  if (!pages.length) return drawn;
  const jobs = pages.map(({ file, size }, i) => ({ file, out: path.join(out, `still-${i}.png`), px, ...(size ?? UNSIZED) }));
  const shas = pages.map(({ file }) => shaOf(file));
  const list = path.join(out, 'pages.json');
  fs.writeFileSync(list, JSON.stringify({ settleMs: SETTLE_MS, pageMs: PAGE_MS, pages: jobs }));
  const script = fileURLToPath(new URL('./page-stills/draw.jxa', import.meta.url));
  const timeout = START_MS + PAGE_MS * Math.ceil(pages.length / AT_ONCE);
  const said = await new Promise<string>((resolve) => {
    // What it said before it was cut short still counts.
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', script, list], { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 }, (_err, stdout) => resolve(stdout));
  });
  for (const line of said.split('\n')) {
    let result: { i: number; ok: boolean; error?: string; tiny?: string };
    try {
      result = JSON.parse(line) as typeof result;
    } catch {
      continue;
    }
    const job = jobs[result.i];
    if (!job || !result.ok || !fs.existsSync(job.out)) continue;
    const problem = result.error ? 'failed' : result.tiny && oneColour(Buffer.from(result.tiny, 'base64')) ? 'blank' : undefined;
    // WebKit says only "Script error." of a page opened from a file.
    const error = result.error && !/^script error\.?$/i.test(result.error) ? result.error : undefined;
    drawn.set(job.file, { still: job.out, sha: shas[result.i]!, ...(problem ? { problem } : {}), ...(error ? { error } : {}) });
  }
  return drawn;
}

/** Whether a small 32-bit BMP is one flat colour. Averaged down from the page, a line of text still moves a pixel by more than this. */
export function oneColour(bmp: Buffer): boolean {
  if (bmp.length < 58 || bmp.toString('latin1', 0, 2) !== 'BM') return false;
  const at = bmp.readUInt32LE(10);
  for (let i = at + 4; i + 4 <= bmp.length; i += 4) for (let c = 0; c < 4; c++) if (Math.abs(bmp[i + c]! - bmp[at + c]!) > 1) return false;
  return bmp.length >= at + 8;
}
