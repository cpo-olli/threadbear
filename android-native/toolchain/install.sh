#!/usr/bin/env bash
# The JDK and Android SDK for GitHub's Android jobs, each checked against the
# SHA-256 in pins.txt before any of it is unpacked, so a swapped download
# stops the build instead of ending up in a signed APK. Gradle's own download
# is pinned in gradle-wrapper.properties, and the libraries and plugins in
# gradle/verification-metadata.xml (docs/android-native.md, "Releases").
#   ./install.sh <empty folder>    Linux x64 only; sets JAVA_HOME and ANDROID_HOME for later steps
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
to="${1:?usage: install.sh <empty folder>}"
mkdir -p "$to"
[ -z "$(ls -A "$to")" ] || { echo "$to isn't empty." >&2; exit 2; }
to="$(cd "$to" && pwd)"
mkdir "$to/downloads"

files=()
while read -r sha url || [ -n "$sha" ]; do
  case "$sha" in ''|'#'*) continue ;; esac
  file="$to/downloads/$(basename "$url")"
  curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 --retry-all-errors -o "$file" "$url"
  echo "$sha  $file" | sha256sum --check --strict -
  files+=("$file")
done < "$here/pins.txt"
[ "${#files[@]}" = 3 ] || { echo "pins.txt should have three downloads: the JDK, the platform and the build tools." >&2; exit 2; }

mkdir -p "$to/jdk" "$to/sdk/platforms" "$to/sdk/build-tools"
tar -xzf "${files[0]}" -C "$to/jdk" --strip-components=1
unzip -q "${files[1]}" -d "$to/sdk/platforms"
unzip -q "${files[2]}" -d "$to/sdk/build-tools"
mv "$to/sdk/build-tools/android-16" "$to/sdk/build-tools/36.0.0"
# sdkmanager writes this file as it installs a platform, and Gradle needs it to
# know 37.0 from its folder.
cp "$here/platform-package.xml" "$to/sdk/platforms/android-37.0/package.xml"
rm -r "$to/downloads"

# ANDROID_SDK_ROOT too: the runner image sets it to its own SDK, and Gradle
# stops when the two disagree.
settings="JAVA_HOME=$to/jdk
ANDROID_HOME=$to/sdk
ANDROID_SDK_ROOT=$to/sdk"
if [ -n "${GITHUB_ENV:-}" ]; then echo "$settings" >> "$GITHUB_ENV"; else echo "$settings"; fi
