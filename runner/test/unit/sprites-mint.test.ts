// The key for a cloud runner's Sprites (src/sprites-mint.ts) against a
// pretend api.sprites.dev.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type LeftOnFly, macaroonsOf, mintSpritesKey, spritesKeyWorks, spritesPrefix } from '../../src/sprites-mint.ts';
import { SPRITE_ACTIONS, tooWide } from '../../src/sprites-scope.ts';
import { pretendSprites } from '../helpers/pretend-sprites.ts';

const org = { slug: 'sam-1', name: 'Personal' };
const PREFIX = 'tb-1a2b3c4d-';
const NAME = /“Threadbear Cloud tb-1a2b3c4d- \(9f8e7d6c-[0-9a-f]{8}\)”/;
const yes = async () => true;
type Over = NonNullable<Parameters<typeof pretendSprites>[1]>;
const setup = (over: Over = {}) => {
  const s = pretendSprites((auth) => auth === 'fm2_login', over);
  const mint = (prefix = PREFIX) => mintSpritesKey({ logins: ['fm2_login'], org, prefix, slot: '9f8e7d6c', pauseMs: 0, now: () => Date.now(), fetch: s.answer as typeof fetch });
  const works = (token: string) => s.keys.get(token)!.revoked !== true;
  return { ...s, mint, works, over };
};

test('the key kept reaches only this Cloud’s Sprites, for a year, and makes no other', async () => {
  const s = setup();
  s.sprites.add('someone-elses');
  s.sprites.add(PREFIX + 'one');
  const { key, settle } = await s.mint();
  assert.equal(key.prefix, PREFIX);
  assert.equal(key.org, 'sam-1');
  assert.ok(Math.abs(key.expiresAt - Date.now() - 365 * 86_400_000) < 60_000);
  const kept = s.keys.get(key.token)!;
  assert.match(`“${kept.description}”`, NAME);
  assert.equal(key.root, kept.root);
  assert.deepEqual([kept.admin, kept.mintTtl], [false, 0]);
  assert.ok(s.seen.every((x) => x.version === '2026-12-01'));
  assert.ok(s.seen.every((x) => !x.path.includes('fm2_')), 'no key in an address');
  assert.equal(await settle(yes), undefined);
  assert.equal(await spritesKeyWorks(key, Date.now(), s.answer as typeof fetch), true);
});

test('one approval later, the key from before is ended once the new one is stored, and other keys are left', async () => {
  const s = setup();
  const other = s.add({ description: 'laptop' });
  const twin = s.add({ description: 'Threadbear Cloud tb-1a2b3c4d- (00000000-11111111)' });
  const first = await s.mint();
  assert.equal(await first.settle(yes), undefined);
  const second = await s.mint();
  assert.ok(s.works(first.key.token), 'still good until the new one is stored');
  // Made since, by someone else's approval: not this one's to end.
  const since = s.add({ description: s.keys.get(second.key.token)!.description });
  assert.equal(await second.settle(yes), undefined);
  assert.deepEqual([first.key.token, second.key.token, other, twin, since].map(s.works), [false, true, true, true, true]);
  s.keys.get(since)!.revoked = true;
  const third = await s.mint();
  assert.equal(await third.settle(), undefined, "couldn't be stored: ended itself");
  assert.deepEqual([second.key.token, third.key.token].map(s.works), [true, false]);
});

test("one from before that Fly won't end is said, with what it's listed as", async () => {
  for (const stay of [true, 'silent'] as const) {
    const s = setup();
    const first = await s.mint();
    const second = await s.mint();
    s.over.stay = stay;
    const said = await second.settle(yes);
    assert.match(said ?? '', NAME);
    assert.ok(said!.includes(s.keys.get(first.key.token)!.description!), 'the old one, not the new');
    assert.match(said!, /in Personal's Sprites tokens on fly\.io/);
  }
});

test('an answer lost as either key is made leaves none behind', async () => {
  // The organization's: the next one made ends it.
  let lost = 0;
  const s = setup({ lose: (method, path) => method === 'POST' && path.startsWith('/organizations/') && lost++ < 1 });
  const { key, settle } = await s.mint();
  assert.equal(await settle(yes), undefined);
  assert.equal(s.keys.size, 3);
  assert.deepEqual(s.live().map((k) => k.root), [key.root, key.root]);
  // Twice running: said, and the next approval ends both.
  let on = true;
  const t = setup({ lose: (method, path) => on && method === 'POST' && path.startsWith('/organizations/') });
  await assert.rejects(t.mint(), (e: Error) => (e.message.match(new RegExp(NAME, 'g')) ?? []).length === 2 && /Fly may still have/.test(e.message));
  assert.equal(t.live().length, 2);
  on = false;
  // A new Cloud has other names, and is this Mac's all the same.
  const next = await t.mint('tb-ffffffff-');
  assert.equal(await next.settle(yes), undefined);
  assert.deepEqual(t.live().map((k) => k.root), [next.key.root, next.key.root]);
  // The narrow one's: it goes with the key it was made from.
  const c = setup({ lose: (method, path) => method === 'POST' && path === '/tokens' });
  await assert.rejects(c.mint(), /Couldn't reach Fly's Sprites/);
  assert.deepEqual([c.keys.size, c.live().length], [2, 0]);
});

test('an organization without Sprites, or still on the first one, is said plainly and leaves no key', async () => {
  const off = setup({ enabled: false });
  await assert.rejects(off.mint(), /didn't make a Sprites key for Personal that can be used: it answered 403 \(sprites_not_enabled\)\. If Sprites is off/);
  assert.equal(off.keys.size, 0);
  const old = setup({ opaque: true });
  await assert.rejects(old.mint(), /Sprites 2 isn't turned on for Personal on Fly/);
  assert.equal(old.live().length, 0);
});

test('a key that comes back wider than asked is ended, never handed on', async () => {
  const wide: [RegExp, NonNullable<Parameters<typeof pretendSprites>[1]>['child']][] = [
    [/can make other keys/, (k) => { k.mintTtl = 60; }],
    [/can also org_admin/, (k) => { k.caveats[2]!.body = { sprites: { '*': [...SPRITE_ACTIONS, 'org_admin'] } }; }],
    [/can do anything/, (k) => { k.caveats.splice(2, 1); }],
    [/isn't clear/, (k) => { k.caveats[2]!.body = null; }],
    [/isn't held to Cloud's own/, (k) => { k.caveats.splice(1, 1); }],
    [/isn't held to Cloud's own/, (k) => { k.caveats[1]!.body = { prefix: 'tb-' }; }],
    [/isn't held to Cloud's own/, (k) => { k.caveats[1]!.body = { prefix: 'tb-', note: PREFIX }; }],
    [/isn't held to Cloud's own/, (k) => { k.caveats[1]!.body = { prefix: PREFIX, note: '' }; }],
    [/isn't held to Cloud's own/, (k) => { k.caveats[1]!.body = { match: { prefix: PREFIX } }; }],
    [/isn't held to Cloud's own/, (k) => { k.caveats[1]!.body = PREFIX; }],
    [/isn't held to Cloud's own/, (k) => { k.caveats[1] = { type: 'IfPresent', body: { ifs: [{ type: 'NamePrefix', body: { prefix: PREFIX } }] } }; }],
    [/doesn't run out in a year/, (k) => { k.expiresAt = Date.now() + 800 * 86_400_000; }],
    [/can't do all/, (k) => { k.caveats[2]!.body = { sprites: { '*': ['read'] } }; }],
    [/one of Fly's narrowed keys/, (k) => { k.format = 'opaque'; }],
    // It says the right thing of itself, and acts otherwise.
    [/can see the organization's other keys/, (k) => { k.admin = true; }],
    [/could make a Sprite that isn't Cloud's/, (k) => { delete k.prefix; }],
  ];
  for (const [why, child] of wide) {
    const s = setup({ child });
    await assert.rejects(s.mint(), (e: Error) => why.test(e.message) && !/fm2_/.test(e.message), String(why));
    assert.equal(s.live().length, 0, String(why));
    assert.equal(s.sprites.size, 0, 'nor what it made');
  }
});

test('a key is only taken for held to its names once Fly has turned another down', async () => {
  for (const status of [400, 402, 429, 500]) {
    const s = setup({ status: (method, path) => (method === 'POST' && path === '/sprites' ? status : undefined) });
    await assert.rejects(s.mint(), new RegExp(`answered ${status}`));
    assert.equal(s.live().length, 0);
  }
  const s = setup({ child: (k) => { delete k.prefix; }, lose: (method, path) => method === 'POST' && path === '/sprites' });
  await assert.rejects(s.mint(), /Couldn't reach/);
  assert.deepEqual([s.live().length, s.sprites.size], [0, 0], 'one it may have made is deleted too');
});

test("one that couldn't be ended is said, with what it's listed as, whatever Fly answers", async () => {
  for (const stay of [true, 'silent'] as const) {
    const s = setup({ child: (k) => { k.mintTtl = 60; }, stay });
    await assert.rejects(s.mint(), (e: Error) => NAME.test(e.message) && /remove .* in Personal's Sprites tokens/.test(e.message));
  }
});

test('nothing from before is ended until the new key is stored, and then only while it is still the one kept', async () => {
  const s = setup();
  const old = await s.mint();
  // One that isn't right ends itself alone: the one from before may be the one in use.
  s.over.child = (k) => { k.mintTtl = 60; };
  await assert.rejects(s.mint(), /can make other keys/);
  assert.ok(s.works(old.key.token));
  delete s.over.child;
  // Another approval's was stored since.
  const slow = await s.mint();
  assert.ok(s.works(old.key.token), 'nor as the new one is made');
  assert.equal(await slow.settle(async () => false), undefined);
  assert.deepEqual([old, slow].map((k) => s.works(k.key.token)), [true, true]);
  // Nor when that can't be told, which is said.
  assert.match((await slow.settle(async () => { throw new Error('gone'); })) ?? '', /next time/);
  assert.ok(s.works(old.key.token));
  const asked = s.seen.length;
  let at = 0;
  await slow.settle(async () => ((at = s.seen.length), true));
  assert.equal(at, asked, 'asked just before any is ended');
  assert.deepEqual([old, slow].map((k) => s.works(k.key.token)), [false, true]);
});

test('a key whose making got no answer is ended, or said, whatever goes wrong next', async () => {
  const lostFirst = (over: Over) => {
    let n = 0;
    return setup({ lose: (method, path) => method === 'POST' && path.startsWith('/organizations/') && n++ < 1, ...over });
  };
  const names = (e: Error) => (e.message.match(new RegExp(NAME, 'g')) ?? []).length;
  // It isn't a key anything can be made from, or doesn't say which it is.
  const old = lostFirst({ opaque: true });
  await assert.rejects(old.mint(), (e: Error) => /Sprites 2/.test(e.message) && names(e) === 0);
  assert.equal(old.live().length, 0);
  const quiet = lostFirst({ status: (method, path) => (method === 'GET' && path === '/tokens/self' ? 500 : undefined) });
  await assert.rejects(quiet.mint(), (e: Error) => /answered 500/.test(e.message) && names(e) === 1);
  assert.equal(quiet.live().length, 0, 'the one that is said is only the one Fly gave no word of');
  // The keys can't be listed: it may be there.
  const blind = lostFirst({ status: (method, path) => (method === 'GET' && path === '/tokens' ? 500 : undefined) });
  await assert.rejects(blind.mint(), (e: Error) => names(e) === 1);
  assert.equal(blind.live().length, 1);
  // Fly won't end either.
  await assert.rejects(lostFirst({ stay: true, child: (k) => { k.mintTtl = 60; } }).mint(), (e: Error) => names(e) === 2);
  const kept = lostFirst({});
  const made = await kept.mint();
  assert.equal(await made.settle(), undefined);
  assert.equal(kept.live().length, 0, 'the lost one with its own');
});

test('a key made from one that ends sooner is refused, with both dates', async () => {
  const soon = Date.parse('2026-01-02T03:04:05.000Z');
  for (const ends of [soon, Date.now() + 300 * 86_400_000]) {
    const s = setup({ rootEnds: () => ends });
    await assert.rejects(s.mint(), (e: Error) => e.message.includes(new Date(ends).toISOString()) && /made from/.test(e.message) && (e.message.match(/\d{4}-\d\d-\d\dT/g) ?? []).length === 2 && !/fm2_/.test(e.message));
    assert.equal(s.live().length, 0);
  }
  // One that outlives it is fine, and a child that says it ends in ten minutes isn't.
  assert.ok(await setup({ rootEnds: () => Date.now() + 366 * 86_400_000 }).mint());
  const short = Date.now() + 600_000;
  await assert.rejects(setup({ child: (k) => { k.expiresAt = short; } }).mint(), (e: Error) => e.message.includes(new Date(short).toISOString()));
});

test("a limit that isn't understood is said by its shape, enough to put right, and never by its values", async () => {
  const says = async (child: Over['child']) => {
    try {
      await setup({ child }).mint();
    } catch (e) {
      return (e as Error).message;
    }
    return '';
  };
  const secret = 'fm2_secret value';
  assert.match(await says((k) => { k.caveats[1]!.body = { match: { starts_with: PREFIX, note: secret } }; }), /NamePrefix\{match: \{starts_with: the names asked for, note: text\}\}/);
  assert.match(await says((k) => { k.caveats[1]!.body = PREFIX + '*'; }), /NamePrefix the names asked for and 1 more/);
  assert.match(await says((k) => { k.caveats[2]!.body = { sprites: { '*': 'rwx' } }; }), /Sprites\{sprites: \{\*: text\}\}/);
  assert.match(await says((k) => { k.caveats[1] = { type: 'IfPresent', body: { ifs: [{ type: 'NamePrefix', body: { prefix: PREFIX } }], else: 31 } }; }), /IfPresent\{ifs: \[1 of NamePrefix\{prefix: the names asked for\}\], else: number\}/);
  assert.match(await says((k) => { k.caveats[2]!.body = { sprites: { '*': ['read'] } }; }), /can't do all .*\(create, exec/);
  for (const child of [(k) => { k.caveats[1]!.body = { [secret]: secret }; }, (k) => { k.caveats[1]!.type = secret; }, (k) => { k.caveats[2]!.body = { sprites: { '*': [...SPRITE_ACTIONS, secret] } }; }] as Over['child'][]) {
    const said = await says(child);
    assert.ok(said && !said.includes('secret'), said);
  }
});

test("an answer that isn't what's expected is said by why Fly says no, or by its shape", async () => {
  const answers = (path: string, body: object, status = 200) => {
    const s = pretendSprites((a) => a === 'fm2_login');
    const request = (async (url: string, init: RequestInit) => (init.method === 'POST' && url.endsWith(path) ? Response.json(body, { status }) : s.answer(url, init))) as typeof fetch;
    return mintSpritesKey({ logins: ['fm2_login'], org, prefix: PREFIX, slot: '9f8e7d6c', pauseMs: 0, now: () => Date.now(), fetch: request });
  };
  await assert.rejects(answers('v1/tokens', { error: 'token does not allow this request: token_mint_ttl' }, 403), /answered 403 \(token_mint_ttl\)/);
  await assert.rejects(answers('v1/tokens', { token: 'FlyV1 fm2_secret', id: 'x', expires_at: 'y' }, 201), (e: Error) => /isn't understood: \{token: text, id: text, expires_at: text\}/.test(e.message) && !/fm2_/.test(e.message));
});

test('only being turned down for its name shows a key is held to names; another reason is said', async () => {
  const no = (body?: object) => setup({ otherName: { status: 403, ...(body ? { body } : {}) } }).mint();
  assert.ok(await no({ error: 'Forbidden', code: 'sprite_name_prefix' }));
  await assert.rejects(no({ error: 'token does not allow this request: sprite_action_not_allowed (:create)' }), /sprite_action_not_allowed/);
  await assert.rejects(no({ type: 'about:blank', title: 'Plan', status: 403, code: 'sprite_spend_limit_reached', detail: 'x' }), /sprite_spend_limit_reached/);
  for (const body of [undefined, { error: 'no, fm2_secret' }, { code: 'fm2_secret' }, { error: { message: 'fm2_secret' } }]) {
    await assert.rejects(no(body), (e: Error) => /held to Cloud's own names/.test(e.message) && !/fm2_/.test(e.message));
  }
});

test('a login Sprites turns down is followed by the next, and no words of Fly’s are passed on', async () => {
  const s = pretendSprites((a) => a === 'fm2_second');
  const o = { org, prefix: PREFIX, slot: '9f8e7d6c', pauseMs: 0, now: () => Date.now(), fetch: s.answer as typeof fetch };
  assert.ok((await mintSpritesKey({ ...o, logins: ['fm2_first', 'fm2_second'] })).key.token);
  await assert.rejects(mintSpritesKey({ ...o, logins: ['fm2_first'] }), /it answered 401\. If Sprites is off/);
  await assert.rejects(mintSpritesKey({ ...o, logins: [] }), /can't be used for Sprites/);
});

test('a login that may not make a key is followed by the next', async () => {
  const s = setup();
  const asked: string[] = [];
  const own = (async (url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get('authorization')!;
    if (init.method === 'POST' && url.endsWith('/organizations/sam-1/tokens')) asked.push(auth);
    if (!auth.startsWith('FlyV1 fm2_own')) return s.answer(url, init);
    return new Response(JSON.stringify({ error: 'no' }), { status: 403 });
  }) as typeof fetch;
  const mint = (logins: string[]) => mintSpritesKey({ logins, org, prefix: PREFIX, slot: '9f8e7d6c', pauseMs: 0, now: () => Date.now(), fetch: own });
  const { key } = await mint(['fm2_own', 'fm2_login']);
  assert.ok(s.works(key.token));
  assert.deepEqual(asked, ['FlyV1 fm2_own', 'FlyV1 fm2_login']);
  await assert.rejects(mint(['fm2_own', 'fm2_own2']), /it answered 403, then 403\. If Sprites is off/);
});

test('all Fly answered about the first key is said, and one it may have made is named', async () => {
  const going = async (...answers: [number, object][]) => {
    let asked = 0;
    const fetching = (async () => {
      const [status, body] = answers[Math.min(asked++, answers.length - 1)]!;
      if (!status) throw new TypeError('socket hang up');
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    const e = await mintSpritesKey({ logins: ['fm2_own', 'fm2_login'], org, prefix: PREFIX, slot: '9f8e7d6c', pauseMs: 0, now: () => Date.now(), fetch: fetching }).then(() => assert.fail('made'), (x: LeftOnFly) => x);
    return { why: e.why, left: e.left, asked };
  };
  const mixed = await going([403, { error: 'token_not_allowed' }], [0, {}]);
  assert.match(mixed.why, /it answered 403 \(token_not_allowed\), then nothing, then nothing\. Try again/);
  assert.match((await going([0, {}])).why, /it didn't answer\. Try again/);
  const no = await going([403, { error: 'token_not_allowed' }], [404, { error: { code: 'organization_not_found' } }]);
  assert.match(no.why, /it answered 403 \(token_not_allowed\), then 404 \(organization_not_found\)\. If Sprites is off/);
  assert.equal(no.left, undefined);
  const busy = await going([429, {}]);
  assert.match(busy.why, /it answered 429\. Try again in a minute/);
  const down = await going([503, {}]);
  assert.match(down.why, /it answered 503, then 503\. Try again/);
  assert.equal(down.left?.match(new RegExp(NAME, 'g'))?.length, 2);
  // It says it made one, and not what: no second is asked for.
  const odd = await going([201, { data: { token: 'fm2_secret' } }]);
  assert.match(odd.why, /something that isn't understood \(\{data: \{token: text\}\}\)/);
  assert.match(odd.left ?? '', NAME);
  assert.doesNotMatch(odd.why + odd.left, /fm2_/);
  assert.equal(odd.asked, 1);
});

test("one whose answer was lost is ended before the new one is handed on, or named if Fly's list doesn't show it", async () => {
  // How many of Fly's lists are behind, and whether the rest are answered.
  for (const [behind, then, ended] of [[2, 200, true], [9, 200, false], [2, 500, false]] as const) {
    let n = 0;
    const s = setup({ lose: (method, path) => method === 'POST' && path.startsWith('/organizations/') && n++ < 1 });
    let lists = 0;
    const slow = (async (url: string, init: RequestInit) => {
      const r = await s.answer(url, init);
      if (init.method !== 'GET' || !url.endsWith('/tokens') || r.status !== 200) return r;
      if (lists++ >= behind) return then === 200 ? r : new Response('{}', { status: then });
      const { tokens } = (await r.json()) as { tokens: unknown[] };
      return Response.json({ tokens: tokens.slice(1) });
    }) as typeof fetch;
    const { key, left, settle } = await mintSpritesKey({ logins: ['fm2_login'], org, prefix: PREFIX, slot: '9f8e7d6c', pauseMs: 0, now: () => Date.now(), fetch: slow });
    assert.equal(s.live().filter((k) => k.root !== key.root).length, ended ? 0 : 1);
    if (ended) assert.equal(left, undefined);
    else assert.match(left!, new RegExp(`may still have made a key for it: if it's there, remove ${NAME.source}`));
    assert.equal(await settle(yes), left);
    assert.ok(s.works(key.token));
  }
});

test('a login that is told there is no such organization is followed by the next', async () => {
  const s = setup();
  const own = (async (url: string, init: RequestInit) =>
    new Headers(init.headers).get('authorization') === 'FlyV1 fm2_own' ? new Response('{}', { status: 404 }) : s.answer(url, init)) as typeof fetch;
  const { key } = await mintSpritesKey({ logins: ['fm2_own', 'fm2_login'], org, prefix: PREFIX, slot: '9f8e7d6c', pauseMs: 0, now: () => Date.now(), fetch: own });
  assert.ok(s.works(key.token));
});

test('the parts of a login Sprites takes, and the names a runner id gives', () => {
  assert.equal(macaroonsOf('FlyV1 fm2_a,fo1_b,fm1a_c'), 'fm2_a,fm1a_c');
  assert.equal(macaroonsOf('fo1_b'), undefined);
  assert.equal(spritesPrefix('cloud-1a2b3c4d'), PREFIX);
  for (const id of ['cloud', 'cloud-1A2B3C4D', 'cloud-1a2b3c4d5', 'x-cloud-1a2b3c4d']) assert.equal(spritesPrefix(id), undefined);
  assert.ok(tooWide({}, PREFIX, 0));
});
