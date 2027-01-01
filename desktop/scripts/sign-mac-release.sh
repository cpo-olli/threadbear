#!/bin/bash
# Signs the Mac download with Mike's Developer ID and has Apple notarize it, so
# macOS knows whose it is and opens it without a warning (Daybreak 213).
# docs/mac-release-signing.md has the setup. Runs in mac-release.yml's sign job,
# which has checked the zip against the build's SHA-256 first; nothing in the
# app is run here. Any step failing stops it, with no unsigned zip to fall back on.
#   sign-mac-release.sh <unsigned zip> <output folder>
set -euo pipefail
zip="${1:?usage: sign-mac-release.sh <unsigned zip> <output folder>}"
out="${2:?usage: sign-mac-release.sh <unsigned zip> <output folder>}"
: "${MAC_CERTIFICATE_P12:?}" "${MAC_CERTIFICATE_PASSWORD:?}" "${MAC_NOTARY_KEY:?}" "${MAC_NOTARY_KEY_ID:?}" "${MAC_NOTARY_ISSUER_ID:?}"
# Still set here, but no longer handed to every program this runs.
export -n MAC_CERTIFICATE_P12 MAC_CERTIFICATE_PASSWORD MAC_NOTARY_KEY MAC_NOTARY_KEY_ID MAC_NOTARY_ISSUER_ID
# A certificate from any other team is refused below. A fork sets its own.
team=4DTAZSZL6B
bundle_id=com.mikerosoft.threadbear.desktop
here="$(cd "$(dirname "$0")" && pwd)"

umask 077
work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/threadbear-sign.XXXXXX")"
keychain="$work/signing.keychain-db"
# Read before anything is changed, so a failure here can't end in cleanup
# putting back an empty list.
listed="$(security list-keychains -d user)"
searched=()
while IFS= read -r k; do [ -z "$k" ] || searched+=("$k"); done <<< "$(sed -E 's/^ *"//; s/"$//' <<< "$listed")"
cleanup() {
  security list-keychains -d user -s ${searched[@]+"${searched[@]}"} || true
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

ditto -x -k "$zip" "$work/app"
app="$work/app/Threadbear.app"
helper="$app/Contents/MacOS/threadbear-web-helper"
[ -f "$app/Contents/MacOS/threadbear-gpui" ] && [ -f "$helper" ] || { echo "No Threadbear.app in $zip." >&2; exit 2; }

# A keychain of its own, gone when this ends. codesign finds the certificate's
# chain only through the search list, so it goes on that meanwhile.
keychain_password="$(openssl rand -hex 32)"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security list-keychains -d user -s "$keychain" ${searched[@]+"${searched[@]}"}
printf '%s' "$MAC_CERTIFICATE_P12" | base64 --decode > "$work/certificate.p12"
security import "$work/certificate.p12" -k "$keychain" -P "$MAC_CERTIFICATE_PASSWORD" -T /usr/bin/codesign >/dev/null
rm "$work/certificate.p12"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain" >/dev/null
# Read whole first: stopping at the first match can break the pipe and end this.
identities="$(security find-identity -v -p codesigning "$keychain")"
identity="$(awk -v team="($team)" '!found && /"Developer ID Application:/ && !/CSSMERR_/ && index($0, team) { print $2; found = 1 }' <<< "$identities")"
[ -n "$identity" ] || { echo "The certificate isn't a Developer ID Application one of team $team." >&2; exit 1; }

# Inside out. Both load Chromium, which isn't signed by this team, so both may
# load libraries that aren't; only the helper runs pages' JavaScript, so only it may make code as it goes.
sign() { codesign --force --timestamp --options runtime --keychain "$keychain" --sign "$identity" "$@"; }
sign --identifier "$bundle_id.web-helper" --entitlements "$here/mac-release-helper.entitlements" "$helper"
sign --entitlements "$here/mac-release.entitlements" "$app"
# The OID is Apple's mark on a Developer ID Application certificate.
requirement="=anchor apple generic and identifier \"$bundle_id\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = \"$team\""
codesign --verify --deep --strict -R "$requirement" "$app"

printf '%s\n' "$MAC_NOTARY_KEY" > "$work/notary.p8"
notary=(--key "$work/notary.p8" --key-id "$MAC_NOTARY_KEY_ID" --issuer "$MAC_NOTARY_ISSUER_ID")
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/notarize.zip"
# Its exit code is 0 for a refusal too, so the status decides.
xcrun notarytool submit "$work/notarize.zip" "${notary[@]}" --wait --timeout 45m --output-format json > "$work/notary.json"
read -r id status < <(/usr/bin/python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d.get("id","none"), d.get("status","none"))' "$work/notary.json")
echo "Apple's notarization $id: $status"
if [ "$status" != Accepted ]; then
  xcrun notarytool log "$id" "${notary[@]}" >&2 || true
  exit 1
fi
# The ticket goes in the app, where every user of a Mac must be able to read it.
umask 022
xcrun stapler staple "$app"
xcrun stapler validate "$app"
codesign --verify --deep --strict -R "$requirement" "$app"
spctl --assess --type execute --verbose=2 "$app"

mkdir -p "$out"
ditto -c -k --sequesterRsrc --keepParent "$app" "$out/threadbear-mac-arm64.zip"
sha="$(shasum -a 256 "$out/threadbear-mac-arm64.zip" | awk '{print $1}')"
printf '%s  threadbear-mac-arm64.zip\n' "$sha" > "$out/threadbear-mac-arm64.sha256"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "sha256=$sha" >> "$GITHUB_OUTPUT"; fi
