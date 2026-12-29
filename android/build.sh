#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 4 ]]; then
    echo "Usage: build.sh ANDROID_BUILD_TOOLS_DIRECTORY PRIVATE_KEYSTORE PASSWORD_FILE OUTPUT_APK" >&2
    exit 2
fi
tool_dir=$(realpath "$1")
keystore=$(realpath "$2")
password_file=$(realpath "$3")
output=$(realpath -m "$4")
android_dir=$(cd -- "$(dirname -- "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gradle_bin=${GRADLE_BIN:-"$android_dir/gradlew"}
"$gradle_bin" -p "$android_dir" :app:assembleRelease
mkdir -p "$(dirname "$output")"
input="$android_dir/app/build/outputs/apk/release/app-release-unsigned.apk"
if [[ -x "$tool_dir/apksigner" && -x "$tool_dir/zipalign" ]]; then
    "$tool_dir/zipalign" -P 16 -f 4 "$input" "$tmp/aligned.apk"
    "$tool_dir/apksigner" sign --ks "$keystore" --ks-key-alias moxu \
      --ks-pass "file:$password_file" \
      --v4-signing-enabled false --out "$tmp/signed.apk" "$tmp/aligned.apk"
    "$tool_dir/apksigner" verify --verbose --print-certs "$tmp/signed.apk"
    "$tool_dir/zipalign" -c -P 16 4 "$tmp/signed.apk"
else
    # Compatibility with the previous signing-tool directory.
    mkdir "$tmp/classes"
    javac -cp "$tool_dir/sign.jar" -d "$tmp/classes" "$android_dir/SignApk.java"
    java -cp "$tmp/classes:$tool_dir/sign.jar" SignApk "$input" "$tmp/signed.apk" "$keystore" "$password_file"
fi
mv "$tmp/signed.apk" "$output"
