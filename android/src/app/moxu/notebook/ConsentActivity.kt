package app.moxu.notebook

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** The old launcher alias enters this framework-only screen on an upgrade too. */
class ConsentActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NativePrivacy.ensureConsent(this) {
            val editor = Intent().setClassName(this, "app.moxu.notebook.MainActivity")
            editor.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            startActivity(editor)
            finish()
        }
    }
}
