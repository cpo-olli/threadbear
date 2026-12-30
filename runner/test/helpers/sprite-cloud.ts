// A Cloud machine with pretend Sprites (fake-sprites.ts) and a folder that
// stands in for GitHub.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FAKE_PREFIX, FakeSprites } from './fake-sprites.ts';
import { tmpDir } from './tmp.ts';
import { nullLogger } from '../../src/log.ts';
import { CloudSprites, type CloudSpritesDeps } from '../../src/cloud-sprites.ts';
import { SpritesClient } from '../../src/sprites-api.ts';
import { spritesAccess } from '../../src/sprites-key.ts';
import { FakeClock } from '../../src/clock.ts';

export const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const ORIGIN = 'https://github.com/me/app';
export const REPO = { origin: ORIGIN, subfolder: 'web', baseBranch: 'main' };
export const GH = 'gho_pretend_token';
export const DAY = 24 * 60 * 60_000;
const open: FakeSprites[] = [];
export const closeSprites = (): Promise<unknown> => Promise.all(open.map((s) => s.close()));

export async function makeCloud(over: Partial<CloudSpritesDeps> = {}) {
  const cloud = path.join(tmpDir(), 'cloud');
  const hub = tmpDir();
  const bare = path.join(hub, 'me/app');
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const mac = tmpDir();
  git(mac, 'init', '-q', '-b', 'main');
  const push = (file: string, branch = 'main', text = 'x\n') => {
    if (branch !== git(mac, 'branch', '--show-current')) git(mac, 'checkout', '-q', '-B', branch);
    fs.mkdirSync(path.join(mac, 'web'), { recursive: true });
    fs.writeFileSync(path.join(mac, 'web', file), text);
    git(mac, 'add', '.');
    git(mac, 'commit', '-q', '-m', file);
    git(mac, 'push', '-q', '--tags', bare, `HEAD:${branch}`);
  };
  push('one');
  const sprites = new FakeSprites(cloud, hub);
  open.push(sprites);
  // Its key, as the backend gives it: `answer` is all of that there is.
  const key = { clock: new FakeClock(), asked: 0, answer: async (): Promise<unknown> => ({ token: sprites.token, prefix: FAKE_PREFIX, expiresAt: 9e15 }) };
  const client = new SpritesClient({ access: spritesAccess({ ask: () => (key.asked++, key.answer()), clock: key.clock }), base: await sprites.listen() });
  const claudeDir = path.join(cloud, 'claude');
  fs.mkdirSync(path.join(claudeDir, 'skills/tidy'), { recursive: true });
  fs.writeFileSync(path.join(claudeDir, 'CLAUDE.md'), 'Be brief.');
  fs.writeFileSync(path.join(claudeDir, 'skills/tidy/SKILL.md'), 'Tidy.');
  fs.writeFileSync(path.join(claudeDir, '.credentials.json'), 'never to leave');
  const answers = path.join(cloud, 'answers');
  fs.mkdirSync(answers, { mode: 0o700 });
  const time = { now: 1_000_000 };
  const threads = new Map<string, 'open' | 'archived'>();
  const deps: CloudSpritesDeps = {
    client,
    file: path.join(cloud, 'cloud-sprites.json'),
    root: path.join(cloud, 'sprites'),
    log: nullLogger,
    now: () => time.now,
    gitHubToken: async () => GH,
    gitUser: async () => ({ name: 'Octo', email: 'octo@example.com' }),
    claudeVersion: () => '2.1.310',
    claudeDir,
    answers: () => [answers],
    uses: () => undefined,
    thread: (id) => threads.get(id),
    machine: 'abcdef0123456',
    ...over,
  };
  const id = crypto.randomUUID();
  threads.set(id, 'open');
  const own = new CloudSprites(deps);
  const name = FAKE_PREFIX + id;
  const list = () => JSON.parse(fs.readFileSync(deps.file, 'utf8')) as Record<string, { state: string; leaving?: number; left?: string }>;
  // The checkout as it is in the Sprite.
  const there = (file = '') => sprites.at(name, path.join(deps.root, id, 'app', file));
  return { sprites, client, key, deps, own, id, name, time, threads, list, answers, there, push, bare, mac, top: path.join(deps.root, id, 'app') };
}
