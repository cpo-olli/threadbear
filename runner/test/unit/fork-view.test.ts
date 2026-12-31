// What someone else's copy of this repo shows and says. Wayne opened a thread
// in his fork on 6 Nov and found a Sentry chip pointing at Mike's Sentry,
// which he couldn't open and wasn't meant to see. So this repo brings a fork
// its worktree setup and nothing else: a plugin here would be suggested to
// everyone, and what only Mike needs goes in his own ~/.threadbear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test("this repo gives a fork no plugin and no patch of Mike's", () => {
  assert.ok(fs.existsSync(path.join(REPO, '.threadbear', 'worktree.json')));
  for (const name of ['plugins.json', 'plugins', 'patches']) assert.equal(fs.existsSync(path.join(REPO, '.threadbear', name)), false, name);
});

// Text the app and runner show people or send to agents runs in every fork,
// where the person at the Mac isn't Mike. The investigate prompt told a
// fork's agent "Mike was pressing Trust..." and a closed question said
// "before Mike saw it" (fork-leak review, 8 Nov). Strings may still name
// Mike where he's meant: his releases that a fork follows from upstream, the
// About credit, and the push key only he can fix. Anything else says "the
// user" or "you". Comments are fine; debug-only Automation is skipped.
const MIKE_MEANT = [
  /Mike'?s (new |newer |latest )?releases?\b/,
  /releases? (from|Mike)|from Mike|Mike marked|Mike has a newer release|Mike hasn't made a release/i,
  /only Mike can fix/,
  /Made in Busselton by Mike/,
  /upstream remote \(Mike's repo\)/,
  // The check-ups a fork offers to send him (checkup.ts).
  /\bcheck-ups?\b/,
];

function sourceFiles(dir: string, ext: string[]): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.build' || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p, ext));
    else if (ext.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

test('strings shown or sent in a fork only name Mike where he is meant', () => {
  const files = sourceFiles(path.join(REPO, 'runner/src'), ['.ts']);
  const found: string[] = [];
  for (const file of files) {
    // By line, whatever a Windows checkout ends them with: a stray \r stops
    // `.*$` reaching a comment's end, so it counted as code (25 Nov 2026).
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      // Drop a comment: a whole-line one, or one after code (" // ").
      const code = /^\s*(\/\/|\*|\/\*)/.test(line) ? '' : line.replace(/\s\/\/\s.*$/, '');
      // Only text inside quotes or backticks.
      const strings = code.match(/(['"`])(?:\\.|(?!\1).)*\1/g) ?? [];
      for (const s of strings) if (/\bMike\b/.test(s) && !MIKE_MEANT.some((m) => m.test(s))) found.push(`${path.relative(REPO, file)}:${i + 1}: ${s.slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, []);
});

// Mike's machines, his cloud box's branch prefix and his addresses mean
// nothing in a fork, and a prompt naming them sends a fork's agent looking
// for hosts it hasn't got. The fork-leak review on 10 Nov found "bruce and
// the Pixel" and `HEAD:cloud/<topic>` in the follow-origin prompts, inside
// multi-line backtick strings the quote matcher above can't see, and his
// real addresses in the mock runner (a fixture, so not scanned here; its
// sample runner is still called bruce). So this one reads every line that isn't
// a comment, in every folder whose text reaches a person or an agent, not
// just quoted text. Rust stops at its #[cfg(test)] module; tests and
// fixtures elsewhere aren't scanned.
const MIKES_OWN = /\b(bruce|tinker-desk|Tinker Desk|the Pixel)\b|HEAD:cloud\/|[\w.+-]+@(gmail\.com|org\.io|convex\.dev)\b/i;

test("text that runs in a fork names none of Mike's machines or addresses", () => {
  const files = [
    ...sourceFiles(path.join(REPO, 'runner/src'), ['.ts', '.md']),
    ...['gpui', 'core', 'client', 'dock', 'web'].flatMap((d) => sourceFiles(path.join(REPO, 'desktop', d, 'src'), ['.rs'])),
    // The native Android app (added 10 Nov) ships to other people's phones
    // too, so the 11 Nov fork-leak review added it here.
    ...['app', 'kit'].flatMap((d) => sourceFiles(path.join(REPO, 'android-native', d, 'src/main'), ['.kt'])),
    ...['ios/Threadbear', 'ios/ThreadbearKit/Sources', 'ios/NotificationService', 'ios/ShareExtension'].flatMap((d) => sourceFiles(path.join(REPO, d), ['.swift'])),
    ...sourceFiles(path.join(REPO, 'web/src'), ['.ts', '.tsx']),
    ...sourceFiles(path.join(REPO, 'convex'), ['.ts']).filter((f) => !f.includes('/_generated/')),
  ].filter((f) => !/\.test\.tsx?$/.test(f));
  const found: string[] = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    const end = file.endsWith('.rs') ? lines.findIndex((l) => /^\s*#\[cfg\(test\)\]/.test(l)) : -1;
    lines.slice(0, end < 0 ? undefined : end).forEach((line, i) => {
      // A comment says why, for whoever reads the code; Markdown has none.
      const code = file.endsWith('.md') ? line : /^\s*(\/\/|\/\*|\*(\s|\/|$))/.test(line) ? '' : line.replace(/\s\/\/\s.*$/, '');
      if (MIKES_OWN.test(code)) found.push(`${path.relative(REPO, file)}:${i + 1}: ${code.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, []);
});

test('desktop spec instructions work on a fork’s own test Mac', () => {
  const script = fs.readFileSync(path.join(REPO, 'desktop/scripts/spec.sh'), 'utf8');
  for (const line of script.split(/\r?\n/)) {
    if (!/^\s*#/.test(line)) assert.doesNotMatch(line, MIKES_OWN);
  }
});

test('iPhone UI tests only default to Mike’s test Mac in his checkout', { skip: !fs.existsSync('/bin/zsh') }, () => {
  function runScript(origin: string, host = '') {
    return spawnSync('/bin/zsh', ['-fc', `
      git() {
        [[ -n "$ORIGIN" ]] || return 1
        # An SSH alias can rewrite the fetch URL without changing the configured origin.
        if [[ "$*" == "remote get-url origin" ]]; then print -r -- "git@github-personal:alias/threadbear.git"
        elif [[ "$*" == "config --get remote.origin.url" ]]; then print -r -- "$ORIGIN" | tail -1
        elif [[ "$*" == "config --get-all remote.origin.url" ]]; then print -r -- "$ORIGIN"
        else return 1; fi
      }
      ssh() { print -r -- "ssh $*"; }
      rsync() { print -r -- "rsync $*"; }
      source ios/scripts/ui-tests.sh
    `], { cwd: REPO, encoding: 'utf8', env: { PATH: '/bin:/usr/bin', ORIGIN: origin, THREADBEAR_STORIES_IOS_HOST: host } });
  }
  const fork = 'https://github.com/alex/threadbear.git';
  const upstream = 'https://github.com/mikecann/threadbear.git';
  for (const origin of [fork, '', 'git@github.com:mikecann/threadbear-copy.git', `${fork}\n${upstream}`]) {
    const result = runScript(origin);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /THREADBEAR_STORIES_IOS_HOST/);
    assert.notEqual(result.status, 0);
  }
  for (const [origin, host] of [[upstream, ''], [`${upstream}\n${fork}`, ''], ['git@github.com:mikecann/threadbear', 'me@tinker-desk'],
    ['ssh://git@github.com/MikeCann/Threadbear.git/', ''], ['https://me@github.com/mikecann/threadbear/', '']] as const) {
    const own = runScript(origin, host);
    assert.equal(own.status, 0, own.stderr);
    assert.ok(own.stdout.includes(` ${host || 'tinker-desk'} "$HOME/.local/bin/heavy" /bin/zsh '/Volumes/TinkerSSD/`), own.stdout);
  }
  for (const [origin, host] of [[fork, 'test-mac'], [upstream, 'other-mac'], [fork, 'tinker-desk']] as const) {
    const custom = runScript(origin, host);
    assert.equal(custom.status, 0, custom.stderr);
    assert.ok(custom.stdout.includes(`ssh ${host} mkdir`));
    assert.match(custom.stdout, /--here '\.cache\/threadbear-stories\//);
    assert.doesNotMatch(custom.stdout, /heavy|TinkerSSD/);
  }
});

// The repo is public and forked, so a real address of Mike's in it is in
// every copy for good. 21 Nov 2026: two docs named his real tailnet (the
// `tail…` part of bruce's and the Pixel's MagicDNS names). Write
// `<tailnet>` or `example` instead; secrets are GitHub push protection's job.
test('the repo names no real tailnet', () => {
  const FAKE = new Set(['example', 'tail1', 'tail1234', 'x']);
  const r = spawnSync('git', ['grep', '-hoIE', '[A-Za-z0-9-]+\\.ts\\.net'], { cwd: REPO, encoding: 'utf8' });
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const real = new Set(
    r.stdout
      .split('\n')
      .filter(Boolean)
      .map((name) => name.replace(/\.ts\.net$/, ''))
      .filter((tailnet) => !FAKE.has(tailnet)),
  );
  assert.deepEqual([...real], [], 'a real tailnet name is in the repo: write <tailnet> or example.ts.net');
});
