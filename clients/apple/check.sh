#!/bin/bash
# Dictation's engine (Speech/), on this Mac, with no microphone: it hears a
# sentence spoken by `say`, with a pause in it, and nothing in a silence.
# Needs macOS 26 and Apple's English speech model; without the model it
# says so and stops, since fetching it is a download.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

xcrun --sdk macosx swiftc -swift-version 5 -O -target "$(uname -m)-apple-macos26.0" \
  -o "$work/speech-check" Speech/*.swift SpeechCheck/*.swift

status=$("$work/speech-check" status)
if ! grep -q "^speech en_US: \(installed\)$" <<<"$status"; then
  echo "The English speech model is not on this Mac:" >&2
  echo "$status" >&2
  exit 3
fi

say -v Samantha -o "$work/spoken.aiff" "Run the tests. [[slnc 2500]] Then open the file."
say -v Samantha -o "$work/silence.aiff" "[[slnc 3000]]"
heard=$("$work/speech-check" "$work/spoken.aiff")
echo "$heard"
grep -qi "run the tests" <<<"$heard" || { echo "The first sentence is missing." >&2; exit 1; }
grep -qi "open the file" <<<"$heard" || { echo "The words after the pause are missing." >&2; exit 1; }
quiet=$("$work/speech-check" "$work/silence.aiff")
echo "$quiet"
[[ $(tail -1 <<<"$quiet") =~ ^text\ *$ ]] || { echo "It heard words in a silence." >&2; exit 1; }
