// What the app asks of the owner's cloud runner (docs/protocol/connection.md,
// docs/protocol/cloud-start.md): the user's alone. rpc-gate.ts keeps threads
// out, and this keeps out the runner's own jobs (a schedule's check, a
// button's command), as a thread can write those: they could read a sign-in's
// code, or put their own in its place.
import type { CloudCodex } from './cloud-codex.ts';
import type { CloudRunner } from './cloud-runner.ts';
import type { CloudStarts } from './cloud-starts.ts';
import { ErrorCode, RpcError } from './protocol.ts';
import type { RpcServerOptions } from './rpc.ts';

type Methods = NonNullable<RpcServerOptions['methods']>;
type Runs = {
  runner: Pick<CloudRunner, 'state' | 'connect' | 'cancel' | 'create' | 'allow' | 'move' | 'sprites' | 'remove'>;
  codex: Pick<CloudCodex, 'start' | 'cancel'>;
  starts: Pick<CloudStarts, 'act'>;
};

export function cloudMethods({ runner, codex, starts }: Runs): Methods {
  const all: Methods = {
    'threads.cloudStart': (p) => starts.act(String(p.threadId ?? ''), String(p.action ?? ''), typeof p.email === 'string' ? p.email : undefined),
    'cloudRunner.state': () => runner.state(),
    'cloudRunner.connect': () => runner.connect(),
    'cloudRunner.cancel': () => runner.cancel(),
    'cloudRunner.create': (p) => runner.create(String(p.orgId ?? ''), p.shareLogins === true, p.size),
    'cloudRunner.allow': () => runner.allow(),
    'cloudRunner.move': (p) => runner.move(typeof p.to === 'string' ? p.to : undefined),
    'cloudRunner.sprites': () => runner.sprites(),
    'cloudRunner.remove': (p) => runner.remove(String(p.runnerId ?? ''), p.gone === true),
    'cloudRunner.codex': async (p) => {
      if (p.action !== 'start' && p.action !== 'cancel') throw new RpcError(ErrorCode.badParams, 'action is start or cancel');
      await codex[p.action]();
      return {};
    },
  };
  return Object.fromEntries(Object.entries(all).map(([name, run]): [string, Methods[string]] => [name, (p, by) => {
    if (by?.user !== true) throw new RpcError(ErrorCode.notAllowed, "Cloud, the user's own cloud runner, is theirs to set up, sign in and start threads on, from the app or a terminal of their own.");
    return run(p, by);
  }]));
}
