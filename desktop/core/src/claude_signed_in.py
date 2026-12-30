# Whether somebody signed in to this very login, asked before a year-long
# token is made for it (sign_in.rs): argv is the claude binary, the login's
# folder and, for the main login, the ~/.claude.json beside it.
#
# `claude auth status` also says signed in for a key, a token, a cloud provider
# or a helper of the person's own, whatever the login's folder holds, and a
# token made on that would wait there for whoever signs in next. So its answer
# is read by the rules of signedInThere in runner/src/new-logins.ts, and
# shared/cases/signed-in.json holds both to them.
#
# Prints the email it's signed in as, if the CLI says, on one line. Exits 0 when
# it's signed in, 3 when nobody is, and anything else when it can't tell.
import json
import os
import subprocess
import sys

OTHER_CREDENTIALS = {
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
}
CONSOLE_KEY = "/login managed key"
CANT_TELL = 2
NOBODY = 3

cli, login, *beside = sys.argv[1:]


def same_folder(a, b):
    try:
        # The main login's may not be there yet (claude_token.py makes it).
        return os.path.realpath(a) == os.path.realpath(b) or os.path.samefile(a, b)
    except (OSError, ValueError):
        return False


def email_in(profile):
    try:
        with open(profile, encoding="utf-8") as f:
            found = json.load(f)["oauthAccount"]["emailAddress"]
    except (OSError, ValueError, LookupError, TypeError):
        return None
    return found if isinstance(found, str) and found else None


try:
    said = subprocess.run(
        [cli, "auth", "status", "--json"],
        env={k: v for k, v in os.environ.items() if k not in OTHER_CREDENTIALS},
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=60,
    ).stdout
    answer = json.loads(said)
except (OSError, ValueError, subprocess.SubprocessError):
    sys.exit(CANT_TELL)
if not isinstance(answer, dict):
    sys.exit(CANT_TELL)
if answer.get("loggedIn") is False:
    sys.exit(NOBODY)

console_key = answer.get("apiKeySource") == CONSOLE_KEY
if "authMethod" not in answer:
    own = "apiKeySource" not in answer or console_key
else:
    method = answer["authMethod"]
    own = method == "claude.ai" or (method == "api_key" and console_key)
folder = answer.get("configDirectory")
email = answer.get("email")
if isinstance(folder, str):
    here = same_folder(folder, login)
else:
    # An older CLI doesn't say which folder it read, and a wrapper may have read
    # one of its own: this one has to show who signed in.
    held = next(filter(None, map(email_in, [os.path.join(login, ".claude.json"), *beside])), None)
    here = held is not None
    email = email or held
if answer.get("loggedIn") is not True or not own or not here:
    sys.exit(CANT_TELL)

if isinstance(email, str):
    print("".join(c if c.isprintable() else " " for c in email).strip()[:200])
