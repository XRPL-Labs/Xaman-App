#!/usr/bin/env bash
# Checks the permissions of a built APK (its merged manifest: the app and all libraries) against
# android/expected-release-permissions.txt. Exits 1 and lists the difference when a permission is in the APK
# but not in the list (a library or a change brought it in), or in the list but not in the APK.
#
#   scripts/check-apk-permissions.sh <apk> [<apk> ...]
#
# Needs aapt2 from the Android SDK build-tools ($ANDROID_HOME, $ANDROID_SDK_ROOT or ~/Library/Android/sdk).

set -eo pipefail

[ $# -gt 0 ] || { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit 2; }

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIST="$ROOT/android/expected-release-permissions.txt"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
AAPT2="$(ls -d "$SDK"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1)"
[ -x "$AAPT2" ] || { echo "aapt2 not found under $SDK/build-tools" >&2; exit 2; }

expected="$(grep -v '^#' "$LIST" | sed 's/[[:space:]]*$//' | grep -v '^$' | sort -u)"
failed=0
for apk in "$@"; do
    [ -f "$apk" ] || { echo "no such file: $apk" >&2; exit 2; }
    found="$("$AAPT2" dump permissions "$apk" | sed -n "s/^uses-permission: name='\([^']*\)'.*/\1/p" | sort -u)"
    extra="$(comm -13 <(echo "$expected") <(echo "$found"))"
    missing="$(comm -23 <(echo "$expected") <(echo "$found"))"
    if [ -z "$extra" ] && [ -z "$missing" ]; then
        echo "[✓] $(basename "$apk"): $(echo "$found" | wc -l | tr -d ' ') permissions, as expected"
    else
        failed=1
        echo "[✗] $(basename "$apk"): the permissions are not the expected ones"
        [ -z "$extra" ] || echo "$extra" | sed 's/^/    in the APK, not in the list: /'
        [ -z "$missing" ] || echo "$missing" | sed 's/^/    in the list, not in the APK: /'
    fi
done
exit $failed
