// The count beside a panel whose page comes from its own server
// (docs/protocol/plugins.md, "A panel with a server"): the runner asks that
// server for it while it's up. Such a panel has no script to say one, and its
// server is the one thing here that knows which thread it's asked about.
import http from 'node:http';
import type { Logger } from './log.ts';
import type { PanelAnswer } from './plugin-panels.ts';

/** How long an answer is good for, one that didn't come too. */
const COUNT_MS = 60_000;
const ANSWER_MS = 5_000;
// A number and up to four lines.
const MAX_BYTES = 16 * 1024;
const AT_ONCE = 4;
// Long past being asked again. By age and not by how many there are: one let
// go sooner would be asked again at once, and its answer let another go.
const KEPT_MS = 60 * 60_000;

type Said = Pick<PanelAnswer, 'badge' | 'summary'>;
type Kept = Said & { at: number };
export type Count = {
  /** Whose it is, with the version: another version's answer is no part of this one's. */
  key: string;
  /** Where to ask, or nothing if it isn't to be, looked up as its turn comes: the server may have gone, and its port be another program's. */
  address: () => string | undefined;
  /** What it said, as a panel may show it. */
  read: (value: unknown) => Promise<Said>;
  /** It says something else now. */
  changed: () => void;
};

export class PluginCounts {
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly said = new Map<string, Kept>();
  private readonly asking = new Set<string>();
  private readonly queue: (() => Promise<void>)[] = [];
  private going = 0;

  constructor(log: Logger, now: () => number) {
    this.log = log;
    this.now = now;
  }

  /** What it said last. With `ask`, it's asked again if that's old. */
  get(c: Count, ask: boolean): Said {
    const had = this.said.get(c.key);
    if (ask && !this.asking.has(c.key) && (!had || this.now() - had.at >= COUNT_MS)) {
      this.asking.add(c.key);
      this.queue.push(() => this.ask(c));
      this.next();
    }
    return { ...(had?.badge ? { badge: had.badge } : {}), ...(had?.summary ? { summary: had.summary } : {}) };
  }

  private next(): void {
    while (this.going < AT_ONCE && this.queue.length) {
      this.going++;
      this.queue.shift()!().catch((e) => this.log.warn("a panel's count went wrong", { error: String(e) })).finally(() => {
        this.going--;
        this.next();
      });
    }
  }

  // One that can't be asked has no count, and is asked again later.
  private async ask(c: Count): Promise<void> {
    let said: Said = {};
    try {
      const address = c.address();
      if (address === undefined) return void this.asking.delete(c.key);
      said = await c.read(await getJson(address));
    } catch {
      // not up, not JSON, too slow: its page says so better than we could
    }
    this.asking.delete(c.key);
    const had = this.said.get(c.key);
    const at = this.now();
    // Last in, so the oldest are first.
    this.said.delete(c.key);
    this.said.set(c.key, { badge: said.badge, summary: said.summary, at });
    for (const [k, old] of this.said) {
      if (at - old.at < KEPT_MS) break;
      this.said.delete(k);
    }
    if (had?.badge !== said.badge || had?.summary !== said.summary) c.changed();
  }
}

// Straight to this computer: no proxy, no redirect followed, no connection kept.
function getJson(address: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = http.get(address, { agent: false, headers: { accept: 'application/json' }, signal: AbortSignal.timeout(ANSWER_MS) }, (res) => {
      res.on('error', reject);
      if (res.statusCode !== 200) return void req.destroy(new Error(`it said ${res.statusCode}`));
      const parts: Buffer[] = [];
      let size = 0;
      res.on('data', (d: Buffer) => {
        size += d.length;
        if (size > MAX_BYTES) req.destroy(new Error('it said too much'));
        else parts.push(d);
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));
        } catch (e) {
          reject(e as Error);
        }
      });
    });
    req.on('error', reject);
    // However else it ends (it switched protocols, say), so its place is always given back.
    req.on('close', () => reject(new Error('it said nothing')));
  });
}
