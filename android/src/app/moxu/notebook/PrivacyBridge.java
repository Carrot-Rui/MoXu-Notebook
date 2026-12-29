package app.moxu.notebook;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.widget.Toast;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.function.BooleanSupplier;

public final class PrivacyBridge {
    private final Activity activity;
    private final BooleanSupplier trusted, canRecord;
    private final Runnable export;
    private final Set<String> scripts=new HashSet<>();
    private final File log;
    public PrivacyBridge(Activity activity, BooleanSupplier trusted, BooleanSupplier canRecord, Runnable export) {
        this.activity=activity;this.trusted=trusted;this.canRecord=canRecord;this.export=export;
        this.log=file(activity);
        try {String[] names=activity.getAssets().list("web");if(names!=null)scripts.addAll(Arrays.asList(names));} catch(IOException ignored){}
    }
    public static File file(Context context){return new File(context.getFilesDir(),"logs/crash.log");}
    private static boolean installed;
    public static synchronized void installCrashHandler(Context context) {
        if(installed||!NativePrivacy.accepted(context))return;
        final Context app=context.getApplicationContext();
        final Thread.UncaughtExceptionHandler previous=Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread,error)->{
            try {if(NativePrivacy.accepted(app))CrashLog.append(file(app),"API "+Build.VERSION.SDK_INT+" "+CrashLog.stack(error));}
            catch(Throwable ignored){} finally {
                if(previous!=null)previous.uncaughtException(thread,error);
                else android.os.Process.killProcess(android.os.Process.myPid());
            }
        });installed=true;
    }
    private void ui(Runnable action) {
        activity.runOnUiThread(()->{if(NativePrivacy.accepted(activity)&&trusted.getAsBoolean())action.run();});
    }
    @JavascriptInterface public void openPolicy(){ui(()->NativePrivacy.showPolicy(activity));}
    @JavascriptInterface public void exportDiagnostics(){ui(export);}
    @JavascriptInterface public void showDiagnostics(){
        ui(()->new AlertDialog.Builder(activity).setTitle("本机诊断日志")
                .setMessage("记录经过筛选的错误类型和代码位置，最多 200 KiB。导出后可自行选择反馈渠道。")
                .setPositiveButton("导出诊断日志",(d,w)->export.run())
                .setNegativeButton("关闭",null)
                .setNeutralButton("清空日志",(d,w)->new AlertDialog.Builder(activity).setTitle("清空本机诊断日志？")
                        .setNegativeButton("取消",null).setPositiveButton("清空",(dd,ww)->{
                            try{CrashLog.clear(log);}catch(IOException e){Toast.makeText(activity,"清除失败",Toast.LENGTH_SHORT).show();}
                        }).show()).show());
    }
    @JavascriptInterface public void openPrivacySettings(){
        ui(()->new AlertDialog.Builder(activity).setTitle("隐私与本机数据")
                .setItems(new String[]{"查看隐私政策全文","诊断日志","撤回同意并退出"},(d,index)->{
                    if(index==0)NativePrivacy.showPolicy(activity);
                    if(index==1)showDiagnostics();
                    if(index==2)confirmRevoke();
                }).setNegativeButton("返回",null).show());
    }
    private void confirmRevoke(){
        if(RecordingNoticeService.active()){
            Toast.makeText(activity,"请先结束并保存录音",Toast.LENGTH_LONG).show();return;
        }
        new AlertDialog.Builder(activity).setTitle("撤回同意并退出？")
                .setMessage("本机笔记将保留。应用将退出并停止当前会话，下次启动时重新询问。")
                .setNegativeButton("取消",null).setPositiveButton("撤回并退出",(d,w)->{
                    if(!NativePrivacy.revoke(activity)){Toast.makeText(activity,"无法保存更改",Toast.LENGTH_SHORT).show();return;}
                    InkComponents.disable(activity);
                    activity.finishAndRemoveTask();
                    // Drop any SDK instances that were previously authorized in this process.
                    android.os.Process.killProcess(android.os.Process.myPid());
                }).show();
    }
    @JavascriptInterface public boolean beginRecording(){
        return canRecord.getAsBoolean()&&RecordingNoticeService.start(activity);
    }
    @JavascriptInterface public void endRecording(){RecordingNoticeService.finish();}
    @JavascriptInterface public void noteJsError(String kind,String locations){
        if(!NativePrivacy.accepted(activity))return;
        String detail=CrashLog.script(kind,locations,scripts);
        if(detail!=null)try{CrashLog.append(log,"API "+Build.VERSION.SDK_INT+" "+detail);}catch(IOException ignored){}
    }
}
