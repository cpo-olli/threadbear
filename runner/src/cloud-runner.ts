// Setting up the owner's cloud runner from the app (docs/cloud-runner.md):
// signing in to Fly (fly-connect.ts), then asking the backend for a machine
// in the app that made (convex/cloudHost.ts), and deleting it. Only the main
// Mac's runner does any of it, with the cloudRunner experiment on, and only
// for the person at the app: rpc-gate.ts refuses a thread's key. One that's
// there can be given new keys (`allow`) and moved.
//
// The app's Fly key and the Sprites key go to cloudHost:setUpCloud or
// cloudHost:renewCloudKeys and nowhere else.
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { FlyApp, FlyConnect, FlyState } from './fly-connect.ts';
import { LeftOnFly, spritesPrefix } from './sprites-mint.ts';
import { KEEP_MS } from './sprites-scope.ts';
import { mayHaveArrived } from './network-cause.ts';
import { ErrorCode, RpcError } from './protocol.ts';
import { convexEnv, prodArgs, readConvexAdmin } from './convex-admin.ts';
import { CONVEX_BIN } from './convex-keys.ts';
import { convexScratchDir } from './runner-keys.ts';
import type { Clock, TimerHandle } from './clock.ts';
import type { CloudCodexState } from './cloud-codex.ts';

type Cloud = { runnerId: string; name: string; org: string; region: string; createdAt: number; keyExpiresAt: number; app: string; size?: string; commit?: string; updating?: true; state: string; error?: string; refused?: true; spritesRefused?: true; sprites?: { prefix: string; expiresAt: number; org: string }; move?: { to: string; step: 'waiting' | 'moving' | 'failed'; error?: string; again?: true }; kept?: { region: string; until: number }[] };
/** An approval for the Cloud that's there: new keys, its Sprites' among them. `failed` stays until it's asked again or put away. */
type Allow = { step: 'signIn'; url: string } | { step: 'working' } | { step: 'failed'; message: string };
/** Whose keys are being stored, and in which approval of theirs (convex/cloudHost.ts keysTurn). */
type Turn = { runnerId: string; app: string; attempt: string };
const SIZES: readonly unknown[] = ['small', 'medium', 'large'];
/** `sizes`: how big it is can be chosen. `canAllow`: the backend can keep a Sprites key and move it. `logins`: this Mac's Claude logins it would get; `sharing`: whether it does (login-share.ts). */
export type CloudRunnerState = { fly: FlyState; runner?: Cloud; sizes?: true; canAllow?: true; allow?: Allow; logins: string[]; sharing: boolean; github?: { code: string; url: string }; codex?: CloudCodexState };

export type CloudRunnerDeps = {
  // The experiment on, the owner key and a backend that has cloudHost.ts.
  on(): boolean;
  // The backend takes a size.
  sizes(): boolean;
  // The backend moves it to the release this Mac runs.
  releases(): boolean;
  // The backend keeps a Sprites key, and moves it.
  sprites(): boolean;
  call(kind: 'action' | 'query' | 'mutation', fn: string, args: Record<string, unknown>): Promise<unknown>;
  fly: FlyConnect;
  runnerId: string;
  url: string;
  // The release this runner is, which the cloud one installs.
  commit(): string | undefined;
  setSealKey(): Promise<void>;
  logins: { emails(): string[]; on(runnerId: string): boolean; want(runnerId: string): void; forget(runnerId: string): void };
  // cloudRunner.changed, to the app and to threads waiting for it.
  changed(state: CloudRunnerState): void;
  // What to enter on GitHub so Cloud can fetch a repo (cloud-starts.ts).
  code(): { code: string; url: string } | undefined;
  // How signing Cloud in to Codex is going (cloud-codex.ts).
  codex(runnerId: string | undefined): CloudCodexState | undefined;
  clock: Clock;
  fetch?: typeof fetch;
};

const LOOK_MS = 3000;
// One waiting to be moved does so once it's asleep, which can be hours.
const WAITING_LOOK_MS = 20_000;
// The backend changes its release about once a day, so what's offered needn't be to the minute.
const OFFER_MS = 60 * 60_000;
// Between tries at asking the backend what it has.
const ASK_AGAIN_MS = 2000;
// Fly still has a login to their whole account.
const SIGN_IN_LEFT = "Fly didn't end the sign-in, so remove it in your Fly account's tokens.";
const sentences = (...said: (string | false | undefined)[]) => said.filter(Boolean).join(' ');
const bad = (message: string) => new RpcError(ErrorCode.badParams, message);
const attempt = () => crypto.randomBytes(16).toString('hex');
// It never said whether it has the keys.
class NotKnown extends LeftOnFly {}

type Cli = (args: string[], input?: string) => Promise<string>;

function convexCli(home: string, cwd: string): Cli {
  // Read once, so both calls go to the same deployment.
  const admin = readConvexAdmin(home);
  return (args, input = '') => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CONVEX_BIN, ...args, ...(args[0] === 'run' ? prodArgs(admin) : [])], { cwd, env: convexEnv(admin), stdio: ['pipe', 'pipe', 'ignore'], timeout: 60_000 });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (s: string) => (out += s));
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error("Couldn't get your backend ready to keep the Fly key. Check this Mac can deploy to it."))));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/**
 * BOX_SEAL_KEY, for a deployment without one: made here, given over stdin and
 * kept nowhere on this machine. The deployment this Mac deploys to is asked
 * who it is first: replacing another's key would lose everything it sealed.
 */
export async function setSealKey(home: string, url: string, cli?: Cli): Promise<void> {
  const cwd = convexScratchDir();
  try {
    const run = cli ?? convexCli(home, cwd);
    const at = JSON.parse(await run(['run', 'cloudHost:sealing', '{}'])) as { url: string; canSeal: boolean };
    if (at.url.replace(/\/$/, '') !== url.replace(/\/$/, '')) throw new Error("This Mac deploys to a different backend from the one it syncs with, so it can't set up a cloud runner.");
    if (!at.canSeal) await run(['env', 'set', 'BOX_SEAL_KEY'], crypto.randomBytes(32).toString('base64'));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

export class CloudRunner {
  private deps: CloudRunnerDeps;
  // Keys being made and stored, for a new one or the one that's there.
  private making?: Promise<unknown>;
  private allowing?: Allow;
  private said = '';
  private timer?: TimerHandle;
  private offers?: TimerHandle;
  private offersOver = false;
  // The last release seen on the public main, which it stays on.
  private onMain?: string;
  private stopped = false;
  constructor(deps: CloudRunnerDeps) {
    this.deps = deps;
  }

  private mustBeOn(): void {
    if (!this.deps.on()) throw new RpcError(ErrorCode.notAllowed, "A cloud runner is set up from the main Mac, with its experiment on and your backend up to date.");
  }

  private async cloud(): Promise<{ canSeal: boolean; full: boolean; runner?: Cloud }> {
    return (await this.deps.call('query', 'cloudHost:cloud', {})) as { canSeal: boolean; full: boolean; runner?: Cloud };
  }

  async state(): Promise<CloudRunnerState> {
    this.mustBeOn();
    const { runner } = await this.cloud();
    const { logins } = this.deps;
    // It never got as far as having logins to keep: the next one is asked about them again.
    if (runner?.state === 'failed' && logins.on(runner.runnerId)) logins.forget(runner.runnerId);
    const github = this.deps.code();
    const codex = this.deps.codex(runner?.runnerId);
    const state = {
      // An approval for the one that's there isn't the sign-in of a new one, which asks who pays.
      fly: this.allowing && this.allowing.step !== 'failed' ? { step: 'idle' as const } : this.deps.fly.state(), ...(runner ? { runner } : {}), ...(this.deps.sizes() ? { sizes: true as const } : {}),
      ...(this.deps.sprites() ? { canAllow: true as const } : {}), ...(this.allowing ? { allow: this.allowing } : {}), logins: logins.emails(), sharing: Boolean(runner && logins.on(runner.runnerId)), ...(github ? { github } : {}), ...(codex ? { codex } : {}),
    };
    // Being made, updated or deleted, which the backend does by itself.
    if (runner && (runner.updating || (runner.state !== 'ready' && runner.state !== 'failed'))) this.again();
    else if (runner?.move?.step === 'waiting') this.again(WAITING_LOOK_MS);
    const said = JSON.stringify(state);
    if (said !== this.said) {
      this.said = said;
      this.deps.changed(state);
    }
    return state;
  }

  /** Something may have changed: said to the app if it has. */
  look(): void {
    if (!this.stopped && this.deps.on()) void this.state().catch(() => this.again());
  }

  private again(ms = LOOK_MS): void {
    if (this.stopped) return;
    this.timer?.cancel();
    this.timer = this.deps.clock.setTimeout(() => this.look(), ms);
  }

  /** This release has shown it stays up: Cloud is offered it, and again each hour, as it may be made or the backend updated since. */
  startOffers(): void {
    if (this.offersOver) return;
    this.offers = this.deps.clock.setTimeout(() => this.startOffers(), OFFER_MS);
    // Tried again within the hour, whatever went wrong.
    void this.offer().catch(() => {});
  }

  /** Another runner has taken over: what this Mac runs is its to say. */
  stopOffers(): void {
    this.offersOver = true;
    this.offers?.cancel();
  }

  /**
   * The release this Mac runs, for the backend to move Cloud to while it's
   * asleep: only one that's on the public main. Said even when Cloud is on it,
   * as another offered before may still be waiting there.
   */
  async offer(): Promise<void> {
    const commit = this.deps.commit();
    if (!commit || !this.deps.on() || !this.deps.releases()) return;
    const { runner } = await this.cloud();
    if (runner?.state !== 'ready') return;
    if (runner.commit !== commit && this.onMain !== commit) {
      // Not only that GitHub has it: it gives out a fork's commits under this repo's name too.
      const r = await (this.deps.fetch ?? fetch)(`https://api.github.com/repos/mikecann/threadbear/compare/${commit}...main?per_page=1&page=2`, { signal: AbortSignal.timeout(20_000) });
      const { status } = r.ok ? ((await r.json()) as { status?: unknown }) : {};
      if (status !== 'ahead' && status !== 'identical') return;
      this.onMain = commit;
    }
    if (!this.offersOver) await this.deps.call('mutation', 'cloudHost:offerRelease', { commit });
  }

  /** The page on fly.io to open. */
  async connect(): Promise<{ url: string }> {
    this.mustBeOn();
    this.allowing = undefined;
    return this.deps.fly.start();
  }

  async cancel(): Promise<{ flySignedOut: boolean }> {
    this.mustBeOn();
    this.allowing = undefined;
    return { flySignedOut: await this.deps.fly.cancel() };
  }

  /**
   * The page on fly.io to approve new keys for the Cloud that's there on: its
   * app's, and one for its threads' Sprites. Nothing else is asked: it's the
   * organization Cloud is in.
   */
  async allow(): Promise<{ url: string }> {
    this.mustBeOn();
    if (!this.deps.sprites()) throw bad('Your backend has to update before Cloud can do this. Try again later.');
    if (this.making) throw bad('It is being done already.');
    const { runner } = await this.cloud();
    if (runner?.state !== 'ready') throw bad("Cloud isn't set up, so there's nothing to allow yet.");
    const { url } = await this.deps.fly.start();
    this.allowing = { step: 'signIn', url };
    this.look();
    return { url };
  }

  /** The Fly sign-in has moved on (fly-connect.ts). */
  flyChanged(): void {
    const fly = this.deps.fly.state();
    const now = this.allowing;
    if (now?.step === 'signIn' && fly.step === 'choose') this.making = this.finishAllow();
    // It can go on to say that Fly still has the sign-in.
    else if (fly.step === 'failed' && (now?.step === 'signIn' || (now?.step === 'failed' && fly.message.startsWith(now.message)))) this.allowing = { step: 'failed', message: fly.message };
    this.look();
  }

  private async finishAllow(): Promise<void> {
    const mine: Allow = { step: 'working' };
    this.allowing = mine;
    let after: Allow | undefined;
    let left: string | undefined;
    let turn: Turn | undefined;
    try {
      const { runner } = await this.cloud();
      const { runnerId, url, fly } = this.deps;
      if (!runner) throw new Error('Cloud has gone.');
      // The app it's in, whichever Mac made that.
      const org = await fly.orgOf(runner.app);
      if (!org) throw new Error(`That Fly account can't reach ${runner.org}, where Cloud is. Allow it again with the account you set Cloud up with.`);
      // One approval at a time, whichever process of whichever Mac it's from: each ends keys the others would be storing.
      turn = { runnerId: runner.runnerId, app: runner.app, attempt: attempt() };
      await this.deps.call('mutation', 'cloudHost:keysTurn', turn);
      const made = await fly.createApp(org, runnerId, url, { prefix: spritesPrefix(runner.runnerId), renew: runner.app });
      const stored = await this.store(made, turn, false, 'cloudHost:renewCloudKeys', { runnerId: runner.runnerId, attempt: turn.attempt });
      left = stored.left;
      const problem = made.spritesProblem ?? stored.problem;
      const message = sentences(problem, stored.left, !made.revoked && SIGN_IN_LEFT);
      if (message) after = { step: 'failed', message: problem ? message : `It's allowed. ${message}` };
    } catch (e) {
      if (e instanceof LeftOnFly) left = e.left;
      const ended = await this.deps.fly.cancel().catch(() => false);
      after = { step: 'failed', message: sentences(e instanceof Error ? e.message : "It couldn't be allowed. Try again.", !ended && SIGN_IN_LEFT) };
    } finally {
      // Without this it's ten minutes before another can be.
      if (turn) await this.deps.call('mutation', 'cloudHost:keysTurn', { ...turn, done: true }).catch(() => {});
      this.making = undefined;
      if (this.allowing === mine) this.allowing = after;
      // They've put it away meanwhile, but only they can remove what Fly still has.
      else if (left && !this.allowing) this.allowing = { step: 'failed', message: left };
      this.look();
    }
  }

  // The keys go to the backend, or are ended. `fresh`: they're a new Cloud's,
  // which has no turn of its own. `problem`: why it kept the app's and not the
  // Sprites one. `left`: what Fly didn't end.
  private async store(made: FlyApp, turn: Turn, fresh: boolean, fn: string, args: Record<string, unknown>): Promise<{ problem?: string; left?: string }> {
    const ours = made.sprites?.root;
    const begun = this.deps.clock.now();
    let problem: string | undefined;
    try {
      const answer = await this.deps.call('action', fn, { app: made.app, flyKey: made.key, keyExpiresAt: made.keyExpiresAt, ...(made.sprites ? { sprites: made.sprites } : {}), ...args });
      if (typeof answer === 'string') problem = answer;
    } catch (e) {
      // An answer that never came isn't a no, so it's asked which it has. With
      // the turn given up nothing is stored after that. A new one's call has to be over first.
      const lost = mayHaveArrived(e);
      if (fresh && lost) await this.wait(begun + KEEP_MS - this.deps.clock.now());
      const why = lost || !(e instanceof Error) ? "Your backend didn't answer." : e.message;
      const has = await this.keysTurn(turn, true).catch(() => undefined);
      if (!has) {
        throw new NotKnown(sentences(why, fresh ? 'It may be setting up Cloud all the same: look here again in a few minutes.' : "It couldn't be asked whether it has the new keys, so none of them were ended on Fly. Allow it again in 10 minutes."), made.left);
      }
      if (!(fresh && has.there) && !(ours && has.root === ours)) throw new LeftOnFly(why, await made.settle());
      if (ours && has.root !== ours) problem = "The Sprites key wasn't kept, and your backend's answer saying why was lost. Allow it again.";
    }
    const left = await made.settle(problem || !ours ? undefined : async () => (await this.keysTurn(turn, fresh)).root === ours);
    return { ...(problem ? { problem } : {}), ...(left ? { left } : {}) };
  }

  // Which keys the backend has now, asked a few times. It's still this
  // approval's turn if it answers, unless it's `over`.
  private async keysTurn(turn: Turn, over: boolean): Promise<{ there: boolean; root?: string }> {
    for (let n = 1; ; n++) {
      try {
        return (await this.deps.call('mutation', 'cloudHost:keysTurn', { ...turn, ...(over ? { done: true } : {}) })) as { there: boolean; root?: string };
      } catch (e) {
        if (n === 3 || (e as { data?: { kind?: unknown } }).data?.kind === 'conflict') throw e;
      }
      await this.wait(n * ASK_AGAIN_MS);
    }
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => void this.deps.clock.setTimeout(resolve, ms));
  }

  /** Has it moved to another region, once it's asleep. No `to`: it needn't be any more. */
  async move(to?: string): Promise<{ changed: boolean }> {
    this.mustBeOn();
    if (!this.deps.sprites()) throw bad('Your backend has to update before Cloud can move. Try again later.');
    const { runner } = await this.cloud();
    if (!runner) throw bad("Cloud isn't set up.");
    const changed = (await this.deps.call('mutation', 'cloudHost:moveCloud', { runnerId: runner.runnerId, ...(to ? { to } : {}) })) === true;
    this.look();
    return { changed };
  }

  /** How many of its threads have a Sprite of their own, to say before it's deleted. */
  async sprites(): Promise<{ count: number }> {
    this.mustBeOn();
    const { runner } = await this.cloud();
    if (!runner?.sprites || !this.deps.sprites()) return { count: 0 };
    const got = (await this.deps.call('action', 'cloudHost:cloudSprites', { runnerId: runner.runnerId })) as { names: string[] } | null;
    return { count: got?.names.length ?? 0 };
  }

  /** The runner is stopping: a Fly sign-in part way through is ended rather than left live, and keys being made are stored or ended, without holding the stop up for long. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.timer?.cancel();
    this.stopOffers();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all([this.deps.fly.cancel(), this.making?.catch(() => {})]), new Promise((resolve) => (timer = setTimeout(resolve, 5_000)))]);
    clearTimeout(timer);
  }

  /** Makes it, paid for by that organization. `flySignedOut` false: Fly still has the sign-in used, to remove there. */
  async create(orgId: string, shareLogins = false, size: unknown = 'small'): Promise<{ flySignedOut: boolean }> {
    this.mustBeOn();
    if (!SIZES.includes(size)) throw bad('A cloud runner is small, medium or large.');
    // An older backend would turn it down only after the Fly sign-in was spent.
    if (size !== 'small' && !this.deps.sizes()) throw bad('Your backend can only make a small one until it updates. Choose Small, or try again later.');
    if (this.making) throw bad('It is being set up already.');
    const going = this.setUp(orgId, shareLogins, size);
    this.making = going;
    try {
      return await going;
    } finally {
      this.making = undefined;
      this.look();
    }
  }

  private async setUp(orgId: string, shareLogins: boolean, size: unknown): Promise<{ flySignedOut: boolean }> {
    // Whatever can be known to fail is asked first: the Fly sign-in is spent on making the key.
    const { canSeal, full, runner } = await this.cloud();
    if (runner && runner.state !== 'failed') throw bad('There is a cloud runner already.');
    if (full) throw bad('You have as many other runners as there is room for. Remove one first (tb runner revoke).');
    if (!this.deps.url.startsWith('https://')) throw bad('A cloud runner needs a backend it can reach over https.');
    const commit = this.deps.commit();
    const there = commit && (await (this.deps.fetch ?? fetch)(`https://codeload.github.com/mikecann/threadbear/tar.gz/${commit}`, { method: 'HEAD', signal: AbortSignal.timeout(20_000) }).catch(() => undefined))?.ok;
    if (!there) throw bad("The cloud runner installs this Mac's release from GitHub, and it isn't there. Update Threadbear and try again.");
    if (!canSeal) await this.deps.setSealKey();
    const runnerId = 'cloud-' + crypto.randomBytes(4).toString('hex');
    const made = await this.deps.fly.createApp(orgId, this.deps.runnerId, this.deps.url, this.deps.sprites() ? { prefix: spritesPrefix(runnerId) } : {});
    if (runner) this.deps.logins.forget(runner.runnerId);
    if (shareLogins) this.deps.logins.want(runnerId);
    const stored = await this.store(made, { runnerId, app: made.app, attempt: attempt() }, true, 'cloudHost:setUpCloud', {
      org: made.org.name, region: made.region, commit, ...(size === 'small' ? {} : { size }),
      runnerId, name: 'Cloud', ownerRunnerId: this.deps.runnerId,
    }).catch((e: unknown) => {
      if (!(e instanceof NotKnown)) this.deps.logins.forget(runnerId);
      // The only word they'd get that the sign-in is still there.
      throw made.revoked ? e : new Error(sentences((e as Error).message, SIGN_IN_LEFT));
    });
    // Cloud is made all the same, and it can be allowed later.
    const message = sentences(made.spritesProblem ?? stored.problem, stored.left);
    this.allowing = message ? { step: 'failed', message } : undefined;
    return { flySignedOut: made.revoked };
  }

  /** `gone`: they say they've deleted its app on fly.io themselves, as Fly won't take its key any more. */
  async remove(runnerId: string, gone = false): Promise<Record<string, never>> {
    // With the experiment off too: one that's there is being paid for.
    if (!(await this.deps.call('mutation', 'cloudHost:removeCloud', { runnerId, ...(gone ? { gone: true } : {}) }))) throw bad('That cloud runner has gone already.');
    this.deps.logins.forget(runnerId);
    // An approval was for that one.
    if (this.allowing) {
      this.allowing = undefined;
      void this.deps.fly.cancel().catch(() => {});
    }
    this.look();
    return {};
  }
}
