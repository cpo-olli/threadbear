#!/bin/zsh
# Runs the iPhone app's UI tests (ios/ThreadbearUITests: real taps and scrolls
# on the sample threads) in simulators of this checkout's own on a remote Mac.
# In a fork, set THREADBEAR_STORIES_IOS_HOST to that Mac's SSH name.
#
#   ios/scripts/ui-tests.sh [test]     all of them, or one, as Suite/test
#
# DuoTests, which fold and unfold it, run on an iPhone Duo and the rest on a
# Pro Max. SIM_DEVICE runs the ones asked for on that kind of iPhone instead.
set -euo pipefail

if [[ "${1:-}" == --here ]]; then
  # On the test Mac, from this script's copy there.
  ROOT=${2:A} ONLY=$3 NAME=$4 DEVICE=${5:-}
  cd "$ROOT/src/ios"
  # run <kind of iPhone, or none for a Pro Max> <xcodebuild's choice of tests>...
  run() {
    local device=$1 sim result=$ROOT/result${1:+-duo}.xcresult log=$ROOT/log${1:+-duo} ok=0
    shift
    sim=$(SIM_NAME="$NAME${device:+ $device}" SIM_DEVICE=$device scripts/sim.sh)
    # In a function, zsh runs this as the function ends.
    trap "xcrun simctl shutdown $sim 2>/dev/null || true" EXIT
    rm -rf "$result"
    ../scripts/one-build.sh xcodebuild -project Threadbear.xcodeproj -scheme Threadbear -configuration Debug -destination "id=$sim" \
      -derivedDataPath "$ROOT/dd" -resultBundlePath "$result" "$@" -parallel-testing-enabled NO test >"$log" 2>&1 || ok=$?
    grep -iE "error:|Test Case .*(passed|failed|skipped)|\*\* TEST" "$log" || tail -40 "$log"
    return $ok
  }
  duo=ThreadbearUITests/DuoTests failed=0
  case "$DEVICE:$ONLY" in
    :$duo*) run "iPhone Duo" -only-testing:"$ONLY" || failed=1 ;;
    :ThreadbearUITests)
      run "" -only-testing:"$ONLY" -skip-testing:"$duo" || failed=1
      run "iPhone Duo" -only-testing:"$duo" || failed=1 ;;
    *) run "$DEVICE" -only-testing:"$ONLY" || failed=1 ;;
  esac
  exit $failed
fi

cd "$(dirname "$0")/../.."
host=${THREADBEAR_STORIES_IOS_HOST:-}
own=0
# Git fetches from the first URL when origin has several.
origin=$(git config --get-all remote.origin.url 2>/dev/null | sed -n '1p' || true)
# Match GitHub URLs as repoKey does, before Git rewrites SSH aliases.
upstream='^(https://([^/@]+@)?github\.com/|ssh://git@github\.com/|git@github\.com:)mikecann/threadbear(\.git)?/?$'
if [[ ${origin:l} =~ $upstream ]]; then
  own=1
  host=${host:-tinker-desk}
fi
if [[ -z "$host" ]]; then
  echo "Set THREADBEAR_STORIES_IOS_HOST to the SSH name of your test Mac." >&2
  exit 2
fi

slot=${PWD:t}
NAME="ui-tests-${slot//[^a-zA-Z0-9._-]/_}"
queue=''
if [[ $own == 1 && "${host##*@}" == tinker-desk ]]; then
  ROOT=/Volumes/TinkerSSD/threadbear-stories/$NAME
  queue='"$HOME/.local/bin/heavy" '
else
  # Two forks can both be checked out as threadbear on the same machine.
  key=$(print -rn -- "$PWD" | cksum)
  NAME="$NAME-${key%% *}"
  ROOT=.cache/threadbear-stories/$NAME
fi
ssh "$host" "mkdir -p '$ROOT/src/scripts'"
rsync -az --delete --exclude .build --exclude xcuserdata ios shared "$host:$ROOT/src/"
rsync -az scripts/one-build.sh "$host:$ROOT/src/scripts/"
ONLY="ThreadbearUITests${1:+/$1}"
DEVICE=${SIM_DEVICE:-}
ssh -o ServerAliveInterval=30 "$host" "${queue}/bin/zsh '$ROOT/src/ios/scripts/ui-tests.sh' --here '$ROOT' ${(qq)ONLY} 'Threadbear Stories $NAME' ${(qq)DEVICE}"
