#!/usr/bin/env bash
# The signed release and the isolated workspace exercise fresh devices of the same size.
set -euo pipefail
echo "$ANDROID_HOME/emulator" >> "$GITHUB_PATH"
sudo setfacl -m "u:$(id -un):rw" /dev/kvm
export ANDROID_USER_HOME="$RUNNER_TEMP/android-data"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
mkdir -p "$ANDROID_AVD_HOME"
image="system-images;android-${1:?Android API level required};google_apis;x86_64"
sdkmanager "emulator" "$image" > "$RUNNER_TEMP/sdk.log"
echo no | avdmanager create avd --name personal_os --package "$image" --device pixel_6 --force
avdmanager list avd
if [[ ! -f "$ANDROID_AVD_HOME/personal_os.ini" ]]; then
  ini=$(find "$HOME" "$RUNNER_TEMP" -type f -name personal_os.ini -print -quit)
  test -n "$ini"
  export ANDROID_AVD_HOME="$(dirname "$ini")"
fi
"$ANDROID_HOME/emulator/emulator" -list-avds | grep -Fx personal_os
"$ANDROID_HOME/emulator/emulator" -avd personal_os -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 3072 > "$RUNNER_TEMP/emulator.log" 2>&1 &
timeout 240s adb wait-for-device || { tail -40 "$RUNNER_TEMP/emulator.log"; exit 1; }
timeout 240s bash -c 'until [[ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]]; do sleep 3; done'
adb shell input keyevent 82
adb shell dumpsys webviewupdate | grep -E 'Current WebView|Preferred WebView' || true
