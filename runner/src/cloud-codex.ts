// Codex's sign-in on the owner's cloud runner, from the main Mac: it's asked
// for on a waiting thread's card or in Settings > Runners, run there
// (codex-sign-in.ts) and followed here until it ends
// (docs/protocol/cloud-start.md, "Codex"). There's one Cloud, so one sign-in
// does for every thread waiting for it. The code is for the owner's apps only:
// it's in cloudRunner.state, never on a thread.
//
// What Cloud answers is checked, as agents work on that machine: only a code
// that looks like one is shown, with OpenAI's page as this Mac knows it.
import type { Clock, TimerHandle } from './clock.ts';
import type { Logger } from './log.ts';
import { ATTEMPT, PLAIN_EMAIL, type CodexSignInAsk, type CodexSignInState } from './codex-sign-in.ts';
import { AWAY, type SignInFailure } from './cloud-starts.ts';
import { ErrorCode, RpcError } from './protocol.ts';

export type CloudCodexState =
  | { step: 'starting' }
  | { step: 'code'; code: string; url: string }
  | ({ step: 'failed' } & SignInFailure)
  | { step: 'signedIn'; email: string };

export type CloudCodexDeps = {
  // `updating` and `error` as in cloud-starts.ts.
  cloud(): Promise<{ runnerId: string; ready: boolean; updating?: true; error?: string } | undefined>;
  // The backend passes the call on.
  can(): boolean;
  call(runnerId: string, ask: CodexSignInAsk): Promise<CodexSignInState>;
  // How it is changed: the app is told.
  changed(): void;
  // The threads waiting for it (cloud-starts.ts): one was asked for, one
  // failed, or one ended and Cloud may have the login now, with what went
  // wrong if it doesn't.
  began(): void;
  failed(why: SignInFailure): void;
  settled(why?: SignInFailure): void;
  // After a restart, Cloud is asleep, so none is going: what the backend has of its logins says.
  asleep(runnerId: string): void;
  clock: Clock;
  log: Logger;
};

/** One being followed. `attempt`: its id, once Cloud has said. `replaces`: the one a new code is in place of. `out`: Cloud's being asked, so an answer will come. */
type Run = { at: string; since: number; attempt?: string; replaces?: string; look?: true; out?: true };

const AGAIN_MS = 3000;
const PATIENCE_MS = 4 * 60_000;

/** Where a code is entered: codex-rs/login/src/device_code_auth.rs, on its default issuer. */
const OPENAI_PAGE = 'https://auth.openai.com/codex/device';

const EXPIRED = 'That code ran out before it was approved. If ChatGPT said device code sign-in is off, turn it on in its security settings first, then get a new code.';
const OFF = "OpenAI wouldn't give Cloud a code. Check that device code sign-in is on in ChatGPT's security settings, then try again.";
const OTHER = "Codex's sign-in on Cloud didn't finish. Get a new code to try again.";
const NOT_OPENAI = "Cloud gave a code for a page that isn't OpenAI's, so it isn't shown here. Update Threadbear on this Mac, then try again.";
const NO_ANSWER = "Cloud isn't answering, so it can't sign in to Codex. Try again in a minute.";
const OLD = "Cloud is on an older Threadbear that can't sign in to Codex. It updates by itself while it's asleep, usually within a day.";
const UPDATING = 'Cloud is updating Threadbear. Try again in a few minutes.';
const OLD_BACKEND = 'Your backend needs updating before Cloud can sign in to Codex. Try again in a few minutes.';

export class CloudCodex {
  private now?: { at: string; state: CloudCodexState };
  // Anything heard for another is stale.
  private run?: Run;
  // Cancelled with Cloud's answer on the way and no id for it yet: it's stopped there once that comes.
  private dropped?: Run;
  // The Cloud that has been asked about one begun before this runner started.
  private looked?: string;
  private looking = false;
  private timer?: TimerHandle;
  private stopped = false;
  private deps: CloudCodexDeps;
  constructor(deps: CloudCodexDeps) {
    this.deps = deps;
  }

  /** How it is on that Cloud. */
  state(runnerId: string | undefined): CloudCodexState | undefined {
    return this.now && this.now.at === runnerId ? this.now.state : undefined;
  }

  stop(): void {
    this.stopped = true;
    this.end();
  }

  /** Asks Cloud for a code. With one out already it's for another, in its place. */
  async start(): Promise<void> {
    const cloud = await this.deps.cloud();
    if (!cloud?.ready) throw new RpcError(ErrorCode.other, "Cloud isn't ready.");
    if (cloud.error) throw new RpcError(ErrorCode.other, cloud.error);
    if (cloud.updating) throw new RpcError(ErrorCode.busy, UPDATING);
    if (!this.deps.can()) throw new RpcError(ErrorCode.other, OLD_BACKEND);
    if (this.stopped) throw new RpcError(ErrorCode.busy, 'This runner is handing over to a new one; try again in a moment.');
    const at = cloud.runnerId;
    this.looked = at;
    this.deps.began();
    if (this.run?.at === at && this.state(at)?.step === 'starting') return;
    // Its answer is still on the way, so it's the one they want after all.
    if (this.dropped?.at === at) {
      this.run = this.dropped;
      this.dropped = undefined;
      return this.set({ at, state: { step: 'starting' } });
    }
    const had = this.run?.at === at ? this.run.attempt : undefined;
    this.follow({ at, since: this.deps.clock.now(), ...(had ? { replaces: had } : {}) }, { step: 'starting' });
  }

  async cancel(): Promise<void> {
    const { run } = this;
    this.end();
    this.set(undefined);
    this.deps.began();
    if (!run) return;
    if (!run.attempt && run.out) this.dropped = run;
    else await this.letGo(run, run.attempt);
  }

  /** Whether one begun before this runner started is still going, or came to something. Once for each Cloud, and it never wakes it. */
  async look(): Promise<void> {
    if (this.looking || this.stopped || this.run) return;
    this.looking = true;
    try {
      const cloud = await this.deps.cloud();
      if (!cloud?.ready || cloud.updating || !this.deps.can() || this.stopped || this.run || this.looked === cloud.runnerId) return;
      this.looked = cloud.runnerId;
      this.follow({ at: cloud.runnerId, since: this.deps.clock.now(), look: true });
    } catch {
      // Asked again as the backend is heard from, or Cloud changes.
    } finally {
      this.looking = false;
    }
  }

  private follow(run: Run, state?: CloudCodexState): void {
    this.end();
    if (this.stopped) return;
    this.run = run;
    if (state) this.set({ at: run.at, state });
    void this.ask(run);
  }

  private end(): void {
    this.run = undefined;
    this.timer?.cancel();
    this.timer = undefined;
  }

  private set(next: { at: string; state: CloudCodexState } | undefined): void {
    if (JSON.stringify(next) === JSON.stringify(this.now)) return;
    this.now = next;
    this.deps.changed();
  }

  // Nothing more is asked for it. If Cloud never said an id for it, the one it was to replace may still be going.
  private async letGo(run: Run, attempt: string | undefined): Promise<void> {
    const id = attempt ?? run.replaces;
    if (id) await this.quit(run.at, id);
  }

  // Stopped there. If it had been approved by then, Cloud has the login.
  private async quit(at: string, attempt: string, tries = 10): Promise<void> {
    let heard;
    try {
      heard = await this.deps.call(at, { action: 'cancel', attempt });
    } catch (e) {
      return this.deps.log.info("Codex's sign-in on Cloud wasn't stopped, and its code runs out by itself", { error: String(e) });
    }
    if (heard.attempt !== attempt || this.stopped) return;
    // Approved, and still being put away.
    if ((heard.state === 'starting' || heard.state === 'waiting') && tries > 1) return void this.deps.clock.setTimeout(() => void (this.stopped || this.quit(at, attempt, tries - 1)), AGAIN_MS);
    if (heard.state !== 'signedIn') return;
    if (!this.run && !this.now && typeof heard.email === 'string' && PLAIN_EMAIL.test(heard.email)) this.set({ at, state: { step: 'signedIn', email: heard.email } });
    this.deps.settled();
  }

  private async ask(run: Run): Promise<void> {
    let heard: CodexSignInState | undefined;
    let said = '';
    run.out = true;
    try {
      // Deleted meanwhile, and maybe another made.
      const cloud = await this.deps.cloud();
      if (this.run !== run && this.dropped !== run) return;
      if (cloud?.runnerId !== run.at) {
        if (this.dropped === run) this.dropped = undefined;
        if (this.run !== run) return;
        this.end();
        return this.set(undefined);
      }
      if (cloud.error) throw new Error(cloud.error);
      // It fell asleep before it took this, and is changing release: it takes nothing until that's done.
      if (cloud.updating) throw new Error(UPDATING);
      heard = await this.deps.call(run.at, run.attempt ? { action: 'check', attempt: run.attempt } : run.look ? { action: 'check' } : { action: 'start', ...(run.replaces ? { replaces: run.replaces } : {}) });
    } catch (e) {
      said = e instanceof Error ? e.message : String(e);
    } finally {
      delete run.out;
    }
    if (this.dropped === run) {
      this.dropped = undefined;
      return this.letGo(run, heard?.attempt && ATTEMPT.test(heard.attempt) ? heard.attempt : undefined);
    }
    if (this.run === run) this.hear(run, heard, said);
  }

  private hear(run: Run, heard: CodexSignInState | undefined, said: string): void {
    const failed = (message: string, setting?: true) => this.over(run, { step: 'failed', message, ...(setting ? { setting } : {}) });
    if (!heard) {
      if (said === UPDATING) {
        run.since = this.deps.clock.now();
        return this.again(run);
      }
      const away = AWAY.test(said);
      // Asleep, so nothing's going there: a sign-in keeps it up.
      if (run.look && (!away || /hasn't answered yet/i.test(said))) {
        this.over(run, undefined);
        return this.deps.asleep(run.at);
      }
      if (/can't be asked of this runner/i.test(said)) return failed(OLD);
      if (away && this.deps.clock.now() - run.since < PATIENCE_MS) return this.again(run);
      this.deps.log.info("Codex's sign-in on Cloud can't be followed", { error: said });
      if (run.look) return this.over(run, undefined);
      // It may have been entered.
      return this.over(run, { step: 'failed', message: away ? NO_ANSWER : OTHER }, true);
    }
    run.since = this.deps.clock.now();
    const { attempt } = heard;
    const known = typeof attempt === 'string' && ATTEMPT.test(attempt);
    // It has started again since, or this one isn't there any more: it can't say how it ended.
    if (heard.state === 'idle' || !known || (run.attempt && run.attempt !== attempt)) {
      return this.over(run, run.look ? undefined : { step: 'failed', message: OTHER }, true);
    }
    run.attempt = attempt;
    if (heard.state === 'starting' || heard.state === 'waiting') delete run.look;
    switch (heard.state) {
      case 'starting':
        this.set({ at: run.at, state: { step: 'starting' } });
        return this.again(run);
      case 'waiting': {
        const { code, url } = heard;
        const ok = typeof code === 'string' && /^[A-Z0-9]{3,8}(?:-[A-Z0-9]{3,8}){1,3}$/.test(code);
        if (!ok || url !== OPENAI_PAGE) {
          failed(url === OPENAI_PAGE ? OTHER : NOT_OPENAI);
          return void this.quit(run.at, attempt);
        }
        this.set({ at: run.at, state: { step: 'code', code, url: OPENAI_PAGE } });
        return this.again(run);
      }
      case 'signedIn':
        return this.over(run, typeof heard.email === 'string' && PLAIN_EMAIL.test(heard.email) ? { step: 'signedIn', email: heard.email } : undefined, true);
      default:
        // One nobody here was watching.
        if (run.look) return this.over(run, undefined);
        return heard.reason === 'off' ? failed(OFF, true) : heard.reason === 'expired' ? failed(EXPIRED, true) : failed(OTHER);
    }
  }

  private again(run: Run): void {
    this.timer?.cancel();
    this.timer = this.deps.clock.setTimeout(() => {
      if (this.run === run) void this.ask(run);
    }, AGAIN_MS);
  }

  // `settled`: Cloud may have the login, so the threads ask it.
  private over(run: Run, state: CloudCodexState | undefined, settled = false): void {
    this.end();
    this.set(state && { at: run.at, state });
    const why = state?.step === 'failed' ? { message: state.message, ...(state.setting ? { setting: state.setting } : {}) } : undefined;
    if (settled) this.deps.settled(why);
    else if (why) this.deps.failed(why);
  }
}
