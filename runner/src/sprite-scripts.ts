// What Cloud runs in a thread's Sprite besides its Claude (cloud-sprites.ts):
// getting its repo ready, the right Claude, files of the user's, and the look
// at whether anything in it would be lost. Each is one command, so what it
// needs goes in its arguments, which the Sprite's list of what's running
// shows; the GitHub token is in its environment, which that doesn't.
//
// Each argument may be 8 KB at most, and none of them empty.

/** Where the Sprite keeps what Threadbear puts there, from its home. */
const OURS = '.local/share/threadbear';

const ok = 'set -u; ours="$HOME/' + OURS + '"; mkdir -p "$ours"\n';

/**
 * The repo cloned at `top`, on the first of its branches that origin has. Says
 * `on <branch>` (nothing for a repo with no commits), then `sub yes` when the
 * part of it the thread is for is there. Run again, it's as it was.
 * Arguments: top, origin, subfolder, name, email, then branches; `.` for no
 * subfolder and `-` for no name or email.
 */
export const SETUP = ok + `
top=$1 origin=$2 sub=$3 name=$4 email=$5; shift 5
up=$(dirname "$top")
sudo mkdir -p "$up" && sudo chown "$(id -u):$(id -g)" "$up" || exit 30
[ "$name" = - ] || git config --global user.name "$name"
[ "$email" = - ] || git config --global user.email "$email"
# The image's own notes and settings for Claude: the user's go there instead.
[ -e "$ours/thread" ] || rm -rf "$HOME/.claude"
if [ ! -d "$top/.git" ]; then
  tmp=$(mktemp -d "$ours/clone.XXXXXX")
  git clone --quiet --no-checkout --no-recurse-submodules -- "$origin" "$tmp/repo" || exit 31
  cd "$tmp/repo" || exit 30
  # Origin's tags as they are now: one it moves later isn't the thread's.
  git for-each-ref --format='update refs/threadbear/had/tags/%(refname:lstrip=2) %(objectname)' refs/tags | git update-ref --stdin || exit 30
  said=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD); said=\${said#origin/}
  on=
  for b in "$@" "$said" main master; do
    case $b in ''|-*) continue;; esac
    git rev-parse --verify --quiet "refs/remotes/origin/$b^{commit}" >/dev/null && on=$b && break
  done
  if [ -n "$on" ]; then
    git checkout --quiet -B "$on" --track "refs/remotes/origin/$on" || exit 32
    [ -z "$said" ] || [ "$said" = "$on" ] || git update-ref -d "refs/heads/$said"
  elif [ -n "$(git for-each-ref --count=1 refs/remotes/origin)" ]; then exit 33
  fi
  cd / && mv "$tmp/repo" "$top" && rmdir "$tmp" || exit 30
fi
printf '%s\\n' "$top" "$origin" "$1" > "$ours/thread"
cd "$top" || exit 30
git rev-parse --verify --quiet HEAD >/dev/null && echo "on $(git symbolic-ref --quiet --short HEAD)"
[ ! -d "$top/$sub" ] || case "$(realpath "$top/$sub")/" in "$(realpath "$top")"/*) echo 'sub yes';; esac
`;

/** Where a version of Claude goes, from home. */
export const claudeAt = (version: string): string => `${OURS}/claude-${version}`;

/**
 * This version of Claude Code, from Anthropic's own downloads, as
 * scripts/cloud-tools.sh gets the Cloud machine's: about 5 seconds. Says `yes`
 * once it's there. Argument: the version.
 */
export const CLAUDE = ok + `
v=$1 f="$ours/claude-$1"
if [ ! -x "$f" ]; then
  case $(uname -m) in x86_64) arch=linux-x64;; aarch64) arch=linux-arm64;; *) exit 1;; esac
  from=https://downloads.claude.ai/claude-code-releases/$v
  tmp=$(mktemp "$ours/.claude.XXXXXX")
  sum=$(curl -fsSL --max-time 30 "$from/manifest.json" | jq -er --arg a "$arch" '.platforms[$a].checksum') &&
    curl -fsSL --max-time 240 -o "$tmp" "$from/$arch/claude" &&
    echo "$sum  $tmp" | sha256sum -c --quiet - && chmod 755 "$tmp" && mv "$tmp" "$f"
  rm -f "$tmp"
  [ -x "$f" ] && find "$ours" -maxdepth 1 -name 'claude-*' ! -name "claude-$v" -delete
fi
[ -x "$f" ] && echo yes
`;

/** Where what's packed for UNPACK waits, for a moment. */
export const STAGED = '/tmp/threadbear-files-';

/**
 * Files put in place from a packed list (cloud-sprites.ts, put), which goes
 * whatever comes of it. Each is [bytes, mode, whether it's the agent's own].
 * With a second argument, a list of what it put there last time is kept at it,
 * and what's no longer in it goes too. As root, since some belong where only
 * the Cloud machine's own user could write; what's under home is the agent's.
 */
export const UNPACK = `
trap 'sudo rm -f "$1"' EXIT
# (Its own path: the one on PATH is a link to a version manager.)
sudo "$(node -p process.execPath)" -e '
const fs = require("node:fs"), path = require("node:path");
const [from, list, home, uid, gid] = process.argv.slice(1);
const files = JSON.parse(require("node:zlib").gunzipSync(fs.readFileSync(from)));
let old = [];
try { old = JSON.parse(fs.readFileSync(list, "utf8")); } catch {}
for (const f of old) if (!(f in files)) fs.rmSync(f, { force: true });
const own = (p, always) => (always || p.startsWith(home + "/")) && fs.lchownSync(p, +uid, +gid);
const put = (f, bytes, mode, mine) => {
  const made = fs.mkdirSync(path.dirname(f), { recursive: true });
  for (let d = path.dirname(f); made && d.length >= made.length; d = path.dirname(d)) own(d);
  fs.rmSync(f, { force: true });
  fs.writeFileSync(f, bytes, { flag: "wx", mode: 0o600 });
  own(f, mine);
  fs.chmodSync(f, mode);
};
for (const [f, [b, mode, mine]] of Object.entries(files)) put(f, Buffer.from(b, "base64"), mode, mine);
if (list) put(list, JSON.stringify(Object.keys(files)), 0o644);
' "$1" "\${2:-}" "$HOME" "$(id -u)" "$(id -g)"
`;

/**
 * Answers to ask_secret that have been there a day go, as they do on Cloud
 * (secrets.ts), and anything UNPACK never got to. Says `left` while some have
 * longer to go. Arguments: the folders they're in.
 */
export const EXPIRE = `
sudo find ${STAGED}* -maxdepth 0 -mmin +10 -delete 2>/dev/null
for d; do
  [ -d "$d" ] && [ ! -L "$d" ] || continue
  sudo find "$d" -mindepth 1 -maxdepth 1 -type f -mmin +1439 -delete
  [ -z "$(sudo find "$d" -mindepth 1 -maxdepth 1 -type f -print -quit)" ] || echo left
done
`;

/** Which of its arguments, one a line, aren't there. */
export const MISSING = 'for f; do [ -e "$f" ] || printf "%s\\n" "$f"; done';

/** A file's bytes, a regular one's and no more than the first argument of them. */
export const READ = '[ -f "$2" ] || exit 3; [ "$(wc -c < "$2")" -le "$1" ] || exit 4; cat -- "$2"';

/** Its commits and changes, for the done card: `<files not committed> <commits no remote has>`. */
export const LOOSE = 'cd "$1" && git remote | grep -q . && echo "$(git status --porcelain --untracked-files=all | wc -l) $(git rev-list --count HEAD --not --remotes)"';

/** Why a Sprite has to stay: what KEPT says, in words. */
export const WHY = {
  read: "git couldn't read it",
  changes: "it has changes that aren't committed",
  submodules: 'it has submodules checked out',
  overlooked: 'git was told to overlook changes to some of its files',
  worktree: 'it has a git worktree of its own',
  stash: 'it has stashed changes',
  origin: "Cloud couldn't ask origin what it has",
  tag: "it has a tag that isn't on origin",
  commits: "it has commits that aren't on origin",
  repo: 'there is another git repo in its Sprite',
  files: 'there are files beside it in its Sprite',
} as const;

/**
 * Whether everything in a Sprite is on origin, as origin says now: `ok`, or
 * `keep <why>`. The rules are cloud-copies.ts's (whyKept), which looks at a
 * copy on Cloud's own machine. One script, as each command from there is a
 * trip; and with two rules more, since a Sprite takes everything in it along:
 * no other repo anywhere in it, and no files left beside the checkout or in
 * the home folder.
 *
 * Arguments: top, origin, the branch it started on. With none, it goes by what
 * SETUP noted, and a Sprite SETUP never finished in has only to be empty.
 */
export const KEPT = ok + `
top=\${1:-} origin=\${2:-} base=\${3:-}
if [ -z "$top" ] && [ -f "$ours/thread" ]; then { read -r top; read -r origin; read -r base; } < "$ours/thread"; fi
export GIT_OPTIONAL_LOCKS=0
keep() { echo "keep $1"; exit 0; }
asked=refs/threadbear/origin
unsaved() {
  [ -d "$top/.git" ] && [ ! -L "$top/.git" ] && cd "$top" && [ "$(git rev-parse --show-toplevel)" = "$top" ] || keep read
  s=$(git status --porcelain --untracked-files=normal --ignore-submodules=none | head -c 1; exit \${PIPESTATUS[0]}) || [ -n "$s" ] || keep read
  [ -z "$s" ] || keep changes
  v=$(git ls-files -v) || keep read
  ! grep -q '^[a-zS] ' <<< "$v" || keep overlooked
  [ ! -d .git/modules ] || keep submodules
  git ls-files --stage -z > "$tmp" || keep read
  while IFS= read -r -d '' l; do
    case $l in '160000 '*) p=\${l#*$'\\t'}; [ ! -e "$p" ] && [ ! -L "$p" ] || { [ -d "$p" ] && [ ! -L "$p" ] && [ -z "$(ls -A "$p")" ]; } || keep submodules;; esac
  done < "$tmp"
  [ "$(git worktree list --porcelain | grep -c '^worktree ')" = 1 ] || keep worktree
  ! git rev-parse --verify --quiet refs/stash >/dev/null || keep stash
}
landed() {
  main=$asked/heads/$base
  git merge-base --is-ancestor "$1" "$main" 2>/dev/null && return 0
  if [ "$(git rev-list --merges --count "$main..$1" 2>/dev/null)" = 0 ]; then
    c=$(git cherry "$main" "$1") && [ -n "$c" ] && ! grep -qv '^- ' <<< "$c" && return 0
  fi
  t=$(git merge-tree --write-tree "$main" "$1" 2>/dev/null) || return 1
  [ -n "$t" ] && [ "$(head -n 1 <<< "$t")" = "$(git rev-parse "$main^{tree}")" ]
}
notOnOrigin() {
  head=$(git rev-parse --verify --quiet HEAD) || keep read
  refs=$(git for-each-ref --format='%(objectname) %(refname)') || keep read
  ids=$head
  while read -r id ref; do
    case $ref in
      '') ;;
      refs/tags/*)
        t=\${ref#refs/}
        [ "$(git rev-parse --verify --quiet "$asked/$t")" = "$id" ] || [ "$(git rev-parse --verify --quiet "refs/threadbear/had/$t")" = "$id" ] || keep tag;;
      refs/remotes/*|refs/threadbear/*) ;;
      *) ids="$ids $id";;
    esac
  done <<< "$refs"
  for id in $(tr ' ' '\\n' <<< "$ids" | sort -u); do
    n=$(git rev-list --count --max-count=1 "$id^{commit}" --not "--glob=$asked") || keep commits
    [ "$n" = 0 ] || landed "$id" || keep commits
  done
}
beside() {
  [ -z "$(find "$HOME" -mindepth 1 -maxdepth 1 ! -name '.*' ! -name go ! -name node_modules -print -quit)" ] || keep files
  [ -z "$top" ] || [ -z "$(find "$(dirname "$top")" -mindepth 1 -maxdepth 1 ! -path "$top" -print -quit)" ] || keep files
  # On every disk there, but not what's another machine's. A bare one has no
  # .git, only what would be in it.
  sudo find / \\( -fstype nfs -o -fstype nfs4 -o -fstype cifs -o -fstype smb3 -o -fstype fuse.sshfs -o -path /proc -o -path /sys -o -path /usr -o -path /opt -o -path "$HOME/.cache" -o -path "$HOME/.cargo" -o -path "$HOME/.claude/plugins" -o -path "$top/.git" -o -path "$ours/clone.*" \\) -prune \\
    -o \\( -name .git -o -type d -name objects -execdir test -d refs -a -e HEAD \\; \\) -print -quit > "$tmp" || keep read
  [ ! -s "$tmp" ] || keep repo
}
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
if [ -n "$top" ]; then
  unsaved
  git fetch --quiet --prune --no-prune-tags --no-tags --no-recurse-submodules --refmap= "$origin" "+refs/heads/*:$asked/heads/*" "+refs/tags/*:$asked/tags/*" 2>/dev/null || keep origin
  unsaved
  notOnOrigin
fi
beside
[ -z "$top" ] || unsaved
echo ok
`;
