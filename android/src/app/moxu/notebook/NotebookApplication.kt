package app.moxu.notebook

import android.app.Application

class NotebookApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        if (!NativePrivacy.accepted(this)) {
            InkComponents.disable(this)
            return
        }
        PrivacyBridge.installCrashHandler(this)
        if (getSharedPreferences("notebook_privacy", MODE_PRIVATE).getBoolean("inkUsed", false)) {
            InkSdkStartup.workers(this)
        }
    }
}
