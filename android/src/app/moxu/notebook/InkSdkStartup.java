package app.moxu.notebook;
import android.content.Context;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import com.google.mlkit.common.MlKit;

/** Loaded only once a policy-covered user explicitly requests handwriting. */
public final class InkSdkStartup {
    private InkSdkStartup(){}
    private static boolean workersStarted,inkStarted;
    static synchronized void workers(Context c){
        if(workersStarted||!NativePrivacy.accepted(c))return;
        WorkManager.initialize(c.getApplicationContext(),new Configuration.Builder().build());
        workersStarted=true;
    }
    public static synchronized void activate(Context c){
        if(!NativePrivacy.accepted(c))throw new IllegalStateException("需要先同意隐私政策");
        if(inkStarted)return;
        if(!c.getSharedPreferences("notebook_privacy",Context.MODE_PRIVATE).edit().putBoolean("inkUsed",true).commit())
            throw new IllegalStateException("无法保存模型初始化状态");
        InkComponents.enable(c);workers(c);MlKit.initialize(c.getApplicationContext());inkStarted=true;
    }
}
