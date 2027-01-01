# How the Mac download is signed

`threadbear-mac-arm64.zip` on each GitHub release is signed with Mike's Apple
Developer ID and notarized by Apple, so macOS shows whose it is and opens it without a
warning. The builds on Mike's own Macs aren't these: `make-bundle.sh` signs them with
his development certificate.

`.github/workflows/mac-release.yml` builds the app with no credentials, then hands it to
its `sign` job. That checks the zip is the exact one built, and runs
`desktop/scripts/sign-mac-release.sh` from main. The script puts the certificate in a
throwaway keychain, signs, waits for Apple to accept the app, staples Apple's ticket to
it (so it opens offline too) and asks macOS itself whether it would open it. If any of
that fails there's no Mac download for that release, never an unsigned one.

The app has the hardened runtime Apple asks for, with two exceptions:

- Both programs may load libraries this team didn't sign, unsigned ones included. That's
  for Chromium, which the app
  downloads and checks against its own SHA-256 as it installs it
  (`desktop/core/src/web_runtime.rs`), not each time it loads it.
- The web helper, which runs pages' JavaScript, may make code as it runs (JIT).

## Setting it up

The secrets are in a GitHub environment, `mac-release`. Its deployment rule must allow
the branch `main` and nothing else (no tags, no patterns), as that is what keeps every
other branch's workflows from them:

| Secret | What it is |
| --- | --- |
| `MAC_CERTIFICATE_P12` | A Developer ID Application certificate with its private key, as a password-protected .p12, in base64 |
| `MAC_CERTIFICATE_PASSWORD` | That file's password |
| `MAC_NOTARY_KEY` | An App Store Connect team API key (the .p8's text) with the Developer role, used for nothing else |
| `MAC_NOTARY_KEY_ID`, `MAC_NOTARY_ISSUER_ID` | That key's id, and the team's issuer id |

Only the Apple account's holder can make a Developer ID certificate
([Apple's guide](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)),
and an account gets five. Revoking one makes macOS refuse every app signed with it, so
to replace one that's running out, make another and leave the old one be. A leaked one
is what revoking is for.

A fork signs with its own: set the environment up as above, change `team` (and
`bundle_id`, if it has its own) in `sign-mac-release.sh`, and put its repo in
`mac-release.yml`'s `github.repository` checks, which otherwise skip the whole thing.
