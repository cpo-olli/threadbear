// The login a thread in its own Sprite (cloud-sprites.ts) runs on. Its Claude
// saying that login is out of room or signed out is only the Sprite's word, as
// the repo's code can write to that pipe: believed, one hostile thread could
// take every login away from the rest, or have the next one's token brought
// to it. So neither that nor any reading it gives of a login's room is kept.
// This machine looks for itself: with the login's own sign-in where it has
// one, else by sending a few words on its year-long token with a Claude Code
// of its own. Only what it learns so moves the thread.
// Each method's `this` is the Runner.
import type { Runner, ThreadState } from '../runner.ts';
import type { RunnerPart } from './part.ts';
import type { LoginTry } from '../adapters/types.ts';
import { stoppedOutOfNote } from '../place-notes.ts';
import { limitWhy, nextLogin } from '../pools.ts';
import type { Account } from '../protocol.ts';
import { refusalHoldMs } from '../sign-in-state.ts';
import type { ThreadRecord } from '../store.ts';
import { CARRY_ON_MOVED, CARRY_ON_NOT_OUT, CARRY_ON_SIGNED_OUT } from './carry-on.ts';
import { exhaustedModelWindow, modelLoginOk, viewForModel, worksInSprite } from './models.ts';
import { claudeModelLimit } from './pools.ts';

// A login is tried once in this long on each model, whoever asks, so a
// hostile Sprite that says it's out over and over spends next to nothing.
const TRY_AGAIN_MS = 10 * 60_000;

export const spriteLoginsPart = {
  // Those of these logins a thread can run on where it works, or will.
  loginsFor(this: Runner, rec: ThreadRecord, accounts: Account[]): Account[] {
    return this.inSprite(rec) && !this.sprites?.goesHere(rec.cwd) ? accounts.filter(worksInSprite) : accounts;
  },

  // A turn in a Sprite failed as its Claude said the login it's on is out of
  // room, or signed out. `turnId`: that turn, when it was a limit.
  onSpriteLogin(this: Runner, st: ThreadState, turnId?: string): void {
    const { rec, rt } = st;
    const id = rt.sessionAccountId ?? rec.accountId;
    // The model the turn ran on, which is what ran out: the next may be on
    // another (modelFallback). As sent from here, never what its Claude says.
    const model = (rt.ranWith ? rt.ranWith.model : rec.model) ?? this.accounts.get(id)?.defaultModel;
    // Moved off it meanwhile: it's that login's news, and not to be believed.
    if (id !== rec.accountId) return;
    if (turnId) {
      rec.limitHitTurn = turnId;
      delete rec.limitHitKind;
      this.markDirty(st);
    }
    // Whatever goes next, it goes without this. Only a turn: a note or a card answered meanwhile changes nothing.
    const after = rec.lastTurnCompletedSeq;
    const over = () => rt.deleted || rt.turn || rec.queue.length > 0 || rec.accountId !== id || rec.lastTurnCompletedSeq !== after || this.bucket(rec) !== 'inbox';
    if (over()) return;
    if (this.spriteLoginOut(st, model)) return this.leaveSpriteLogin(st, model);
    this.loginLooks++;
    void (async () => {
      await this.limitRecheck?.readNow(id);
      const gone = () => this.stopping || over();
      if (gone()) return;
      const works = this.spriteLoginOut(st, model) ? undefined : await this.tryLogin(st.rec.accountId, model);
      if (gone()) return;
      if (this.spriteLoginOut(st, model)) this.leaveSpriteLogin(st, model);
      else this.staySpriteLogin(st, turnId !== undefined, works === true);
    })().catch((e: unknown) => this.log.error('could not look at the login of a thread in a Sprite', { threadId: rec.id, error: String(e) })).finally(() => this.loginLooks--);
  },

  // Whether a login gets an answer from here, on this model.
  // Refused, it's noted as a turn on this machine would have it.
  tryLogin(this: Runner, accountId: string, model: string | undefined): Promise<boolean | undefined> {
    const own = this.usableAccounts().find((a) => a.id === accountId);
    if (!own) return Promise.resolve(undefined);
    const key = `${own.id} ${model ?? ''}`;
    const last = this.loginTries.get(key);
    if (last && this.clock.now() - last.at < TRY_AGAIN_MS) return last.works;
    const works = (async () => {
      const said = await this.adapters.claude.tryLogin?.(own, model).catch(() => undefined);
      if (said && !said.answered) this.noteTried(own, model, said);
      return said?.answered;
    })();
    this.loginTries.set(key, { at: this.clock.now(), works });
    return works;
  },

  noteTried(this: Runner, account: Account, model: string | undefined, { errorKind, error, limits }: Extract<LoginTry, { answered: false }>): void {
    const { id } = account;
    if (errorKind === 'auth') {
      this.signIn?.noteRefused(id, refusalHoldMs(error));
      return;
    }
    if (limits) this.usage?.record(id, { windows: this.holdClaudeModelWindows(id, limits.windows), ...(limits.blocked !== undefined ? { blocked: limits.blocked } : {}), ...(limits.blockedUntil !== undefined ? { blockedUntil: limits.blockedUntil } : {}) });
    const now = this.usableAccounts().find((a) => a.id === id) ?? account;
    const only = claudeModelLimit(now, model, this.clock.now(), error);
    if (only) this.recordClaudeModelDry(id, only);
    else this.markRanDry(now, error);
  },

  // By what this machine knows itself.
  spriteLoginOut(this: Runner, st: ThreadState, model: string | undefined): boolean {
    const own = this.usableAccounts().find((a) => a.id === st.rec.accountId);
    if (!own) return true;
    const now = this.clock.now();
    return !modelLoginOk(own, model) || Boolean(model && exhaustedModelWindow(own, model, now));
  },

  // It is out: on to another of its pool's, or to wait for one.
  leaveSpriteLogin(this: Runner, st: ThreadState, model: string | undefined): void {
    const { rec } = st;
    if (this.leaveForKept(st)) return;
    const now = this.clock.now();
    const accounts = this.usableAccounts();
    const own = accounts.find((a) => a.id === rec.accountId);
    const window = own && model ? exhaustedModelWindow(own, model, now) : undefined;
    const pool = this.poolById(rec.poolId);
    // With another model allowed, the same login may do.
    const fallback = window !== undefined && this.allowsModelFallback(rec);
    const next = pool && nextLogin(pool, this.modelViews(rec, this.poolTurnAccounts(rec, pool, accounts), now), fallback ? { ...rec, accountId: '' } : rec, now, (id) => this.dryUntil(id));
    if (next && !('waitUntil' in next)) {
      const why = !own ? `${rec.accountId} isn't available here` : own.signedOut ? `${own.title} is signed out` : `${own.title} ${limitWhy(viewForModel(own, model), now)}`;
      this.moveLogin(st, accounts.find((a) => a.id === next.accountId)!, why, own && this.heldRanOut(own, rec));
      this.carryOn(st, own?.signedOut ? CARRY_ON_SIGNED_OUT : CARRY_ON_MOVED);
    } else if (!own || own.signedOut || own.planEnded) {
      // Signing in is the owner's to do, as the login's row says.
    } else if (rec.carryOnAtReset === false) this.stoppedAtLimit(st, own, model, '', window);
    else if (pool) this.startWait(st, this.poolRoomWait(rec, pool, accounts, now, window !== undefined && !fallback), `Every login in ${pool.title} that a Sprite can use is out of room.`);
    else this.waitForOwnLogin(st, 'hit its usage limit.', '', window);
  },

  // Nothing here says so. It `works` when tried from here: the turn carries
  // on, once. Otherwise it stops, and which login it's on is the owner's to
  // change.
  staySpriteLogin(this: Runner, st: ThreadState, limit: boolean, works: boolean): void {
    const { rec, rt } = st;
    const title = this.accounts.get(rec.accountId)?.title ?? rec.accountId;
    const said = `Claude in this thread's Sprite says ${title} is ${limit ? 'out of room' : 'signed out'}.`;
    if (works && !rt.loginNotOut) {
      rt.loginNotOut = true;
      delete rec.limitHitTurn;
      this.emit(st, { type: 'system.note', text: `${said} Cloud tried that login itself and it works, so the thread carries on.`, login: true });
      this.carryOn(st, CARRY_ON_NOT_OUT);
      return;
    }
    delete rt.loginNotOut;
    if (works) delete rec.limitHitTurn;
    const why = works ? 'It said so before too, and the login worked when Cloud tried it, so this thread has stopped. Something in its Sprite may be wrong.' : "Cloud couldn't confirm that itself, so it's still used for other threads, and this one stays on it.";
    const rest = `${why} It won't carry on by itself: pick another login for it, or send a message to try again.`;
    const text = limit && !works ? stoppedOutOfNote({ what: 'Claude', said: `${said} ${rest}`, on: { login: true, name: title } }, Intl.DateTimeFormat().resolvedOptions().timeZone) : `${said} ${rest}`;
    this.emit(st, { type: 'system.note', text, login: true });
  },
};

export type SpriteLoginsPart = RunnerPart<typeof spriteLoginsPart>;
