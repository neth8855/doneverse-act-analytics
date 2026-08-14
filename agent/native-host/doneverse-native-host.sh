#!/bin/bash
# Registered as the Chrome Native Messaging host's "path" for
# com.doneverse.agent (written by
# agent/Sources/DoneverseAgent/NativeMessagingSetup.swift, via
# `DoneverseAgent --setup-native-messaging <extension-id>`).
#
# Chrome execs this file directly and talks length-prefixed JSON over its
# stdin/stdout — this wrapper just forwards to the real agent binary with a
# marker flag so the one `DoneverseAgent` binary can tell "I'm being spawned
# as a native messaging host by Chrome" apart from "I'm being launched as the
# menu bar app" (see main.swift's argv dispatch).
#
# A wrapper script (rather than pointing Chrome straight at the binary)
# means rebuilding the binary in place doesn't require re-registering the
# host manifest — only moving the repo does.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec "$DIR/.build/debug/DoneverseAgent" --native-messaging-host "$@"
