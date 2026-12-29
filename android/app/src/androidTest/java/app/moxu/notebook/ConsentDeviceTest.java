package app.moxu.notebook;

import android.Manifest;
import android.app.Activity;
import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Rect;
import android.net.TrafficStats;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.function.BooleanSupplier;

/** Run in a fresh disposable user profile. Does not clear the target application's data. */
public final class ConsentDeviceTest extends Instrumentation {
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    private void require(boolean test,String reason){if(!test)throw new AssertionError(reason);}
    private void waitFor(BooleanSupplier test,String label){
        long end=SystemClock.uptimeMillis()+12000;
        while(SystemClock.uptimeMillis()<end){if(test.getAsBoolean())return;SystemClock.sleep(70);}
        throw new AssertionError(label);
    }
    private AccessibilityNodeInfo find(AccessibilityNodeInfo node,String text,boolean web){
        if(node==null)return null;
        if(web?"android.webkit.WebView".contentEquals(node.getClassName()==null?"":node.getClassName()):
                text.contentEquals(node.getText()==null?"":node.getText()))return node;
        for(int i=0;i<node.getChildCount();i++){AccessibilityNodeInfo hit=find(node.getChild(i),text,web);if(hit!=null)return hit;}
        return null;
    }
    private AccessibilityNodeInfo item(String text){return find(getUiAutomation().getRootInActiveWindow(),text,false);}
    private void click(String text){
        waitFor(()->item(text)!=null,text);
        require(item(text).performAction(AccessibilityNodeInfo.ACTION_CLICK),"cannot click "+text);
    }
    private Activity launch(Context c){
        Activity activity=startActivitySync(new Intent(c,ConsentActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        waitFor(()->item("同意并进入")!=null,"consent not shown");
        return activity;
    }
    private Rect bounds(String label) {
        AccessibilityNodeInfo view=item(label);
        require(view!=null&&view.isClickable()&&view.isVisibleToUser(),"inaccessible action "+label);
        Rect r=new Rect();view.getBoundsInScreen(r);return r;
    }
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            Context c=getTargetContext();int uid=c.getApplicationInfo().uid;
            require(!NativePrivacy.accepted(c),"Use a fresh test profile");
            long before=TrafficStats.getUidTxBytes(uid);
            Activity first=launch(c);
            require(!RecordingNoticeService.start(c),"recording allowed before consent");
            require(find(getUiAutomation().getRootInActiveWindow(),"",true)==null,"pre-consent WebView");
            click("阅读隐私政策");waitFor(()->item("隐私政策全文")!=null,"local policy");
            click("返回");click("不同意并退出");
            // ACTION_CLICK is asynchronous. A second launch while the old task
            // is finishing can be delivered to it and block startActivitySync.
            waitFor(first::isDestroyed,"declined activity still running");
            require(!NativePrivacy.accepted(c),"decline persisted consent");
            require(!c.getSharedPreferences("notebook_privacy",0).getBoolean("inkUsed",false),"early ML Kit use");
            int setting=c.getPackageManager().getComponentEnabledSetting(new ComponentName(c,"androidx.work.impl.background.systemjob.SystemJobService"));
            require(setting==PackageManager.COMPONENT_ENABLED_STATE_DISABLED,"pre-consent SDK jobs enabled");
            long after=TrafficStats.getUidTxBytes(uid);
            if(before>=0&&after>=0)require(after==before,"outbound bytes before consent");
            launch(c);
            require(item("本机存储")!=null&&item("录音与手写")!=null&&item("网盘备份")!=null,"missing privacy groups");
            Rect no=bounds("不同意并退出"),yes=bounds("同意并进入");
            require(!Rect.intersects(no,yes)&&Math.abs(no.width()-yes.width())<=1
                    &&Math.abs(no.height()-yes.height())<=1,"unequal or overlapping consent actions");
            click("同意并进入");waitFor(()->NativePrivacy.accepted(c),"consent missing");
            waitFor(()->find(getUiAutomation().getRootInActiveWindow(),"",true)!=null,"workspace WebView missing");
            require(!c.getSharedPreferences("notebook_privacy",0).getBoolean("inkUsed",false),"SDK started without handwriting");
            if(c.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)
                require(!RecordingNoticeService.start(c),"recording started without microphone permission");
            result.putString("result","PASS");result.putLong("preConsentUidTxBytes",before<0||after<0?-1:after-before);
            finish(Activity.RESULT_OK,result);
        }catch(Throwable e){result.putString("error",e.toString());finish(Activity.RESULT_CANCELED,result);}
    }
}
