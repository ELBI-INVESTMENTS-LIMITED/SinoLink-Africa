#!/usr/bin/env bash
# Checks a built Android APK against the hardening promised in docs/security/masvs-l1-checklist.md.
#
#   ops/check-apk.sh mobile/build/app/outputs/flutter-apk/app-buyer-release.apk release
#   ops/check-apk.sh mobile/build/app/outputs/flutter-apk/app-buyer-debug.apk   debug
#
# It reads the merged manifest that actually ships, which is what matters: a plugin can add permissions or exported
# components that no file in this repository mentions. Needs aapt2 from the Android SDK build-tools.
set -uo pipefail

APK="${1:?usage: check-apk.sh <apk> <release|debug>}"
KIND="${2:?usage: check-apk.sh <apk> <release|debug>}"

AAPT2="${AAPT2:-}"
if [ -z "$AAPT2" ]; then
  for root in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/AppData/Local/Android/Sdk" "$HOME/Android/Sdk"; do
    [ -n "$root" ] && AAPT2="$(ls -d "$root"/build-tools/*/aapt2* 2>/dev/null | sort -V | tail -1)" && [ -n "$AAPT2" ] && break
  done
fi
[ -x "$AAPT2" ] || [ -f "$AAPT2" ] || { echo "aapt2 not found; set AAPT2 or ANDROID_HOME"; exit 2; }

BADGING="$("$AAPT2" dump badging "$APK" 2>&1)"
MANIFEST="$("$AAPT2" dump xmltree --file AndroidManifest.xml "$APK" 2>&1)"
fail=0
check() { if [ "$2" = "yes" ]; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }
yn() { [ "$1" = "0" ] && echo yes || echo no; }

# Permissions: the network, plus exactly what Firebase push (FR-NOT-02) needs and nothing else. Anything not listed fails:
#   INTERNET, ACCESS_NETWORK_STATE   reach the API; FCM checks connectivity
#   POST_NOTIFICATIONS               show a push on Android 13+ (the user is asked)
#   WAKE_LOCK                        FCM holds it briefly while handling a message
#   c2dm.permission.RECEIVE          lets Google Play services deliver a push to this app
# AndroidX adds one signature-level permission of its own, ignored below.
EXPECTED_PERMS="android.permission.ACCESS_NETWORK_STATE android.permission.INTERNET android.permission.POST_NOTIFICATIONS android.permission.WAKE_LOCK com.google.android.c2dm.permission.RECEIVE"
PERMS="$(echo "$BADGING" | grep -oE "uses-permission: name='[^']+'" | sed "s/uses-permission: name='//; s/'//" | grep -v "\.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION$" | sort -u | tr '\n' ' ')"
check "only the expected permissions are requested (found: ${PERMS:-none})" "$([ "${PERMS% }" = "$EXPECTED_PERMS" ] && echo yes || echo no)"

check "backups are off (allowBackup=false)" "$(echo "$MANIFEST" | grep -q "allowBackup.*=false" && echo yes || echo no)"
check "cleartext traffic is off (usesCleartextTraffic=false)" "$(echo "$MANIFEST" | grep -q "usesCleartextTraffic.*=false" && echo yes || echo no)"
check "a network security config is set" "$(echo "$MANIFEST" | grep -q "networkSecurityConfig" && echo yes || echo no)"
check "data extraction rules are set" "$(echo "$MANIFEST" | grep -q "dataExtractionRules" && echo yes || echo no)"

# Exported components: the launcher activity; AndroidX's profile installer (protected by the DUMP permission); and the
# two Firebase Messaging receivers (each protected by c2dm.permission.SEND, which only Google Play services holds).
EXPORTED="$(echo "$MANIFEST" | grep -c "exported.*=true")"
check "no more than 4 exported components (found $EXPORTED)" "$([ "$EXPORTED" -le 4 ] && echo yes || echo no)"
# Every exported component other than the launcher must be guarded by a permission, so nothing else can call it.
UNGUARDED="$(echo "$MANIFEST" | awk '/E: (activity|service|receiver|provider)/ {if (op && ex && !pm) n++; op=1; ex=0; pm=0} /exported.*=true/ {ex=1} /android:permission/ {pm=1} END {if (op && ex && !pm) n++; print n+0}')"
check "all exported components except the launcher are permission-protected (unprotected: $UNGUARDED, the launcher is allowed 1)" "$([ "$UNGUARDED" -le 1 ] && echo yes || echo no)"

if [ "$KIND" = "release" ]; then
  check "the app is not debuggable" "$(yn "$(echo "$MANIFEST" | grep -c debuggable)")"
  # The debug-only exception for the emulator must not ship. Resource names are shrunk in release builds, so find the
  # file through the resource table.
  NSC="$("$AAPT2" dump resources "$APK" 2>&1 | grep -A3 "xml/network_security_config" | grep -oE "\(file\) [^ ]+" | head -1 | awk '{print $2}')"
  DOMAINS="$("$AAPT2" dump xmltree --file "$NSC" "$APK" 2>&1 | grep -c "domain-config")"
  check "the network config has no domain exceptions (cleartext is not allowed for any host)" "$(yn "$DOMAINS")"
  check "the network config forbids cleartext" "$("$AAPT2" dump xmltree --file "$NSC" "$APK" 2>&1 | grep -q "cleartextTrafficPermitted=false" && echo yes || echo no)"
else
  check "debug build allows the emulator exception only (domain-config present)" "$("$AAPT2" dump xmltree --file res/xml/network_security_config.xml "$APK" 2>&1 | grep -q "domain-config" && echo yes || echo no)"
fi

[ "$fail" = 0 ] && echo "APK CHECK PASSED" || { echo "APK CHECK FAILED"; exit 1; }
