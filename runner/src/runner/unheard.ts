// What a thread's Claude wasn't given because its Sprite (cloud-sprites.ts)
// couldn't be reached. A CLI on this machine has a message as soon as it's
// sent; one in a Sprite may lose the connection with some on the way, or never
// be started. The turn fails, the thread waits for its Sprite and carries on by
// itself (net-wait.ts), and what's kept here goes with whatever is sent next.
//
// Never lost, and said twice only with words to that effect. That Claude's input
// took a message isn't enough for it to have been read, so only Claude saying it
// started on it, or the model's own output, is. A command (/compact, a skill)
// can't go with words, so it goes again by itself, or the thread says it wasn't
// run.
// Each method's `this` is the Runner.
import type { Runner, ThreadState } from '../runner.ts';
import type { RunnerPart } from './part.ts';
import type { ImageRef } from '../protocol.ts';
import type { UserInput } from '../adapters/types.ts';
import { cutOut, type UnheardMessage } from '../store.ts';
import { lowerMode } from '../access.ts';
import { ceilingMode } from './ceiling.ts';
import { isCarryOn } from './carry-on.ts';
import { oneLine } from './messages.ts';

export const unheardPart = {
  // A turn failing as its Sprite went, `untaken` the messages its Claude's input
  // isn't known to have taken. Written down before the turn ends.
  noteUnheard(this: Runner, st: ThreadState, untaken: string[]): void {
    const { rec, rt } = st;
    const { turn } = rt;
    if (!turn || turn.local) return;
    // One sent into a turn waits in the CLI till its next step.
    const heard = (id: string) => turn.startedMessages?.has(id) || (turn.modelOutput && (id === turn.turnId || (!turn.deliveryKnown && !untaken.includes(id))));
    // What the turn's own message brought along went, or didn't, with it.
    const brought = heard(turn.turnId) ? new Set(turn.unheardBrought) : undefined;
    const kept = (rec.unheard ?? []).filter((u) => !brought?.has(u.seq));
    for (const [id, seq] of turn.inputs ?? []) {
      if (heard(id)) continue;
      if (id === turn.noticeCarrier) this.putBackNotice(st);
      if (id === turn.mailCarrier) this.putBackMail(st);
      const e = this.store.log(rec.id).read(seq, seq)[0];
      if (e?.type !== 'user.message' || isCarryOn(e) || kept.some((k) => k.seq === seq)) continue;
      if (this.commandPlan(st, e.text) && !untaken.includes(id)) {
        this.sayNotRun(st, e.text);
        continue;
      }
      const ceiling = turn.ceilings?.get(id);
      kept.push({ seq, ...(ceiling !== undefined ? { ceiling } : {}), ...(turn.outside ? { outside: turn.outside } : {}) });
    }
    // Nor has the session it went to heard of the thread so far: the next is told.
    if (turn.handoff && !heard(turn.turnId)) rec.handoff ??= turn.handoff;
    turn.unheardBrought = undefined;
    if (kept.length) rec.unheard = kept;
    else delete rec.unheard;
    this.markDirty(st);
  },

  sayNotRun(this: Runner, st: ThreadState, text: string): void {
    this.emit(st, { type: 'system.note', text: `This thread's Sprite was out of reach, and nothing says ${oneLine(text, 60)} was run. Send it again if you still want it.` });
  },

  // A command that never got there, to be sent again by itself. Not with
  // anything else waiting, which came after it or before.
  takeUnheardCommand(this: Runner, st: ThreadState): { text: string; images: ImageRef[] } | undefined {
    const { rec } = st;
    const [u, ...more] = rec.unheard ?? [];
    if (!u || more.length) return undefined;
    const e = this.store.log(rec.id).read(u.seq, u.seq)[0];
    if (e?.type !== 'user.message' || cutOut(rec, u.seq) || !this.commandPlan(st, e.text)) return undefined;
    delete rec.unheard;
    this.markDirty(st);
    return { text: e.text, images: e.images ?? [] };
  },

  // The next message, with what wasn't heard in front of it, wherever the thread works by now.
  withUnheard(this: Runner, st: ThreadState, input: UserInput): UserInput {
    const { rec, rt } = st;
    if (!rec.unheard?.length || this.commandPlan(st, input.text)) return input;
    const missed: { text: string; images: ImageRef[] }[] = [];
    const brought: UnheardMessage[] = [];
    for (const u of rec.unheard) {
      const e = this.store.log(rec.id).read(u.seq, u.seq)[0];
      if (e?.type !== 'user.message' || cutOut(rec, u.seq) || rec.interruptedMessages?.includes(u.seq)) continue;
      if (this.commandPlan(st, e.text)) {
        this.sayNotRun(st, e.text);
        continue;
      }
      // The thread has more access now than what it was written with allows.
      if (!this.underCeiling(st, u.ceiling)) {
        this.withholdMessage(st, { text: e.text, ...(e.origin ? { origin: e.origin } : {}), seq: u.seq });
        continue;
      }
      // An agent over MCP's, which may not go into it any more (runner/outside.ts).
      const shut = this.agentShut(st, { text: e.text, outside: u.outside });
      if (shut) {
        this.dropShut(st, { text: e.text, seq: u.seq }, shut);
        continue;
      }
      brought.push(u);
      missed.push({ text: this.forAgent(e), images: e.images ?? [] });
      if (u.outside) this.markOutside(st, u.outside, rt.turn?.turnId);
      if (u.ceiling === undefined || !rt.turn) continue;
      const before = rt.turn.mergedCeilings?.get(rt.turn.turnId);
      (rt.turn.mergedCeilings ??= new Map()).set(rt.turn.turnId, before ? lowerMode(before, ceilingMode(u.ceiling)) : ceilingMode(u.ceiling));
      this.noteTurnCeiling(st, u.ceiling);
    }
    if (brought.length) rec.unheard = brought;
    else delete rec.unheard;
    this.markDirty(st);
    if (!missed.length) return input;
    if (rt.turn) rt.turn.unheardBrought = brought.map((u) => u.seq);
    const said = missed.map((m) => `${m.text}${m.images.length ? `\n[with ${m.images.length === 1 ? 'a picture' : `${m.images.length} pictures`}, after any of this message's own]` : ''}`);
    return {
      ...input,
      text: `[Threadbear] ${this.inSprite(rec) ? 'Your Sprite was' : 'Sprites were'} out of reach, so ${missed.length === 1 ? 'this earlier message' : 'these earlier messages'} may not have got to you. If you did get ${missed.length === 1 ? 'it' : 'any of them'}, don't act on it twice:\n\n${said.join('\n\n')}\n\n[Threadbear] And now:\n\n${input.text}`,
      images: [...input.images, ...missed.flatMap((m) => m.images)],
    };
  },

  // The agent is at work on the message that brought them, so it has them.
  heardUnheard(this: Runner, st: ThreadState): void {
    const brought = st.rt.turn?.unheardBrought;
    if (!brought) return;
    st.rt.turn!.unheardBrought = undefined;
    st.rec.unheard = st.rec.unheard?.filter((u) => !brought.includes(u.seq));
    if (!st.rec.unheard?.length) delete st.rec.unheard;
    this.markDirty(st);
  },
};

export type UnheardPart = RunnerPart<typeof unheardPart>;
