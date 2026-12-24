// The GitHub login each of the runner's gh calls uses (github-logins.ts;
// docs/guide.md, "GitHub logins"): a thread's from its project, a PR's from
// the threads that have it. Each method's `this` is the Runner; runner.ts
// puts them on its prototype.
import type { Runner } from '../runner.ts';
import type { RunnerPart } from './part.ts';
import type { ThreadRecord } from '../store.ts';
import { ghEnvFor, loginForOwner, loginForProjects, readGithubLogins, readToken } from '../github-logins.ts';
import { ghWith, type Gh } from '../land-gate.ts';
import { parsePrUrl, prStates, repoFromFolder } from '../github-pr.ts';

const repoKey = (owner: string, repo: string) => `${owner}/${repo}`.toLowerCase();

export const githubLoginsPart = {
  // The login a thread's GitHub calls use: its project's (the first of its
  // projects runner.json names), else gh's active one (undefined).
  githubLoginOf(this: Runner, rec: Pick<ThreadRecord, 'projects'>): string | undefined {
    const ids = (rec.projects ?? []).map((p) => p.id);
    return ids.length ? loginForProjects(readGithubLogins(this.cfg.home), ids) : undefined;
  },

  // The login for a repo's PRs. The PR pane and the marks on PR links don't
  // say which thread they're for, so it's the login of a thread whose
  // Highlights have a PR or a workflow run in that repo, the thread most
  // lately active first; else runner.json's owners; else gh's active one.
  githubLoginForRepo(this: Runner, owner: string, repo: string): string | undefined {
    const logins = readGithubLogins(this.cfg.home);
    if (Object.keys(logins.projects).length) {
      const want = repoKey(owner, repo);
      let best: { at: string; login: string } | undefined;
      for (const { rec, rt } of this.threads.values()) {
        if (rt.deleted || !rec.projects?.length) continue;
        const login = loginForProjects(logins, rec.projects.map((p) => p.id));
        if (!login) continue;
        const has = rec.highlights?.items.some((h) => {
          if (h.kind !== 'pr' || !h.url) return false;
          const ref = parsePrUrl(h.url);
          return ref !== undefined && repoKey(ref.owner, ref.repo) === want;
        }) || rec.ciRuns?.watches.some((w) => w.repo?.toLowerCase() === want);
        if (!has) continue;
        const at = rec.updatedAt ?? '';
        if (!best || at > best.at) best = { at, login };
      }
      if (best) return best.login;
    }
    return loginForOwner(logins, owner);
  },

  // gh's extra environment for a thread's calls: GH_TOKEN when its login
  // isn't gh's active one and gh has it.
  ghEnvForThread(this: Runner, rec: Pick<ThreadRecord, 'projects'>): Promise<Record<string, string>> {
    return ghEnvFor(this.githubLoginOf(rec), this.githubToken ?? readToken);
  },

  // gh for a repo's PRs, as githubLoginForRepo picks.
  async ghForRepo(this: Runner, owner: string, repo: string): Promise<Gh> {
    return ghWith(await ghEnvFor(this.githubLoginForRepo(owner, repo), this.githubToken ?? readToken));
  },

  // PR links grouped by the gh each is read with, for a call that takes
  // many (github.prStates, github.prStatus). A link that isn't a PR's goes
  // with gh's active login, which leaves it out as before.
  async ghGroups(this: Runner, urls: string[]): Promise<{ urls: string[]; gh: Gh }[]> {
    const byLogin = new Map<string, string[]>();
    for (const url of urls) {
      const ref = parsePrUrl(url);
      const login = (ref && this.githubLoginForRepo(ref.owner, ref.repo)) ?? '';
      byLogin.set(login, [...(byLogin.get(login) ?? []), url]);
    }
    return Promise.all([...byLogin].map(async ([login, list]) => ({ urls: list, gh: ghWith(await ghEnvFor(login || undefined, this.githubToken ?? readToken)) })));
  },

  // PRs' titles and states, each asked with its repo's login: for the app
  // (github.prStates) and for the phones and website (sync.ts, prStates).
  async ghPrStates(this: Runner, urls: string[]): Promise<{ states: Record<string, string>; titles: Record<string, string> }> {
    const parts = await Promise.all((await this.ghGroups(urls)).map((g) => prStates(g.urls, g.gh)));
    return { states: Object.assign({}, ...parts.map((x) => x.states)) as Record<string, string>, titles: Object.assign({}, ...parts.map((x) => x.titles)) as Record<string, string> };
  },

  // A project's folders grouped the same way, for github.repoPrs, each
  // folder's repo looked up once and handed on as resolveRepo.
  async ghFolderGroups(this: Runner, folders: string[]): Promise<{ folders: string[]; gh: Gh; resolveRepo: (folder: string) => { owner: string; repo: string } | undefined }[]> {
    const repos = new Map<string, { owner: string; repo: string } | undefined>();
    const byLogin = new Map<string, string[]>();
    for (const folder of folders) {
      if (!repos.has(folder)) repos.set(folder, folder.trim() ? repoFromFolder(folder) : undefined);
      const found = repos.get(folder);
      const login = (found && this.githubLoginForRepo(found.owner, found.repo)) ?? '';
      byLogin.set(login, [...(byLogin.get(login) ?? []), folder]);
    }
    const resolveRepo = (folder: string) => repos.get(folder);
    return Promise.all([...byLogin].map(async ([login, list]) => ({ folders: list, gh: ghWith(await ghEnvFor(login || undefined, this.githubToken ?? readToken)), resolveRepo })));
  },
};

export type GithubLoginsPart = RunnerPart<typeof githubLoginsPart>;
