package app.moxu.notebook;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.text.Html;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Framework-only first launch. Reading the bundled policy never constructs a WebView. */
public final class NativePrivacy {
    private static final String PREFS = "notebook_privacy";
    private static final String POLICY = "policyVersion";
    private static final String INK_USED = "inkUsed";
    private static final int VERSION = 1;
    private NativePrivacy() {}
    public static synchronized boolean accepted(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(POLICY, 0) == VERSION;
    }
    public static boolean revoke(Context context) {
        return saveConsent(context, false);
    }
    private static synchronized boolean saveConsent(Context context, boolean grant) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        // commit() publishes to memory before writing to disk. Keep readers out until
        // the write succeeds or the previous in-process values have been restored.
        SharedPreferences.Editor restore = prefs.edit();
        if (prefs.contains(POLICY)) restore.putInt(POLICY, prefs.getInt(POLICY, 0));
        else restore.remove(POLICY);
        if (!grant && prefs.contains(INK_USED)) restore.putBoolean(INK_USED, prefs.getBoolean(INK_USED, false));
        SharedPreferences.Editor change = prefs.edit();
        if (grant) change.putInt(POLICY, VERSION);
        else change.remove(POLICY).remove(INK_USED);
        if (change.commit()) return true;
        restore.commit();
        return false;
    }
    public static void ensureConsent(Activity activity, Runnable enter) {
        if (accepted(activity)) { enter.run(); return; }
        new ConsentScreen(activity).show(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            boolean saved = saveConsent(activity, true);
            if (!saved) { Toast.makeText(activity, "无法保存同意状态，请检查本机空间", Toast.LENGTH_LONG).show(); return; }
            enter.run();
        });
    }
    public static void showPolicy(Activity activity) {
        String html;
        try (InputStream in = activity.getAssets().open("web/privacy.html");
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) != -1;) out.write(buf, 0, n);
            String full = out.toString(StandardCharsets.UTF_8.name());
            html = full.substring(full.indexOf("<main>") + 6, full.indexOf("</main>"));
        } catch (IOException | RuntimeException e) {
            Toast.makeText(activity, "未能读取本机政策文件", Toast.LENGTH_LONG).show(); return;
        }
        int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
        TextView text = new TextView(activity); text.setPadding(pad,pad/2,pad,pad);text.setTextSize(15);
        text.setText(Html.fromHtml(html, Html.FROM_HTML_MODE_COMPACT));text.setTextIsSelectable(true);
        ScrollView scroll = new ScrollView(activity);scroll.addView(text);
        new AlertDialog.Builder(activity).setTitle("隐私政策全文").setView(scroll).setPositiveButton("返回", null).show();
    }
}
