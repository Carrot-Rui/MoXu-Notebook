package app.moxu.notebook;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;

/** The OS cannot wake a previously scheduled SDK job after consent is withdrawn. */
public final class InkComponents {
    private InkComponents(){}
    private static final String[] JOB_COMPONENTS={
        "androidx.work.impl.background.systemjob.SystemJobService",
        "androidx.work.impl.utils.ForceStopRunnable$BroadcastReceiver",
        "androidx.work.impl.background.systemalarm.RescheduleReceiver",
        "com.google.android.datatransport.runtime.scheduling.jobscheduling.JobInfoSchedulerService",
        "com.google.android.datatransport.runtime.scheduling.jobscheduling.AlarmManagerSchedulerBroadcastReceiver"
    };
    private static void set(Context c,boolean active){
        PackageManager pm=c.getPackageManager();
        int wanted=active?PackageManager.COMPONENT_ENABLED_STATE_ENABLED:PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        for(String name:JOB_COMPONENTS){
            ComponentName id=new ComponentName(c,name);
            if(pm.getComponentEnabledSetting(id)!=wanted)pm.setComponentEnabledSetting(id,wanted,PackageManager.DONT_KILL_APP);
        }
    }
    static void enable(Context c){set(c,true);}
    static void disable(Context c){
        set(c,false);
        JobScheduler scheduler=c.getSystemService(JobScheduler.class);
        if(scheduler!=null)for(JobInfo j:scheduler.getAllPendingJobs()){
            String name=j.getService().getClassName();
            if(name.startsWith("androidx.work.")||name.startsWith("com.google.android.datatransport."))scheduler.cancel(j.getId());
        }
    }
}
