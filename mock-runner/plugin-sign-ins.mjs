// The accounts of yours that plugins use (docs/protocol/plugins.md, "Signing
// in"), for the mock's Plugins page: TB_MOCK_PLUGIN_SIGN_INS adds two plugins
// that are on, Issues (a key you paste) and Film diary (your browser). The
// runner's own rules and words (runner/src/plugin-sign-ins.ts), as far as the
// app can meet them. A key is looked at and let go: nothing here keeps one.
// With TB_MOCK_PLUGIN_APP_PANELS too, Issues has a panel in no thread as well.
const TALK = 'Talk to this site by itself, and send it whatever the plugin reads:';
const notAKey = "That doesn't look like a key: it should be one line of plain characters.";

/** Both plugins' files, as pluginsDemo has the rest. */
export function signInFiles(reach, appPanels) {
  const files = {
    issues: {
      name: 'issues', title: 'Issues', version: '1.1.0', description: 'The issues given to you, beside the thread',
      adds: [{ id: 'mine', kind: 'panel', title: 'Issues', detail: 'reads by itself, at most every 5 minutes' }],
      reach: [
        reach('links', 'Show links to', 'tracker.example'),
        reach('fetch', TALK, 'api.tracker.example'),
        reach('signIn', 'Read and change things in your “Tracker” account, with a key you make at tracker.example/settings/keys. The key is sent only to', 'api.tracker.example'),
        reach('thread', "See the thread's title"),
      ],
      page: {
        icon: 'checklist', color: 'purple', about: 'What Tracker has down for you, next to the work, so you can see what a thread is for without leaving it.',
        use: [{ icon: 'sidebar.right', text: 'Open Issues on the right of a thread' }, { icon: 'bell', text: 'An orange one is late' }],
        sample: [{ panel: 'mine', title: 'Issues', summary: '3 for you', items: [{ title: 'Uploads stop at 99%', detail: 'WEB-12 · today', tone: 'attention' }, { title: 'New empty states', detail: 'WEB-9' }] }],
      },
    },
    films: {
      name: 'film-diary', title: 'Film diary', version: '0.3.0', description: 'What you watched, and what you meant to',
      adds: [{ id: 'watched', kind: 'panel', title: 'Film diary', detail: "reads while it's open" }],
      reach: [
        reach('fetch', TALK, 'api.films.example'),
        reach('signIn', "Read and change things in your “Films” account. You sign in at films.example, which is asked for “read”, “lists:write”, and that's sent only to", 'api.films.example'),
      ],
      page: { icon: 'book', color: 'teal', about: 'Your last few films beside the thread.' },
    },
  };
  if (appPanels) {
    files.issues.adds.push({ id: 'board', kind: 'panel', title: 'All issues', icon: 'checklist', detail: 'reads by itself, at most every 5 minutes, beside every thread' });
    files.issues.reach.push(reach('appFetch', "Talk to this site when you open “All issues”, and at most every 5 minutes while it's open, signed in to your “Tracker” account, and send it whatever “All issues” reads:", 'api.tracker.example'));
    files.issues.reach.push(reach('appPanel', 'Show “All issues” on the right of every thread, and with none open'));
  }
  return files;
}
export const signInAppPanels = { issues: [{ id: 'board', kind: 'list', title: 'All issues', icon: 'checklist', says: {} }] };

const ASKS = {
  issues: { name: 'tracker', title: 'Tracker', hosts: ['api.tracker.example'], how: 'key', at: 'https://tracker.example/settings/keys', key: 'signIn:tracker' },
  'film-diary': { name: 'films', title: 'Films', hosts: ['api.films.example'], how: 'browser', at: 'https://films.example/oauth/authorize', key: 'signIn:films' },
};
const PANELS = {
  issues: {
    id: 'plugin.issues.mine', title: 'Issues', icon: 'checklist',
    items: [
      { title: 'Uploads stop at 99%', detail: 'WEB-12 · today', trailing: '2h', tone: 'attention', url: 'https://tracker.example/WEB-12' },
      { title: 'New empty states', detail: 'WEB-9 · this week', trailing: '1d', url: 'https://tracker.example/WEB-9' },
    ],
    board: [{ title: 'Uploads stop at 99%', detail: 'WEB-12 · Sam' }, { title: 'New empty states', detail: 'WEB-9 · Alex' }, { title: 'Dates are a day out', detail: 'WEB-7 · nobody yet' }],
    without: [],
  },
  // What it reads of its own shows with nobody signed in, so its card is over a row.
  'film-diary': {
    id: 'plugin.film-diary.watched', title: 'Film diary', icon: 'book',
    items: [{ title: 'The Long Walk Home', detail: 'watched on Sunday', trailing: '4 of 5' }, { title: 'Night Ferry', detail: 'on your list', trailing: '1h 48m' }],
    without: [{ title: 'Night Ferry', detail: 'on your list', trailing: '1h 48m' }],
  },
};

/**
 * `added` is the mock's plugins, `changed` says the list has. `badParams`
 * makes the runner's refusal, and `busy` the one while it hands over.
 */
export function pluginSignIns({ added, changed, badParams, busy }) {
  // By plugin: `{ state, since?, problem?, wrong?, been? }`.
  const states = new Map();
  let updating = false;
  const now = (id) => states.get(id) ?? { state: 'out' };
  const set = (id, state) => {
    states.set(id, state);
    changed(id);
  };
  const isOn = (id) => added().some((a) => a.id === id && a.enabled && a.mine);
  const view = (id) => {
    const { state, since, problem } = now(id);
    return { plugin: id, ...ASKS[id], state, ...(since ? { since } : {}), ...(problem ? { problem } : {}) };
  };
  const mustAsk = (id, name) => {
    if (!isOn(id) || ASKS[id]?.name !== name) throw badParams("That plugin isn't on, or doesn't sign in to that now.");
    return ASKS[id];
  };
  // The site turns a wrong one down the first time it's asked with it.
  const read = (id) => {
    if (now(id).wrong) set(id, { state: 'refused', since: now(id).since });
    return now(id).state === 'in';
  };
  return {
    /** `signIns` on a plugin in plugins.list: only for one that's on. */
    of: (id) => (ASKS[id] && isOn(id) ? { signIns: [view(id)] } : {}),
    /** `panels.render` for one of theirs. */
    render(panelId) {
      const [id, panel] = Object.entries(PANELS).find(([, x]) => x.id === panelId) ?? [];
      if (!id) return undefined;
      if (read(id)) return { items: panel.items };
      const signIn = [view(id)];
      return panel.without.length ? { items: panel.without, signIn } : { note: 'Sign in to fill this.', signIn };
    },
    /** `plugins.readPanel` for Issues's in no thread: nothing for any other. */
    readPanel(key) {
      if (key !== 'plugin.issues.board') return {};
      return read('issues') ? { items: PANELS.issues.board } : { items: [], error: 'Sign in to fill this.', signIn: [view('issues')] };
    },
    panels: () => Object.entries(PANELS).map(([id, { title, icon, id: panel }]) => ({ id: panel, title, kind: 'list', icon, patch: `plugin:${id}` })),
    request(method, p) {
      // The next click is refused, as while a new runner takes over.
      if (method === 'mock.pluginSignInBusy') {
        updating = true;
        return {};
      }
      if (method === 'mock.pluginSignInBack') {
        // Your browser came back: it's being finished (`been`), signed in, or not and why.
        if (now(p.id).state === 'going' && p.been) states.set(p.id, { ...now(p.id), been: true });
        else if (now(p.id).state === 'going') set(p.id, p.problem ? { state: 'out', problem: p.problem } : { state: 'in', since: Date.now() });
        return {};
      }
      const ask = mustAsk(p.id, p.name);
      if (updating) {
        updating = false;
        throw busy('Threadbear is updating. Try again in a moment.');
      }
      if (method === 'plugins.signOut') {
        set(p.id, { state: 'out' });
        return {};
      }
      if (p.key !== ask.key) throw badParams('What it signs in to has changed. Look at it again first.');
      if (ask.how === 'browser') {
        if (now(p.id).been) return {};
        if (now(p.id).state !== 'going') set(p.id, { ...now(p.id), state: 'going', problem: undefined });
        return { url: `${ask.at}?client_id=mock&state=mock` };
      }
      const pasted = String(p.secret ?? '').trim();
      if (!pasted) throw badParams('Paste the key first.');
      if (!/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(pasted)) throw badParams(notAKey);
      const wrong = pasted === 'wrong';
      set(p.id, { state: 'in', since: Date.now(), ...(wrong ? { wrong } : {}) });
      // Its panel may not be up to ask: something always does in the end.
      if (wrong) setTimeout(() => read(p.id), 600).unref();
      return {};
    },
  };
}
