package app.moxu.notebook;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/** Isolated picker and delaying provider. The real Activity lifecycle and export bridge run unchanged. */
public final class ExportLifecycleDeviceTest extends Instrumentation {
    private volatile Probe current;
    private static final class Probe extends NotebookActivity {
        volatile int request = -1;
        volatile boolean resumed;
        @Override protected void onNotebookReady(WebView view) { setContentView(view); }
        @Override protected void onResume() { super.onResume(); resumed = true; }
        @Override protected void selectPdf() { throw new AssertionError(); }
        @Override protected void selectFiles(boolean multiple, String[] types) { throw new AssertionError(); }
        @Override public void startActivityForResult(Intent intent, int id) {
            if (Intent.ACTION_CREATE_DOCUMENT.equals(intent.getAction())) request = id;
            else super.startActivityForResult(intent, id);
        }
        Object call(String name, Class<?>[] types, Object... args) {
            try {
                Field field = NotebookActivity.class.getDeclaredField("localActions");
                field.setAccessible(true);
                Object actions = field.get(this);
                Method method = actions.getClass().getDeclaredMethod(name, types);
                method.setAccessible(true);
                return method.invoke(actions, args);
            } catch (ReflectiveOperationException e) { throw new AssertionError(e); }
        }
        boolean begin() { return (boolean)call("beginExport", new Class<?>[]{long.class}, 3L); }
        void start(String token) {
            if (!begin() || !(boolean)call("writeExportChunk", new Class<?>[]{String.class}, "YWJj") ||
                    !(boolean)call("finishExportConfirmed", new Class<?>[]{String.class, String.class, String.class},
                            "test.txt", "text/plain", token)) throw new AssertionError("Could not stage");
        }
        String state() { return (String)call("exportState", new Class<?>[]{}); }
    }
    @Override public Activity newActivity(ClassLoader loader, String name, Intent intent)
            throws InstantiationException, IllegalAccessException, ClassNotFoundException {
        if (MainActivity.class.getName().equals(name)) return current = new Probe();
        return super.newActivity(loader, name, intent);
    }
    private Bundle provider(String action) {
        return getTargetContext().getContentResolver().call(PdfFixtureProvider.SLOW_OUTPUT, action, null, null);
    }
    private void await(BooleanSupplier ready, String reason) {
        long until = SystemClock.uptimeMillis() + 12000;
        while (SystemClock.uptimeMillis() < until) {
            if (ready.getAsBoolean()) return;
            SystemClock.sleep(50);
        }
        throw new AssertionError(reason);
    }
    private void recreate() {
        Probe old = current;
        runOnMainSync(old::recreate);
        await(() -> current != old && current.resumed, "Activity not recreated");
    }
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }
    @Override public void onStart() {
        Bundle report = new Bundle();
        int code = Activity.RESULT_CANCELED;
        try {
            if (!NativePrivacy.accepted(getTargetContext())) throw new AssertionError("Use a consented test profile");
            startActivitySync(new Intent(getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            if ((boolean)current.call("beginExport", new Class<?>[]{long.class}, -1L))
                throw new AssertionError("Invalid staging length accepted");
            // A failed staging attempt must not retain the process-wide reservation.
            current.start("picker");
            await(() -> current.request >= 0, "No destination requested");
            int request = current.request;
            recreate();
            if (current.begin()) throw new AssertionError("Second export while choosing a destination");
            runOnMainSync(() -> current.onActivityResult(request, Activity.RESULT_CANCELED, null));
            provider("delayWrite");
            current.start("writer");
            await(() -> current.request >= 0, "No second destination requested");
            runOnMainSync(() -> current.onActivityResult(current.request, Activity.RESULT_OK,
                    new Intent().setData(PdfFixtureProvider.SLOW_OUTPUT)));
            await(() -> provider("writing").getBoolean("writing"), "Test provider was never opened");
            recreate();
            if (current.begin()) throw new AssertionError("Recreated Activity allowed a second export during a provider write");
            JSONObject running = new JSONObject(current.state());
            if (!running.getString("requestId").equals("writer") || !running.getString("phase").equals("writing"))
                throw new AssertionError("Lost active request after recreation");
            provider("releaseWrite");
            await(() -> current.state().contains("finished"), "No result after recreation");
            JSONObject finished = new JSONObject(current.state());
            if (!finished.getString("requestId").equals("writer") || !finished.getBoolean("ok") || !current.begin())
                throw new AssertionError("Wrong completion or the new activity remained blocked");
            code = Activity.RESULT_OK;
            report.putString("stream","PASS staging failure retry, picker and provider recreation, no duplicate export, one recoverable result\n");
        } catch (Throwable e) { report.putString("stream", android.util.Log.getStackTraceString(e)); }
        finally {
            provider("releaseWrite");
            runOnMainSync(() -> { if (current != null) current.finish(); });
            finish(code, report);
        }
    }
}
