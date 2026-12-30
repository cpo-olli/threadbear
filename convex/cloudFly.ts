// Making, moving and deleting a personal cloud runner on Fly
// (docs/cloud-runner.md): one machine and one encrypted disk in an app with
// nothing else in it, but for a move's. Each looks at what's there first, so
// doing any again is safe. No Convex imports: cloudHost.ts's actions run these.
import { crashPolicy, matchesMachine, type CloudTarget } from './cloudControl';

const image = 'node:24-bookworm@sha256:2d5b39aa633d9bf2eab1c6fcff0d76f19f9780a26a51b2619f7c7c65abbacb3d';
export const CALL_MS = 20_000;

// All a machine is made with: put the release on the disk, then hand over to
// its own runner/scripts/fly-runner.sh, which can change with each release.
const boot = `set -euo pipefail
umask 077
mountpoint -q /data || { echo "Missing persistent disk"; exit 1; }
if [[ $EUID == 0 ]]; then
  chown node:node /data
  exec setpriv --reuid=node --regid=node --init-groups bash "$0"
fi
export HOME=/data
release="/data/release-$RUNNER_COMMIT"
if [[ ! -d "$release" ]]; then
  rm -rf /data/install.*
  staging=$(mktemp -d /data/install.XXXXXX)
  trap 'rm -rf -- "$staging"' EXIT
  curl -fsSL --retry 2 --max-time 120 "https://codeload.github.com/mikecann/threadbear/tar.gz/$RUNNER_COMMIT" |
    tar -xz --strip-components=1 -C "$staging"
  (cd "$staging/runner" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
  mv "$staging" "$release"
  trap - EXIT
fi
exec bash "$release/runner/scripts/fly-runner.sh"
`;
const bootStep = { files: [{ guest_path: '/boot-runner.sh', raw_value: btoa(boot) }], init: { cmd: ['bash', '/boot-runner.sh'] } };

/** The machine sizes offered, and what each is on Fly: shared CPUs take up to 2 GB each. The app says what they cost (desktop/core/src/cloud.rs). */
export const GUESTS = {
  small: { cpu_kind: 'shared', cpus: 2, memory_mb: 2048 },
  medium: { cpu_kind: 'shared', cpus: 4, memory_mb: 4096 },
  large: { cpu_kind: 'shared', cpus: 8, memory_mb: 8192 },
} as const;
export type HostSize = keyof typeof GUESTS;
// No size: one asked for before there was a choice, which was small.
export type HostSpec = { app: string; region: string; runnerId: string; url: string; commit: string; disk: string; size?: HostSize };
type Volume = { id: string; name: string; state: string; region?: string; encrypted: boolean; created_at?: string };
type Machine = { id: string; state: string; instance_id?: string; config?: { metadata?: Record<string, string>; env?: Record<string, string>; mounts?: { volume: string; path?: string }[]; guest?: object }; events?: { status?: string; timestamp?: number }[] };

/** Fly said no, by its status alone: its own words can quote what it was sent. */
export class FlyRefusal extends Error {
  // Asking again could go differently.
  passing: boolean;
  // It's the app's key Fly won't take.
  key: boolean;
  constructor(message: string, why: { passing?: boolean; key?: boolean } = {}) {
    super(message);
    this.passing = why.passing ?? false;
    this.key = why.key ?? false;
  }
}

/** Fly has no disk where its own should be. */
export class DiskGone extends FlyRefusal {}

function refusal(status: number): FlyRefusal {
  if (status === 401 || status === 403) return new FlyRefusal('Fly no longer accepts the key for this app. Connect Fly again.', { key: true });
  if (status === 402) return new FlyRefusal('Fly needs a way to pay for that organization.');
  // 404 for something being made: the app is so new that this part of Fly hasn't heard of it.
  return new FlyRefusal(`Fly answered ${status}.`, { passing: [404, 408, 409, 412, 429].includes(status) || status >= 500 });
}

const notAlone = () => new FlyRefusal("Its Fly app has something else in it, so it wasn't used.");

async function ask<T>(s: { app: string }, token: string, method: string, path: string, request: typeof fetch, body?: object): Promise<T | null> {
  const r = await request(`https://api.machines.dev/v1/apps/${s.app}${path}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(CALL_MS),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw refusal(r.status);
  return (await r.json().catch(() => ({}))) as T;
}

const LIVE = (m: { state: string }) => m.state !== 'destroyed' && m.state !== 'destroying';
// On its way to `stopped` (docs.fly.io/machines/machine-states).
const CHANGING = ['stopping', 'replacing', 'updating'];
// Off, and staying off until it's started: one made with skip_launch may not have got to `stopped`.
const OFF = ['stopped', 'created'];
// What a copy can be mounted as: still filling is fine (docs.fly.io/volumes/volume-states).
const MOUNTS = ['hydrating', 'created'];
const KEPT = (v: { state: string }) => !['destroyed', 'destroying', 'pending_destroy', 'scheduling_destroy'].includes(v.state);

// All a machine of its is, whenever it's made and wherever. The boot token is
// worth nothing once the runner has checked in, and a disk that has says so
// itself (fly-runner.sh), so only the first is given one.
const machineConfig = (s: HostSpec, volume: string, bootToken?: string) => ({
  image, guest: GUESTS[s.size ?? 'small'],
  metadata: { tb_runner: s.disk },
  mounts: [{ volume, path: '/data' }],
  ...bootStep,
  env: { RUNNER_ID: s.runnerId, SYNC_URL: s.url, RUNNER_COMMIT: s.commit, ...(bootToken ? { RUNNER_BOOT_TOKEN: bootToken } : {}), THREADBEAR_SENTRY: 'off' },
  // A crash after a take has no pending command to wake the runner.
  restart: crashPolicy, auto_destroy: false, services: [],
});

export async function provision(s: HostSpec, token: string, bootToken: string, request: typeof fetch = fetch): Promise<{ machineId: string }> {
  const listed = await ask<Machine[]>(s, token, 'GET', '/machines', request);
  const disks = await ask<Volume[]>(s, token, 'GET', '/volumes', request);
  // Not the same as an empty list: a disk could be there, so none is made until Fly knows the app.
  if (!listed || !disks) throw refusal(404);
  const machines = listed.filter(LIVE);
  const volumes = disks.filter(KEPT);
  if (machines.length > 1 || (machines.length && !volumes.length) || volumes.some((v) => v.name !== s.disk || !v.encrypted)) throw notAlone();
  const volume = volumes.find((v) => v.id === machines[0]?.config?.mounts?.[0]?.volume) ?? volumes[0] ?? await ask<Volume>(s, token, 'POST', '/volumes', request, { name: s.disk, region: s.region, size_gb: 10, encrypted: true, auto_backup_enabled: false });
  // No id: an answer cut short, so it's looked for next time.
  if (!volume?.id) throw refusal(404);
  if (machines[0]) {
    if (!matchesMachine(targetOf(s, machines[0].id), machines[0])) throw notAlone();
    await dropSpares(s, token, volume.id, request);
    return { machineId: machines[0].id };
  }
  const made = await ask<Machine>(s, token, 'POST', '/machines', request, {
    name: s.runnerId, region: s.region, config: machineConfig(s, volume.id, bootToken),
  });
  if (!made?.id) throw refusal(404);
  await dropSpares(s, token, volume.id, request);
  return { machineId: made.id };
}

const targetOf = (s: HostSpec, machineId: string): CloudTarget => ({ app: s.app, runnerId: s.runnerId, url: s.url, disk: s.disk, keyId: '', machineId });

// A disk whose making got lost, and wasn't listed yet when the next was
// asked for. If it can't look now, the try is had again: nothing would come
// back to it later, and it's billed.
async function dropSpares(s: { app: string; disk: string }, token: string, used: string, request: typeof fetch): Promise<void> {
  const volumes = await ask<Volume[]>(s, token, 'GET', '/volumes', request);
  if (!volumes) throw refusal(404);
  for (const v of volumes.filter((x) => KEPT(x) && x.name === s.disk && x.id !== used)) await ask(s, token, 'DELETE', `/volumes/${encodeURIComponent(v.id)}`, request);
}

/**
 * Puts the machine on a release, by the commit in its settings: its boot step
 * downloads that one if its disk hasn't got it. The disk isn't touched, and
 * the rest of its settings stay as Fly has them. `previous`: the release to
 * leave on the disk with it. Doing it again does only what's left to do.
 *
 * `start`: it's asleep, and wakes on that release. 'awake' if it wasn't, and
 * nothing was changed. Without `start` it's being put back: it ends up asleep,
 * whatever it was doing, and is changed even if it's on that commit already. An
 * earlier change whose answer was lost may still be on its way to Fly, and is
 * refused once the version it names has gone.
 */
export async function putOnRelease(g: CloudTarget, token: string, to: { commit: string; previous?: string; start: boolean }, request: typeof fetch = fetch): Promise<'done' | 'awake'> {
  const at = '/machines/' + encodeURIComponent(g.machineId);
  const m = await ask<Machine>(g, token, 'GET', at, request);
  if (!m) throw new FlyRefusal('Its machine has gone from Fly.');
  if (!matchesMachine(g, m)) throw notAlone();
  let asleep = m.state === 'stopped';
  const named = m.config!.env!.RUNNER_COMMIT === to.commit;
  if (named && CHANGING.includes(m.state)) throw refusal(409); // an earlier try's change, not done yet
  if (!named || !to.start) {
    if (to.start && !asleep) return 'awake';
    const { RUNNER_PREVIOUS: _previous, RUNNER_PUT_BACK: _putBack, ...env } = m.config!.env!;
    // Unlike last time's: Fly only says an update "potentially" makes a new version, so this one never leaves the settings as they were.
    const putBack = to.start ? undefined : (m.instance_id ?? String(Date.now()));
    const changed = await ask<Machine>(g, token, 'POST', at, request, {
      // Refused if anything else has changed it since that look.
      ...(m.instance_id ? { current_version: m.instance_id } : {}),
      skip_launch: true,
      config: { ...m.config, ...bootStep, env: { ...env, RUNNER_COMMIT: to.commit, ...(to.previous ? { RUNNER_PREVIOUS: to.previous } : {}), ...(putBack ? { RUNNER_PUT_BACK: putBack } : {}) } },
    });
    if (!changed) throw refusal(404);
    // Fly turns down a start while it's still changing over. `instance_id` is
    // `version`'s old name (docs.fly.io/machines/api/machines-resource).
    const version = changed.instance_id ? `&version=${encodeURIComponent(changed.instance_id)}&instance_id=${encodeURIComponent(changed.instance_id)}` : '';
    // However that goes, the change is made: the next try finds it, and only has it to start.
    const waited = await ask(g, token, 'GET', `${at}/wait?state=stopped&timeout=15${version}`, request).catch((e: unknown) => {
      throw e instanceof FlyRefusal ? new FlyRefusal(e.message, { passing: true, key: e.key }) : e;
    });
    if (!waited) throw refusal(404);
    asleep = true;
  }
  if (to.start && asleep && !(await ask(g, token, 'POST', at + '/start', request, {}))) throw refusal(404);
  return 'done';
}

/**
 * A move to region `to`, as far as it's got (cloudHostMachine.ts `moving`).
 * `machineId`: the one it had. `volume`: Fly's id for that one's disk. `disk`:
 * the name for the copy, not chosen until that machine has gone. `made`: the
 * new machine. `left`: disks earlier moves left, by name.
 */
export type Move = { machineId: string; to: string; volume?: string; disk?: string; made?: string; left?: string[] };
/** An event of its state machine. */
// eslint-disable-next-line mikecann-lint/prefer-kind-discriminant -- the state machines library names an event's field
export type Moved = { type: 'AWAKE' } | { type: 'ASLEEP'; volume: string } | { type: 'CLEARED' } | { type: 'MADE'; machineId: string };

/**
 * The next step of moving it, and what came of that; nothing, once the new
 * one has been started. Its disk is what counts, not its machine, so the old
 * machine is deleted before the disk is copied: nothing can write to a disk
 * no machine has, or start a machine that isn't there. Fly keeps the disk
 * when its machine goes (docs.fly.io/volumes/overview).
 */
export async function moveOnFly(s: HostSpec, token: string, m: Move, request: typeof fetch = fetch): Promise<Moved | undefined> {
  if (m.made) {
    const at = '/machines/' + encodeURIComponent(m.made);
    const now = await ask<Machine>(s, token, 'GET', at, request);
    if (!now) throw new FlyRefusal('The machine made for the move has gone from Fly.');
    if (now.config?.metadata?.tb_runner !== m.disk) throw notAlone();
    if (OFF.includes(now.state) && !(await ask(s, token, 'POST', at + '/start', request, {}))) throw refusal(404);
    return undefined;
  }
  if (m.disk) return { type: 'MADE', machineId: await makeThere(s, token, { region: m.to, disk: m.disk, volume: m.volume }, request) };
  const old = await machineOn(s, token, request);
  if (old && !OFF.includes(old.state)) {
    // Not the one it had, but one made on its way back from another move, which nothing here starts.
    if (old.id !== m.machineId) throw refusal(409);
    return { type: 'AWAKE' };
  }
  // Known before its machine goes, so the disk can always be found again.
  if (!m.volume) return { type: 'ASLEEP', volume: (await diskOf(s, token, old?.config?.mounts?.[0]?.volume, request)).id };
  await diskOf(s, token, m.volume, request);
  // One of a move that got nowhere can't come up beside this one's.
  for (const disk of m.left ?? []) if (disk !== s.disk && await dropMachines(s, token, disk, undefined, request) && await dropMachines(s, token, disk, undefined, request)) throw refusal(409);
  if (old) {
    const at = '/machines/' + encodeURIComponent(old.id);
    // Not by force: Fly turns this down if it has been started since that look.
    await ask(s, token, 'DELETE', at, request);
    await ask(s, token, 'GET', `${at}/wait?state=destroyed&timeout=15`, request).catch(() => {});
    if (await machineOn(s, token, request)) throw refusal(409);
  }
  return { type: 'CLEARED' };
}

// The machine on its disk, if there is one, from Fly's list of them all: a
// 404 for the one machine would say less.
async function machineOn(s: HostSpec, token: string, request: typeof fetch): Promise<Machine | undefined> {
  const listed = await ask<Machine[]>(s, token, 'GET', '/machines', request);
  if (!listed) throw refusal(404);
  const [m, another] = listed.filter((x) => x.state !== 'destroyed' && x.config?.metadata?.tb_runner === s.disk);
  if (another || (m && !matchesMachine(targetOf(s, m.id), m))) throw notAlone();
  if (m && (m.state === 'destroying' || CHANGING.includes(m.state))) throw refusal(409);
  return m;
}

// Its disk by Fly's id for it, or the only one by its name: Fly gives it a new id when it moves it to another host.
export async function diskOf(s: { app: string; disk: string }, token: string, id: string | undefined, request: typeof fetch = fetch): Promise<Volume> {
  const listed = await ask<Volume[]>(s, token, 'GET', '/volumes', request);
  if (!listed) throw refusal(404);
  const own = listed.filter((v) => KEPT(v) && v.name === s.disk);
  const disk = own.find((v) => v.id === id) ?? (own.length === 1 ? own[0] : undefined);
  if (!disk) throw new DiskGone("Its disk isn't where it should be on Fly.");
  return disk;
}

// Its disk copied to the other region and a machine made on that, not
// started: a request of this that Fly gets to late can't set one going.
async function makeThere(s: HostSpec, token: string, to: { region: string; disk: string; volume?: string }, request: typeof fetch): Promise<string> {
  // Nothing should have been made on the old disk since it was cleared.
  if (await machineOn(s, token, request)) throw refusal(409);
  const from = await diskOf(s, token, to.volume, request);
  const there: HostSpec = { ...s, region: to.region, disk: to.disk };
  let made = await machineOn(there, token, request);
  if (!made) {
    const listed = await ask<Volume[]>(s, token, 'GET', '/volumes', request);
    if (!listed) throw refusal(404);
    // Its size and encryption come with it. `compute`: put it where a machine this big fits.
    const disk = listed.find((v) => KEPT(v) && v.name === to.disk)
      ?? await ask<Volume>(s, token, 'POST', '/volumes', request, { name: to.disk, region: to.region, source_volume_id: from.id, require_unique_zone: false, auto_backup_enabled: false, compute: GUESTS[s.size ?? 'small'] });
    if (!disk?.id) throw refusal(404);
    if (!disk.encrypted) throw new FlyRefusal("Fly's copy of its disk isn't encrypted.");
    // Not until it can be mounted, or Fly turns the machine down as if for good: looked at again next time.
    if (!MOUNTS.includes(disk.state)) throw refusal(409);
    made = await ask<Machine>(s, token, 'POST', '/machines', request, { name: anotherName(there), region: to.region, skip_launch: true, config: machineConfig(there, disk.id) }) ?? undefined;
    if (!made?.id) throw refusal(404);
    await dropSpares(there, token, disk.id, request);
  }
  return made.id;
}

// Fly wants every machine in an app to have a name of its own.
const anotherName = (s: HostSpec, after = '') => [s.runnerId, s.disk.slice(3, 11), ...(after ? [after.slice(-8)] : [])].join('-');

/**
 * Has it on the disk that's its own again, asleep: which machine that is.
 * Every machine on `drop`, the disk it isn't to use, is deleted first, once
 * its own is known to be there. Nothing: Fly still lists one, which could be on.
 */
export async function backOnFly(s: HostSpec, token: string, m: { machineId: string; volume?: string; drop?: string }, request: typeof fetch = fetch): Promise<string | undefined> {
  if (!await machineOn(s, token, request)) await diskOf(s, token, m.volume, request);
  // Asked to go, then looked for again.
  if (m.drop && await dropMachines(s, token, m.drop, undefined, request) && await dropMachines(s, token, m.drop, undefined, request)) return undefined;
  const there = await machineOn(s, token, request);
  if (there) return there.id;
  const disk = await diskOf(s, token, m.volume, request);
  // Named for the one it takes over from, so there can only be one of it.
  const made = await ask<Machine>(s, token, 'POST', '/machines', request, { name: anotherName(s, m.machineId), region: disk.region ?? s.region, skip_launch: true, config: machineConfig(s, disk.id) });
  if (!made?.id) throw refusal(404);
  return made.id;
}

// How many there still were, by the disk they were made for. One Fly is still ending counts: it can be running.
async function dropMachines(s: { app: string }, token: string, disk: string, keep: string | undefined, request: typeof fetch): Promise<number> {
  const listed = await ask<Machine[]>(s, token, 'GET', '/machines', request);
  if (!listed) throw refusal(404);
  const there = listed.filter((m) => m.state !== 'destroyed' && m.id !== keep && m.config?.metadata?.tb_runner === disk);
  for (const m of there.filter(LIVE)) await ask(s, token, 'DELETE', `/machines/${encodeURIComponent(m.id)}?force=true`, request);
  return there.length;
}

// What every disk of a Cloud's is called (cloudHost.ts add, cloudHostMachine.ts `cleared`).
const OURS = /^tb_[0-9a-f]{20}$/;
// Two hourly looks, give or take when each starts.
const SPARE_MS = 55 * 60_000;
export type Spare = { id: string; at: number };
/** A disk a move left. `used`: Cloud ran on it, so it may have been copied by hand; `volume` is then Fly's id for it, when that's known. */
export type Left = { disk: string; until: number; used?: boolean; volume?: string };
/** When a move could be making disks. */
export type Moving = { from: number; to?: number };

/**
 * Deletes what moves left behind: every machine on those disks, and each disk
 * that's due. Which of the disks have nothing left. The machine in use and
 * its disk are never touched. And any other disk of ours, by Fly's id: one
 * asked for twice, whose first answer was lost, can have any of its names and be
 * listed any time later, and it's billed. `spare`: those the looks before saw.
 *
 * A copy the owner makes by hand gets the same name from Fly, so a name is
 * never enough: only a disk made while a move was going (`moves`) is a move's.
 */
export async function tidyOnFly(g: CloudTarget, token: string, { left, spare, moves }: { left: Left[]; spare: Spare[]; moves: Moving[] }, now: number, request: typeof fetch = fetch): Promise<{ gone: string[]; spare: Spare[] }> {
  const gone: string[] = [];
  const byMove = (v: Volume) => {
    const at = Date.parse(v.created_at ?? '');
    return moves.some((m) => m.to !== undefined && at >= m.from && at <= m.to);
  };
  for (const { disk, until, used, volume } of left) {
    if (disk === g.disk) continue;
    if (await dropMachines(g, token, disk, g.machineId, request) || until > now) continue;
    const volumes = await ask<Volume[]>(g, token, 'GET', '/volumes', request);
    if (!volumes) throw refusal(404);
    const there = volumes.filter((v) => KEPT(v) && v.name === disk && (!used || v.id === volume || byMove(v)));
    for (const v of there) await ask(g, token, 'DELETE', `/volumes/${encodeURIComponent(v.id)}`, request);
    // One whose making got lost may not be listed for a while.
    if (!there.length && until + 10 * 60_000 < now) gone.push(disk);
  }
  const machines = await ask<Machine[]>(g, token, 'GET', '/machines', request);
  const volumes = await ask<Volume[]>(g, token, 'GET', '/volumes', request);
  const mounted = (machines ?? []).filter((m) => m.state !== 'destroyed').flatMap((m) => (m.config?.mounts ?? []).map((x) => ({ machine: m.id, volume: x.volume })));
  // Which one is in use is the machine's to say.
  if (!volumes || !mounted.some((x) => x.machine === g.machineId)) return { gone, spare };
  const unused = volumes.filter((v) => KEPT(v) && OURS.test(v.name) && byMove(v) && !mounted.some((x) => x.volume === v.id) && !left.some((l) => l.disk === v.name && l.disk !== g.disk));
  const seen = unused.map(({ id }) => spare.find((s) => s.id === id) ?? { id, at: now });
  for (const { id, at } of seen) if (now - at >= SPARE_MS) await ask(g, token, 'DELETE', `/volumes/${encodeURIComponent(id)}`, request);
  return { gone, spare: seen };
}

/**
 * Deletes its machine and disk, then the app: 'gone' once Fly says the app
 * is, as a disk Fly was still making when it was last listed goes with it. An
 * app with something else in it is left: 'clear' once neither is listed.
 * `left`: other disks of its own, from a move.
 */
export async function destroy(s: { app: string; disk: string; left?: string[] }, token: string, request: typeof fetch = fetch): Promise<'gone' | 'clear' | undefined> {
  const gone = async () => (await ask(s, token, 'GET', '', request)) === null;
  if (await gone()) return 'gone';
  const machines = await ask<Machine[]>(s, token, 'GET', '/machines', request);
  const volumes = await ask<Volume[]>(s, token, 'GET', '/volumes', request);
  if (!machines || !volumes) return undefined;
  const live = machines.filter(LIVE);
  const kept = volumes.filter(KEPT);
  const names = [s.disk, ...(s.left ?? [])];
  const ours = live.filter((m) => names.includes(m.config?.metadata?.tb_runner ?? ''));
  const disks = kept.filter((v) => names.includes(v.name));
  for (const m of ours) await ask(s, token, 'DELETE', `/machines/${encodeURIComponent(m.id)}?force=true`, request);
  for (const v of disks) await ask(s, token, 'DELETE', `/volumes/${encodeURIComponent(v.id)}`, request);
  if (ours.length || disks.length) return undefined;
  if (live.length || kept.length) return 'clear';
  // Fly only says it will: it's gone when it says there's no such app.
  await ask(s, token, 'DELETE', '', request);
  try {
    return (await gone()) ? 'gone' : undefined;
  } catch (e) {
    // For a few seconds after, Fly turns the app's own key away instead. That isn't a dead key.
    if (e instanceof FlyRefusal && e.key) return undefined;
    throw e;
  }
}
