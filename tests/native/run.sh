#!/usr/bin/env bash
set -eu
cd "$(dirname -- "$0")/../.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
sources=android/src/app/moxu/notebook
java --module jdk.compiler/com.sun.tools.javac.Main -d "$out" "$sources/PdfRange.java" "$sources/ExportStaging.java" "$sources/BackupStaging.java" "$sources/MirrorSegment.java" "$sources/CrashLog.java" tests/native/CrashLogTest.java tests/native/PdfRangeTest.java tests/native/MirrorSegmentTest.java
java -cp "$out" app.moxu.notebook.PdfRangeTest

java -cp "$out" app.moxu.notebook.MirrorSegmentTest

java -cp "$out" app.moxu.notebook.CrashLogTest
if [[ $# -ge 1 ]]; then
  java --module jdk.compiler/com.sun.tools.javac.Main -cp "$1" -d "$out" "$sources/MainFrameBridges.java" tests/native/MainFrameBridgesTest.java
  java -cp "$out" app.moxu.notebook.MainFrameBridgesTest
fi

python3 tests/native/test-ink-consent.py
