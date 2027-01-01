// Threads waiting on this Mac to start on the owner's cloud runner
// (docs/protocol/cloud-start.md). Each is an ordinary thread here with its
// message in its queue and its turns held. Once Cloud is up it's asked to get
// the repo and a login ready, then for the thread itself, under an id chosen
// here before the first try, each message under the id it has here. A lost
// answer, a restart or a handover only means asking again: Cloud takes each id
// once (cloud-arrivals.ts). Then the thread here is deleted, saying where it
// went.
import crypto from 'node:crypto';
import type { Clock, TimerHandle } from './clock.ts';
import type { Logger } from './log.ts';
import type { Prepared } from './cloud-folders.ts';
import { PLAIN_EMAIL } from './codex-sign-in.ts';
import type { GitHubState } from './github-sign-in.ts';
import type { ThreadRecord, CloudStart, QueuedSend } from './store.ts';
import type { ImageRef, PermissionMode, ThreadSummary } from './protocol.ts';
import { ErrorCode, RpcError } from './protocol.ts';
import { changedFiles, repoTop } from './move-git.ts';
import { untrustedGit } from './safe-git.ts';
import { repoOf, type Repo } from './clone-repo.ts';
import { PROVIDER_INFO } from './providers.ts';

/** `setting`: it can be ChatGPT's own switch for device codes. */
export type SignInFailure = NonNullable<CloudStart['signIn']>;

type Login = { provider: string; email: string; title: string };
/** One queued message as Cloud is given it, under the id it has here, still held to what it was here. */
type CloudMessage = { messageId: string; text: string; images: ImageRef[]; notOwner?: true; outside?: string; ceiling?: PermissionMode; origin?: 'runner' | 'schedule' };
type Ask = CloudMessage & { cwd?: string; accountId?: string; model?: string; effort?: string; permissionMode?: string };

export type CloudStartsDeps = {
  threads(): ThreadRecord[];
  get(threadId: string): ThreadRecord | undefined;
  // Written before it returns: what's sent to Cloud is on disk first.
  save(threadId: string, start: CloudStart): void;
  release(threadId: string): ThreadSummary;
  remove(threadId: string, movedTo: string): void;
  // Cloud, and whether it has checked in; undefined while there's none at all.
  // `updating`: it's changing release, or `moving` to another region. `error`: why it can't be used just now, though it's set up.
  cloud(): Promise<{ runnerId: string; ready: boolean; updating?: true; moving?: true; error?: string } | undefined>;
  // GitHub's code came, or went.
  codeChanged(): void;
  // Its repo, a note for the thread about what stays here, or nothing for a folder in no repo.
  repo(cwd: string): Promise<{ repo?: Repo; note?: string }>;
  // The login it's on, or with a pool, all it could be on.
  logins(rec: ThreadRecord): Login[];
  // What a thread with no model or effort of its own runs on here, from its
  // login's settings: Cloud's login has none of those.
  loginDefaults(rec: ThreadRecord): { model?: string; effort?: string };
  // This Mac's Claude logins sent there, if they're to be.
  shareLogins(runnerId: string): Promise<{ state: string; message?: string }>;
  prepare(runnerId: string, p: { id: string; repo?: Repo; logins: { provider: string; email: string }[] }): Promise<Prepared>;
  gitHub(runnerId: string, action: 'start' | 'check'): Promise<GitHubState>;
  // Codex's sign-in there (cloud-codex.ts), which says how it goes with the codex… calls here.
  signInToCodex(): Promise<void>;
  // The emails of the Codex logins the backend has for Cloud, without waking it.
  codexThere(runnerId: string): Promise<string[]>;
  // The thread with this message in it: made if it isn't there, and given a message it hasn't had (cloud-arrivals.ts).
  // `threadId`: the one here, whose folder its pictures are in.
  // `queueing` is called right before it's sent, its pictures up, and throws if it isn't to be.
  give(runnerId: string, p: Ask, own: { id: string; note?: string; threadId: string }, queueing: () => void): Promise<void>;
  // Whether Cloud has started that thread, or has said it never will; with `refuse`, it says so if not.
  has(runnerId: string, threadId: string, refuse?: true): Promise<{ had: boolean; refused?: true }>;
  clock: Clock;
  log: Logger;
};

const AGAIN_MS = 3000;
// Cloud not answering, before it's called a failure.
const PATIENCE_MS = 4 * 60_000;
const UPDATING = "Cloud is updating Threadbear. This starts there as soon as it's done, usually in a few minutes.";
const MOVING = "Cloud is moving to its new region. This starts there as soon as it's done, usually in a few minutes.";
/** Cloud, or the way to it, isn't there just now: worth asking again. */
export const AWAY = /can't be used yet|offline|hasn't answered yet|couldn't reach|could not be reached|fetch failed|timed? ?out|ENOTFOUND|ECONN|EAI_AGAIN/i;

/** What a new thread for Cloud waits with. */
export const newCloudStart = (): CloudStart => ({ newId: crypto.randomUUID(), step: 'starting' });

export class CloudStarts {
  private going = new Map<string, Promise<void>>();
  private since = new Map<string, number>();
  // Asking Cloud not to start these: nothing else is done with them meanwhile.
  private leaving = new Set<string>();
  private out?: { code: string; url: string };
  // Whether Cloud has been asked about a sign-in begun before this runner started.
  private askedAfter = false;
  private timer?: TimerHandle;
  private stopped = false;
  private deps: CloudStartsDeps;
  constructor(deps: CloudStartsDeps) {
    this.deps = deps;
  }

  /** What to enter on GitHub, while a code is out. For the owner's apps only. */
  code(): { code: string; url: string } | undefined {
    return this.out;
  }

  /** Cloud changed, or the runner has just started: every waiting thread looks again. */
  look(): void {
    if (this.stopped) return;
    this.timer?.cancel();
    this.timer = undefined;
    // One asks after GitHub's code for all of them.
    let github = false;
    for (const rec of this.deps.threads()) {
      this.dropOther(rec);
      // Waiting for a sign-in to Codex, and on another login here since: that's tried.
      if (rec.cloudStart?.step === 'codex' && !this.leaving.has(rec.id)) {
        const own = emailsOf(this.deps.logins(rec));
        if (rec.provider !== 'codex' || (own && own !== rec.cloudStart.login)) this.save(rec.id, { step: 'starting' });
      }
      if (!this.moves(rec) || (rec.cloudStart?.step === 'github' && github)) continue;
      github ||= rec.cloudStart?.step === 'github';
      void this.step(rec.id);
    }
  }

  // "Use b@x" was said of the logins it could be on then: with others now
  // (its pool's changed; runner.ts drops it as the thread's own does), it's
  // over, and going back to those doesn't bring it back.
  private dropOther(rec: ThreadRecord): void {
    const own = emailsOf(this.deps.logins(rec));
    if (rec.cloudStart?.as && own && own !== rec.cloudStart.as.login) this.save(rec.id, { ...rec.cloudStart, as: undefined });
  }

  /** Out of the archive: what it waited for may have come meanwhile, and nothing looked after it there. */
  back(threadId: string): void {
    const step = this.deps.get(threadId)?.cloudStart?.step;
    if ((step === 'codex' || step === 'github') && !this.leaving.has(threadId)) this.save(threadId, { step: 'starting' });
    this.look();
  }

  private waitingForCodex(): ThreadRecord[] {
    return this.stopped ? [] : this.deps.threads().filter((rec) => rec.cloudStart?.step === 'codex' && !this.leaving.has(rec.id));
  }

  /** The sign-in to Codex has ended, or can't be followed: Cloud says whether it has the login each thread wants. `why` it may not. */
  codexSettled(why?: SignInFailure): void {
    for (const rec of this.waitingForCodex()) {
      this.save(rec.id, { step: 'starting', ...(why ? { signIn: why } : {}) });
      void this.step(rec.id);
    }
  }

  /** A sign-in to Codex was asked for or stopped (nothing), or failed: said by the threads waiting for it now, never one that comes later. */
  codexSaid(why?: SignInFailure): void {
    for (const { id, cloudStart: c } of this.waitingForCodex()) {
      if (why || c!.signIn) this.save(id, codexStep(c!.login!, c!.other, why));
    }
  }

  /** Cloud's asleep, so it can't say what came of a sign-in begun before this runner started: the backend knows its logins. */
  async codexAsleep(runnerId: string): Promise<void> {
    if (!this.waitingForCodex().length) return;
    const there = new Set((await this.deps.codexThere(runnerId).catch(() => [])).map((e) => e.toLowerCase()));
    for (const rec of this.waitingForCodex()) {
      if (!this.deps.logins(rec).some((l) => there.has(l.email.toLowerCase()))) continue;
      this.save(rec.id, { step: 'starting' });
      void this.step(rec.id);
    }
  }

  stop(): void {
    this.stopped = true;
    this.timer?.cancel();
  }

  /** threads.cloudStart, its card's buttons. `email`: the login that "other" said, as the card showed it. */
  async act(threadId: string, action: string, email?: string): Promise<{ thread?: ThreadSummary }> {
    const rec = this.deps.get(threadId);
    if (!rec?.cloudStart) throw new RpcError(ErrorCode.badParams, "That thread isn't waiting to start on Cloud.");
    if (this.leaving.has(threadId)) throw new RpcError(ErrorCode.busy, 'Cloud is being asked not to start it.');
    if (action === 'here') {
      this.leaving.add(threadId);
      try {
        return { thread: await this.here(threadId, rec.cloudStart) };
      } finally {
        this.leaving.delete(threadId);
        this.look();
      }
    }
    const { step: at, other } = rec.cloudStart;
    const from = { retry: 'failed', github: 'github', codex: 'codex', other: 'codex' }[action];
    if (from && (at !== from || (action === 'other' && (!other || email?.toLowerCase() !== other.toLowerCase())))) throw new RpcError(ErrorCode.busy, 'That just changed. Look again.');
    if (action === 'retry') {
      this.since.delete(threadId);
      this.save(threadId, { step: 'starting' });
      void this.step(threadId);
      return {};
    }
    // The login Cloud has, in place of the one it's on here.
    if (action === 'other') {
      this.save(threadId, { step: 'starting', as: { login: rec.cloudStart.login!, email: other! } });
      void this.step(threadId);
      return {};
    }
    if (action === 'codex') {
      await this.deps.signInToCodex();
      return {};
    }
    if (action !== 'github') throw new RpcError(ErrorCode.badParams, 'action is here, retry, github, codex or other');
    const cloud = await this.deps.cloud();
    if (!cloud?.ready) throw new RpcError(ErrorCode.other, "Cloud isn't ready.");
    this.asked(await this.deps.gitHub(cloud.runnerId, 'start'));
    return {};
  }

  // Never in both places: once Cloud has been asked for it, only Cloud can say
  // it won't start it, as what was asked may still be on its way there. One
  // that has been deleted since can't.
  private async here(threadId: string, start: CloudStart): Promise<ThreadSummary> {
    const { at, step, newId } = start;
    if (this.stopped) throw new RpcError(ErrorCode.busy, 'This runner is handing over to a new one; try again in a moment.');
    if (at && step === 'starting') throw new RpcError(ErrorCode.busy, "It's starting on Cloud now.");
    if (at) {
      const cloud = await this.deps.cloud();
      if (cloud?.runnerId === at) {
        if (!cloud.ready) throw new RpcError(ErrorCode.busy, 'Cloud was asked to start it and is being deleted. Try again once it has gone.');
        const { had } = await this.deps.has(at, newId, true).catch((e: unknown) => {
          throw new RpcError(ErrorCode.other, `Cloud was asked to start this, and can't say whether it has: ${e instanceof Error ? e.message : String(e)} Try again in a minute.`);
        });
        if (had) {
          this.save(threadId, { step: 'starting' });
          throw new RpcError(ErrorCode.busy, 'Cloud has started it already, so it goes on there.');
        }
      }
    }
    if (this.stopped || this.deps.get(threadId)?.cloudStart !== start) throw new RpcError(ErrorCode.busy, 'That just changed. Look again.');
    this.since.delete(threadId);
    return this.deps.release(threadId);
  }

  // Whether anything here moves it on: not one waiting for a person.
  private moves(rec: ThreadRecord): boolean {
    if (this.leaving.has(rec.id)) return false;
    const step = rec.cloudStart?.step;
    return step === 'setup' || step === 'starting' || (step === 'github' && (Boolean(this.out) || !this.askedAfter));
  }

  private soon(ms: number): void {
    if (this.stopped || this.timer) return;
    this.timer = this.deps.clock.setTimeout(() => this.look(), ms);
  }

  private setCode(code: { code: string; url: string } | undefined): void {
    this.askedAfter = true;
    if (this.out?.code === code?.code) return;
    this.out = code;
    this.deps.codeChanged();
  }

  private save(threadId: string, next: Pick<CloudStart, 'step'> & Partial<CloudStart>): void {
    const was = this.deps.get(threadId)?.cloudStart;
    // A new runner has it from here on.
    if (was && !this.stopped) this.deps.save(threadId, { newId: was.newId, ...(was.at ? { at: was.at } : {}), ...(was.as ? { as: was.as } : {}), ...next });
  }

  // The thread, while it still waits for `step` on the login it did (`on`).
  // Any answer can take a while: by then it may have been deleted, archived,
  // told to run here or put on another login, and this leaves it alone.
  private still(threadId: string, step: CloudStart['step'], on: string): (ThreadRecord & { cloudStart: CloudStart }) | undefined {
    const rec = this.deps.get(threadId);
    if (this.stopped || rec?.cloudStart?.step !== step || (rec.archivedAt && !rec.cloudStart.at) || this.on(rec) !== on) return undefined;
    return rec as ThreadRecord & { cloudStart: CloudStart };
  }

  // The login it's to be on there, or any it could be.
  private on(rec: ThreadRecord): string {
    return [rec.provider, rec.accountId, rec.poolId, rec.cloudStart?.as?.email, ...this.deps.logins(rec).map((l) => l.email)].join('\n').toLowerCase();
  }

  private step(threadId: string): Promise<void> {
    let run = this.going.get(threadId);
    const rec = this.deps.get(threadId);
    if (!run && !rec?.cloudStart) return Promise.resolve();
    if (!run) {
      let away = false;
      const on = this.on(rec!);
      run = this.once(threadId, on)
        .catch((e: unknown) => {
          // Not what it asks for any more: it begins again with what is.
          if (!this.still(threadId, this.deps.get(threadId)?.cloudStart?.step ?? 'starting', on)) return;
          const message = e instanceof Error ? e.message : String(e);
          const since = this.since.get(threadId) ?? this.deps.clock.now();
          if (AWAY.test(message) && this.deps.clock.now() - since < PATIENCE_MS) {
            away = true;
            this.deps.log.info('Cloud is not answering yet', { threadId, message });
            return;
          }
          this.since.delete(threadId);
          // Only asking after the code. Its sign-in may have finished and Cloud
          // gone to sleep: getting the repo again wakes it, and says.
          if (this.deps.get(threadId)?.cloudStart?.step === 'github') {
            for (const rec of this.deps.threads()) if (rec.cloudStart?.step === 'github' && !this.leaving.has(rec.id)) this.save(rec.id, { step: 'starting' });
            return this.setCode(undefined);
          }
          this.save(threadId, { step: 'failed', message });
        })
        .finally(() => {
          this.going.delete(threadId);
          const rec = this.deps.get(threadId);
          // Nothing asks for a thread waiting on Cloud's setup: look() does, as that changes.
          if (rec && (away || rec.cloudStart?.step !== 'setup') && this.moves(rec)) this.soon(AGAIN_MS);
        });
      this.going.set(threadId, run);
    }
    return run;
  }

  private asked(r: GitHubState): void {
    const waiting = this.deps.threads().filter((rec) => rec.cloudStart?.step === 'github' && !this.leaving.has(rec.id));
    const again = (step: 'github' | 'starting', message?: string) => {
      for (const { id, cloudStart: c } of waiting) if (step !== 'github' || c?.message !== message) this.save(id, { step, ...(c?.repo ? { repo: c.repo } : {}), ...(message ? { message } : {}) });
    };
    if (r.state === 'waiting' && r.code && r.url) {
      this.setCode({ code: r.code, url: r.url });
      for (const { id } of waiting) this.since.delete(id);
      again('github');
      return this.soon(AGAIN_MS);
    }
    const had = this.out;
    this.setCode(undefined);
    if (r.state !== 'signedIn') return r.message || had ? again('github', r.message ?? 'That code ran out.') : undefined;
    again('starting');
    this.soon(0);
  }

  private async once(threadId: string, on: string): Promise<void> {
    let rec = this.deps.get(threadId);
    if (!rec?.cloudStart || this.stopped) return;
    if (!this.since.has(threadId)) this.since.set(threadId, this.deps.clock.now());
    const cloud = await this.deps.cloud();
    rec = this.still(threadId, rec.cloudStart.step, on);
    if (!rec?.cloudStart) return;
    if (!cloud?.ready) {
      this.since.delete(threadId);
      if (rec.cloudStart.step === 'starting') this.save(threadId, { step: 'setup' });
      return;
    }
    if (cloud.error) throw new Error(cloud.error);
    if (cloud.updating) {
      const why = cloud.moving ? MOVING : UPDATING;
      // However long that and going back from it take.
      this.since.delete(threadId);
      if (rec.cloudStart.step !== 'github' && rec.cloudStart.message !== why) this.save(threadId, { step: 'starting', message: why });
      return;
    }
    if (rec.cloudStart.message === UPDATING || rec.cloudStart.message === MOVING) this.save(threadId, { step: 'starting' });
    const { runnerId } = cloud;
    if (rec.cloudStart.step === 'github') return this.asked(await this.deps.gitHub(runnerId, 'check'));
    if (rec.cloudStart.at && rec.cloudStart.at !== runnerId) {
      this.since.delete(threadId);
      return this.deps.save(threadId, { ...newCloudStart(), step: 'failed', message: 'This was sent to the Cloud you deleted, which may have started it. Try again to start it on the new one, or run it here.' });
    }
    if (rec.cloudStart.step === 'setup') this.save(threadId, { step: 'starting' });
    // Asked for before, and there: only its messages are left to give it,
    // whatever has become of its repo or login here since.
    const { at, newId: id, signIn } = rec.cloudStart;
    if (at) {
      const there = await this.deps.has(runnerId, id);
      if (!this.still(threadId, 'starting', on)) return;
      if (there.had) return this.give(threadId, runnerId, {}, '', on);
      // Said for a "run here" a restart cut off: it can still go, as another.
      if (there.refused) this.deps.save(threadId, newCloudStart());
    }

    if (!RUNS_THERE.includes(rec.provider)) throw new Error(`${PROVIDER_INFO[rec.provider].name} can't run on Cloud, which has Claude and Codex. Pick one of those, or run this here.`);
    const own = this.deps.logins(rec);
    const { as } = rec.cloudStart;
    const other = as && as.login === emailsOf(own) && rec.provider === 'codex' ? as.email : undefined;
    const logins = other ? [{ provider: 'codex', email: other, title: other }] : own;
    if (!logins.length) throw new Error("Cloud can't use this login. Pick one that shows its email, or run this here.");
    // Only Claude's go there from here.
    const shared = rec.provider === 'claude' ? await this.deps.shareLogins(runnerId) : { state: 'off' };
    if (shared.state === 'waiting') throw new Error(shared.message ?? "Cloud hasn't answered yet.");
    const { repo, note } = await this.deps.repo(rec.cwd);
    if (!this.still(threadId, 'starting', on)) return;
    const ready = await this.deps.prepare(runnerId, { id: rec.cloudStart.newId, ...(repo ? { repo } : {}), logins: logins.map(({ provider, email }) => ({ provider, email })) });
    if (!this.still(threadId, 'starting', on)) return;
    if (ready.state === 'working') return void this.since.delete(threadId);
    if (ready.state === 'github') return this.save(threadId, { step: 'github', repo: ready.repo });
    if (ready.state === 'failed') throw new Error(ready.message);
    if (ready.state === 'noLogin' && rec.provider === 'codex') {
      this.since.delete(threadId);
      // Signed out of there since: back to its own.
      if (other) return this.save(threadId, { step: 'starting', as: undefined });
      const has = typeof ready.other === 'string' && PLAIN_EMAIL.test(ready.other) ? ready.other : undefined;
      return this.save(threadId, codexStep(emailsOf(own), has, signIn));
    }
    if (ready.state === 'noLogin') throw new Error(noLogin(logins, shared));

    return this.give(threadId, runnerId, { cwd: ready.cwd, accountId: ready.accountId }, [note, ready.note].filter(Boolean).join(' '), on);
  }

  // Each message in turn, what's added meanwhile too. Cloud takes one it has
  // had already as given, so all of them can go again after a lost answer.
  private async give(threadId: string, runnerId: string, place: { cwd?: string; accountId?: string }, note: string, on: string): Promise<void> {
    const given = new Set<string>();
    for (;;) {
      // As it is now: they may have picked "run here", or changed its model.
      const now = this.deps.get(threadId);
      if (!now?.cloudStart || now.cloudStart.step !== 'starting' || this.stopped || (now.archivedAt && !now.cloudStart.at)) return;
      // Cloud has been asked for the login it was on, not this one: begin again.
      if (!given.size && place.cwd && this.on(now) !== on) return;
      const { newId } = now.cloudStart;
      const next = now.queue.find((q) => !given.has(q.turnId));
      // (All of it taken back since, when it's there already.)
      if (!next && (given.size || !place.cwd)) {
        this.since.delete(threadId);
        this.deps.log.info('a thread started on Cloud', { threadId, newId });
        return this.deps.remove(threadId, newId);
      }
      if (!next) throw new Error('Its message was taken back, so there is nothing to start on Cloud.');
      if (next.videos?.length) throw new Error(given.size || !place.cwd ? "Videos can't go to Cloud yet, and the rest of this has started there. Take that message back, then try again." : "Videos can't go to Cloud yet. Run this here, or send it without them.");
      const ask = (rec: ThreadRecord, q: QueuedSend): Ask => {
        const own = this.deps.loginDefaults(rec);
        const model = rec.model ?? own.model;
        const effort = rec.effort ?? own.effort;
        return { ...asCloudMessage(q), ...place, ...(model ? { model } : {}), ...(effort ? { effort } : {}), permissionMode: rec.permissionMode };
      };
      const first = !given.size && place.cwd !== undefined;
      const p = ask(now, next);
      // Its pictures go up first, and any of this may change meanwhile: then nothing's sent.
      let changed = false;
      const queueing = () => {
        const then = this.deps.get(threadId);
        const q = then?.queue.find((m) => m.turnId === next.turnId);
        changed = this.stopped || !q || then?.cloudStart?.newId !== newId || then.cloudStart.step !== 'starting' || (first && (Boolean(then.archivedAt) || this.on(then) !== on)) || JSON.stringify(ask(then, q)) !== JSON.stringify(p);
        if (changed) throw new Error("It changed on this Mac, so it wasn't sent.");
        // From here only Cloud can say whether it has it.
        if (!then!.cloudStart!.at) this.save(threadId, { step: 'starting', at: runnerId });
      };
      try {
        await this.deps.give(runnerId, p, { id: newId, threadId, ...(note ? { note } : {}) }, queueing);
      } catch (e) {
        // It begins again with how it is now, or it's gone.
        if (changed) return;
        throw e;
      }
      given.add(next.turnId);
    }
  }
}

function asCloudMessage(q: QueuedSend): CloudMessage {
  return {
    messageId: q.turnId, text: q.text, images: q.images,
    ...(q.notOwner ? { notOwner: true as const } : {}),
    ...(q.outside ? { outside: q.outside } : {}),
    // 'full' is a message with no ceiling of its own (sendTo).
    ...(q.ceiling && q.ceiling !== 'full' ? { ceiling: q.ceiling } : {}),
    ...(q.origin === 'runner' || q.origin === 'schedule' ? { origin: q.origin } : {}),
  };
}

/** `message` is for an app that doesn't know the step. */
function codexStep(login: string, other: string | undefined, signIn: SignInFailure | undefined): Pick<CloudStart, 'step'> & Partial<CloudStart> {
  return { step: 'codex', login, message: `Cloud isn't signed in to Codex as ${login}. Update this app to sign it in, or run this on your Mac.`, ...(other ? { other } : {}), ...(signIn ? { signIn } : {}) };
}

const RUNS_THERE: readonly string[] = ['claude', 'codex'];

/** Any of these will do: `a@x`, `a@x or b@x`. */
function emailsOf(logins: Login[]): string {
  return new Intl.ListFormat('en', { type: 'disjunction' }).format([...new Set(logins.map((l) => l.email))]);
}

function noLogin(logins: Login[], shared: { state: string; message?: string }): string {
  if (shared.state === 'failed') return `Your Claude logins couldn't be sent to Cloud. ${shared.message ?? ''}`.trim();
  return `Cloud doesn't have ${logins.length === 1 ? logins[0]!.title : 'any of this pool\'s logins'}. Turn on Use this Mac's Claude logins for Cloud in Settings > Runners, then try again. It needs a year-long token, which you make there.`;
}

/** What Cloud needs to know of a folder here: its repo, and a line on what stays behind. */
export async function repoForCloud(cwd: string): Promise<{ repo?: Repo; note?: string }> {
  const top = await repoTop(cwd);
  if (!top) return { note: "The folder on your Mac isn't in a git repo, so this started in Cloud's work folder, without its files." };
  const repo = await repoOf(cwd);
  const ahead = await untrustedGit(top, ['rev-list', '--count', `refs/remotes/origin/${repo.baseBranch}..HEAD`]);
  const unpushed = (await changedFiles(top, 1)).length > 0 || (ahead.ok && Number(ahead.stdout.trim()) > 0);
  return { repo, ...(unpushed ? { note: "Changes on your Mac that aren't pushed stayed there." } : {}) };
}
