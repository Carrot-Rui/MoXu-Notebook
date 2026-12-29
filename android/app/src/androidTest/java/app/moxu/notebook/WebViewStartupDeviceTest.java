package app.moxu.notebook;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.webkit.WebView;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.function.BooleanSupplier;

/** Run on a test profile after consent. Only this instrumentation substitutes activities. */
public final class WebViewStartupDeviceTest extends Instrumentation {
    private static final String SECRET = "PRIVATE_WEBVIEW_FIXTURE";
    private volatile Activity current;
    private volatile int launches;

    private static final class FailingActivity extends NotebookActivity {
        private final boolean libraryFailure;
        FailingActivity(boolean libraryFailure) { this.libraryFailure = libraryFailure; }

        @Override protected WebView createNotebookWebView() {
            if (libraryFailure) throw new UnsatisfiedLinkError(SECRET);
            throw new RuntimeException("Package not found: com.google.android.webview " + SECRET);
        }

        @Override protected void onNotebookReady(WebView view) { throw new AssertionError("Unexpected editor"); }
        @Override protected void selectPdf() { throw new AssertionError("Unexpected PDF picker"); }
        @Override protected void selectFiles(boolean multiple, String[] types) { throw new AssertionError("Unexpected file picker"); }
    }

    @Override public Activity newActivity(ClassLoader loader, String name, Intent intent)
            throws InstantiationException, IllegalAccessException, ClassNotFoundException {
        if (!MainActivity.class.getName().equals(name)) return super.newActivity(loader, name, intent);
        // First launch exits. The next launch and its first retry fail, then the real editor opens.
        int n = ++launches;
        current = n <= 3 ? new FailingActivity(n == 2) : super.newActivity(loader, name, intent);
        return current;
    }

    private static void require(boolean condition, String reason) {
        if (!condition) throw new AssertionError(reason);
    }
    private static void await(BooleanSupplier condition, String reason) {
        long end = SystemClock.uptimeMillis() + 15000;
        while (SystemClock.uptimeMillis() < end) {
            if (condition.getAsBoolean()) return;
            SystemClock.sleep(80);
        }
        throw new AssertionError(reason);
    }
    private static AccessibilityNodeInfo find(AccessibilityNodeInfo node, String text) {
        if (node == null) return null;
        CharSequence value = text == null ? node.getClassName() : node.getText();
        if (value != null && (text == null ? WebView.class.getName() : text).contentEquals(value)) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = find(node.getChild(i), text);
            if (child != null) return child;
        }
        return null;
    }
    private AccessibilityNodeInfo item(String text) {
        return find(getUiAutomation().getRootInActiveWindow(), text);
    }
    private void click(String text) {
        AccessibilityNodeInfo button = item(text);
        require(button != null && button.performAction(AccessibilityNodeInfo.ACTION_CLICK), "Cannot click " + text);
    }
    private String log() throws IOException {
        return new String(CrashLog.snapshot(PrivacyBridge.file(getTargetContext())), StandardCharsets.UTF_8);
    }
    private String checkFailure(int expected, String errorClass, String previous) throws IOException {
        await(() -> launches == expected && item("重试") != null && item("退出") != null,
                "Missing recovery dialog on attempt " + expected);
        waitForIdleSync();
        require(launches == expected && item(null) == null, "Automatic retry or editor opened on failure");
        String latest = log();
        require(!latest.equals(previous) && latest.contains(errorClass)
                && latest.contains("FailingActivity.createNotebookWebView"), "Missing filtered startup diagnostic");
        require(!latest.contains(SECRET), "Exception message leaked into the log");
        return latest;
    }

    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }
    @Override public void onStart() {
        Bundle result = new Bundle();
        int code = Activity.RESULT_CANCELED;
        try {
            Context context = getTargetContext();
            require(NativePrivacy.accepted(context), "Use a test profile with consent already granted");
            Intent launch = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            String previous = log();
            Activity first = startActivitySync(launch);
            previous = checkFailure(1, "java.lang.RuntimeException", previous);
            click("退出");
            await(first::isDestroyed, "Exit did not close the failed activity");

            startActivitySync(launch);
            previous = checkFailure(2, "java.lang.UnsatisfiedLinkError", previous);
            click("重试");
            checkFailure(3, "java.lang.RuntimeException", previous);
            click("重试");
            await(() -> current instanceof MainActivity && item(null) != null, "Real WebView did not recover");
            require(launches == 4 && NativePrivacy.accepted(context), "Unexpected retries or consent changed");
            result.putString("result", "PASS");
            result.putString("stream", "WebView startup: exit, linkage failure, repeated failure, manual recovery and filtered logs passed\n");
            code = Activity.RESULT_OK;
        } catch (Throwable failure) {
            result.putString("error", failure.toString());
        } finally {
            runOnMainSync(() -> {
                if (current != null && !current.isFinishing() && !current.isDestroyed()) current.finish();
            });
            finish(code, result);
        }
    }
}
