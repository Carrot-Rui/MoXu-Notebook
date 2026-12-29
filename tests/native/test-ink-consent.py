"""Run the production InkSdkStartup class against observable SDK/platform endpoints."""
from pathlib import Path
import subprocess
import tempfile

source_root = Path(__file__).resolve().parents[2]
files = {
    'android/content/Context.java': '''
package android.content;
public class Context {
 public static final int MODE_PRIVATE=0;
 public boolean save=true,used;
 public Context getApplicationContext(){return this;}
 public Prefs getSharedPreferences(String name,int mode){return new Prefs();}
 public class Prefs {
  public Prefs edit(){return this;}
  public Prefs putBoolean(String name,boolean value){used=value;return this;}
  public boolean commit(){return save;}
 }
}
''',
    'androidx/work/Configuration.java': '''
package androidx.work;
public class Configuration {public static class Builder {public Configuration build(){return new Configuration();}}}
''',
    'androidx/work/WorkManager.java': '''
package androidx.work;
public class WorkManager {
 public static int calls;
 public static void initialize(android.content.Context c,Configuration config){calls++;}
}
''',
    'com/google/mlkit/common/MlKit.java': '''
package com.google.mlkit.common;
public class MlKit {public static int calls; public static void initialize(android.content.Context c){calls++;}}
''',
    'app/moxu/notebook/NativePrivacy.java': '''
package app.moxu.notebook;
class NativePrivacy {static boolean granted; public static boolean accepted(android.content.Context c){return granted;}}
''',
    'app/moxu/notebook/InkComponents.java': '''
package app.moxu.notebook;
class InkComponents {static int count; static void enable(android.content.Context c){count++;}}
''',
    'app/moxu/notebook/InkConsentHostTest.java': '''
package app.moxu.notebook;
import androidx.work.WorkManager;
import com.google.mlkit.common.MlKit;
public class InkConsentHostTest {
 private static int checks;
 static void check(boolean ok){if(!ok)throw new AssertionError("check "+checks);checks++;}
 public static void main(String[] args) {
  android.content.Context c=new android.content.Context();
  InkSdkStartup.workers(c);check(WorkManager.calls==0);
  try{InkSdkStartup.activate(c);throw new AssertionError("missing consent");}catch(IllegalStateException expected){}
  check(!c.used);check(MlKit.calls==0&&InkComponents.count==0);
  NativePrivacy.granted=true;c.save=false;
  try{InkSdkStartup.activate(c);throw new AssertionError("storage failure");}catch(IllegalStateException expected){}
  check(WorkManager.calls==0&&MlKit.calls==0&&InkComponents.count==0);
  c.save=true;InkSdkStartup.activate(c);
  check(c.used);check(WorkManager.calls==1);check(MlKit.calls==1);check(InkComponents.count==1);
  InkSdkStartup.workers(c);InkSdkStartup.activate(c);
  check(WorkManager.calls==1&&MlKit.calls==1&&InkComponents.count==1);
  NativePrivacy.granted=false;
  try{InkSdkStartup.activate(c);throw new AssertionError("revoked consent");}catch(IllegalStateException expected){}
  check(MlKit.calls==1);
  System.out.println(checks+" consent/SDK gate checks passed against instrumented SDK doubles");
 }
}
'''
}
with tempfile.TemporaryDirectory() as output:
    base = Path(output)
    sources = []
    for name, code in files.items():
        path = base / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(code)
        sources.append(str(path))
    startup = source_root / 'android/src/app/moxu/notebook/InkSdkStartup.java'
    subprocess.run(['java', '--module', 'jdk.compiler/com.sun.tools.javac.Main', '-d', output, str(startup), *sources], check=True)
    subprocess.run(['java', '-cp', output, 'app.moxu.notebook.InkConsentHostTest'], check=True)
