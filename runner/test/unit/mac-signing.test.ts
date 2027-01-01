// The Mac download's signing script (desktop/scripts/sign-mac-release.sh) with
// stand-ins for Apple's tools: a zip only comes out when every one of them
// says yes, and the throwaway keychain goes either way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpDir } from '../helpers/tmp.ts';

const script = fileURLToPath(new URL('../../../desktop/scripts/sign-mac-release.sh', import.meta.url));

const FAKE = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const tool = path.basename(process.argv[1]), a = process.argv.slice(2);
if (Object.keys(process.env).some((k) => k.startsWith('MAC_'))) fs.appendFileSync(process.env.CALLS, JSON.stringify(['LEAK', tool]) + '\\n');
fs.appendFileSync(process.env.CALLS, JSON.stringify([tool, ...a]) + '\\n');
const say = (s) => process.stdout.write(s + '\\n');
if (tool === 'ditto' && a[0] === '-x') {
  const mac = path.join(a.at(-1), 'Threadbear.app/Contents/MacOS');
  fs.mkdirSync(mac, { recursive: true });
  for (const f of ['threadbear-gpui', 'threadbear-web-helper']) fs.writeFileSync(path.join(mac, f), f);
} else if (tool === 'ditto') fs.writeFileSync(a.at(-1), 'zip');
if (tool === 'security' && a[0] === 'list-keychains' && !a.includes('-s')) say('    "/Users/someone/My Keychains/login.keychain-db"');
if (tool === 'security' && a[0] === 'find-identity') say('  1) ' + 'B'.repeat(40) + ' "Developer ID Application: Michael Cann (4DTAZSZL6B)" (CSSMERR_TP_CERT_REVOKED)\\n  2) ' + 'A'.repeat(40) + ' "' + (process.env.IDENTITY ?? 'Developer ID Application: Michael Cann (4DTAZSZL6B)') + '"\\n     2 valid identities found');
if (tool === 'xcrun' && a[1] === 'staple') fs.writeFileSync(path.join(a[2], 'Contents/CodeResources'), 'ticket');
if (tool === 'ditto' && a[0] === '-c' && a.at(-1).endsWith('arm64.zip')) say('ticket mode ' + (fs.statSync(path.join(a.at(-2), 'Contents/CodeResources')).mode & 0o777).toString(8));
if (tool === 'xcrun' && a[1] === 'submit') say(JSON.stringify({ id: 'sub-1', status: process.env.NOTARY ?? 'Accepted' }));
if ((process.env.FAILS ?? '') === [tool, a[0], a[1]].join(' ')) process.exit(1);
`;

test('a signed Mac download only comes out when Apple and macOS accept it', { skip: process.platform !== 'darwin' }, () => {
  const dir = tmpDir('tb-mac-signing-');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const tool of ['ditto', 'security', 'codesign', 'xcrun', 'spctl']) fs.writeFileSync(path.join(bin, tool), FAKE, { mode: 0o755 });
  let n = 0;
  const run = (extra: Record<string, string> = {}) => {
    const out = path.join(dir, `out-${++n}`);
    const calls = path.join(dir, `calls-${n}`);
    const temp = path.join(dir, `temp-${n}`);
    fs.mkdirSync(temp);
    const r = spawnSync('/bin/bash', [script, path.join(dir, 'unsigned.zip'), out], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:/usr/bin:/bin`, RUNNER_TEMP: temp, CALLS: calls,
        MAC_CERTIFICATE_P12: Buffer.from('p12').toString('base64'), MAC_CERTIFICATE_PASSWORD: 'x',
        MAC_NOTARY_KEY: 'key', MAC_NOTARY_KEY_ID: 'id', MAC_NOTARY_ISSUER_ID: 'issuer', ...extra,
      },
    });
    const lines = fs.readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]);
    assert.ok(lines.some((l) => l[1] === 'delete-keychain'), 'the keychain is deleted');
    assert.deepEqual(lines.filter((l) => l[1] === 'list-keychains').at(-1)!.slice(-1), ['/Users/someone/My Keychains/login.keychain-db'], 'the search list is put back');
    assert.deepEqual(fs.readdirSync(temp), [], 'nothing is left in the temp folder');
    assert.ok(!lines.some((l) => l[0] === 'LEAK'), 'the secrets are handed to no program through its environment');
    return { status: r.status, said: r.stdout, err: r.stderr, zip: fs.existsSync(path.join(out, 'threadbear-mac-arm64.zip')), lines };
  };

  const ok = run();
  assert.equal(ok.status, 0, ok.err);
  assert.ok(ok.zip);
  assert.match(ok.said, /ticket mode 644/, 'every user of the Mac can read the ticket');
  const signed = ok.lines.filter((l) => l[0] === 'codesign' && l.includes('--sign'));
  assert.deepEqual(signed.map((l) => path.basename(l.at(-1)!)), ['threadbear-web-helper', 'Threadbear.app'], 'inside out');
  for (const l of signed) assert.ok(l.includes('--timestamp') && l.includes('runtime') && l.includes('A'.repeat(40)));

  const refused: Record<string, string>[] = [
    { NOTARY: 'Invalid' },
    { NOTARY: 'In Progress' },
    { IDENTITY: 'Developer ID Application: Someone Else (ABCDE12345)' },
    { IDENTITY: 'Apple Development: Michael Cann (4DTAZSZL6B)' },
    { FAILS: 'codesign --verify --deep' },
    { FAILS: 'xcrun stapler validate' },
    { FAILS: 'spctl --assess --type' },
  ];
  for (const extra of refused) {
    const r = run(extra);
    assert.notEqual(r.status, 0, JSON.stringify(extra));
    assert.equal(r.zip, false, JSON.stringify(extra));
  }
});
