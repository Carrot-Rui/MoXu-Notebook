package app.moxu.notebook;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/** Run: adb shell am instrument -w com.moxu.notebook.test/app.moxu.notebook.PdfStoreDeviceTest */
public final class PdfStoreDeviceTest extends Instrumentation {
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }
    private final AtomicReference<WebView> web = new AtomicReference<>();
    private final CountDownLatch done = new CountDownLatch(1);
    private final AtomicReference<String> result = new AtomicReference<>();
    public final class Result {
        @JavascriptInterface public void complete(String value) { result.set(value); done.countDown(); }
    }
    private void fetchInWebView(Context ctx, NativePdfStore store, String first, String pipe, String legacy) throws Exception {
        MainFrameBridges gate = new MainFrameBridges();
        gate.add("MoxuProbe", new Result());
        String html = "<head>" + gate.bootstrap(UUID.randomUUID().toString()) + "</head><script>(async()=>{"
                + "const a='https://appassets.androidplatform.net/local-pdf/" + first + "',b='https://appassets.androidplatform.net/local-pdf/" + pipe + "';"
                + "async function part(url,start,end,want){"
                + "const r=await fetch(url,{headers:{Range:'bytes='+start+'-'+end},cache:'no-store'});"
                + "if(r.status!==206||r.headers.get('Content-Range')!=='bytes '+start+'-'+end+'/" + PdfFixtureProvider.BYTES.length
                + "'||await r.text()!==want)throw Error('range '+r.status)}"
                + "await Promise.all([part(a,0,4,'%PDF-'),part(a,9,15,'fixture'),part(b,0,4,'%PDF-'),"
                + "part('https://appassets.androidplatform.net/local-pdf/" + legacy + "',9,15,'fixture')]);"
                + "const h=await fetch(a,{method:'HEAD'});if(h.status!==200||h.headers.get('Accept-Ranges')!=='bytes'"
                + "||Number(h.headers.get('Content-Length'))!==" + PdfFixtureProvider.BYTES.length + ")throw Error('HEAD');"
                + "const r=await fetch(a,{headers:{Range:'bytes=300-'}});if(r.status!==416)throw Error('416');"
                + "MoxuProbe.complete('OK')})().catch(e=>MoxuProbe.complete(String(e)))</script>";
        runOnMainSync(() -> {
            WebView view = new WebView(ctx); web.set(view);
            view.getSettings().setJavaScriptEnabled(true);
            view.addJavascriptInterface(gate, "MoxuBootstrap");
            view.setWebViewClient(new WebViewClient() {
                @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                    if (req.getUrl().getPath().startsWith(NativePdfStore.PDF_PREFIX)) return store.respond(req);
                    return new WebResourceResponse("text/html", "UTF-8", new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
                }
            });
            view.loadUrl(NativePdfStore.APP_ORIGIN + "/fixture");
        });
        if (!done.await(30, TimeUnit.SECONDS)) throw new AssertionError("WebView fetch timeout");
        if (!"OK".equals(result.get())) throw new AssertionError(result.get());
    }
    private void verifyMirrorGrants(Context isolated) throws Exception {
        AtomicReference<Activity> host = new AtomicReference<>();
        runOnMainSync(() -> host.set(new Activity() {{ attachBaseContext(isolated); }}));
        NativeMirror mirror = new NativeMirror(host.get(), web.get());
        Uri first = PdfFixtureProvider.TREE_A, second = PdfFixtureProvider.TREE_B;
        int read = Intent.FLAG_GRANT_READ_URI_PERMISSION, write = Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try {
            isolated.getContentResolver().call(first, "grantTrees", null, null);
            mirror.onResult(NativeMirror.PICK_TREE, Activity.RESULT_OK, new Intent().setData(first).addFlags(read | write));
            mirror.onResult(NativeMirror.PICK_TREE, Activity.RESULT_CANCELED, null);
            if (!first.toString().equals(new org.json.JSONObject(mirror.listMirrorSnapshots()).getString("folder")))
                throw new AssertionError("Cancellation changed the selected tree");
            mirror.onResult(NativeMirror.PICK_TREE, Activity.RESULT_OK, new Intent().setData(second).addFlags(write));
            boolean persisted = false;
            for (android.content.UriPermission p : isolated.getContentResolver().getPersistedUriPermissions()) {
                if (first.equals(p.getUri())) throw new AssertionError("Old tree still holds a grant");
                if (second.equals(p.getUri())) persisted = p.isWritePermission() && !p.isReadPermission();
            }
            if (!persisted) throw new AssertionError("New write-only grant missing");
        } finally { mirror.close(); }
        NativeMirror reopened = new NativeMirror(host.get(), web.get());
        try {
            if (!second.toString().equals(new org.json.JSONObject(reopened.listMirrorSnapshots()).getString("folder")))
                throw new AssertionError("Selected tree missing after reopen");
        } finally { reopened.close(); }
    }
    // A failed commit can still update SharedPreferences' in-memory map. Fail once after
    // making the edit visible so rollback must undo it without touching previous entries.
    private static SharedPreferences failFirstCommit(SharedPreferences real) {
        ClassLoader loader = PdfStoreDeviceTest.class.getClassLoader();
        AtomicBoolean fail = new AtomicBoolean(true);
        return (SharedPreferences) Proxy.newProxyInstance(loader, new Class<?>[]{SharedPreferences.class},
                (proxy, method, args) -> {
                    Object value = method.invoke(real, args);
                    if (!(value instanceof SharedPreferences.Editor)) return value;
                    return Proxy.newProxyInstance(loader, new Class<?>[]{SharedPreferences.Editor.class},
                            (editor, edit, params) -> {
                                Object result = edit.invoke(value, params);
                                if ("commit".equals(edit.getName()) && fail.getAndSet(false)) return false;
                                return result == value ? editor : result;
                            });
                });
    }
    private static void verifyExport(Context context, File file) throws Exception {
        long expected = file.length();
        try (FileInputStream input = new FileInputStream(file)) {
            DocumentExport.write(context.getContentResolver(), PdfFixtureProvider.OUTPUT, "wt", input, expected);
        }
        try (FileInputStream input = new FileInputStream(file)) {
            DocumentExport.write(context.getContentResolver(), PdfFixtureProvider.OUTPUT, "wt", input, expected + 1);
            throw new AssertionError("Accepted a truncated staging file");
        } catch (IOException expectedFailure) { /* The previous destination must still be intact. */ }
        try (InputStream input = context.getContentResolver().openInputStream(PdfFixtureProvider.OUTPUT)) {
            byte[] bytes = new byte[(int) expected];
            new java.io.DataInputStream(input).readFully(bytes);
            if (!java.util.Arrays.equals(bytes, PdfFixtureProvider.BYTES) || input.read() != -1)
                throw new AssertionError("Previous destination changed on failure");
        }
        try (FileInputStream input = new FileInputStream(file)) {
            DocumentExport.write(context.getContentResolver(), PdfFixtureProvider.LIMITED, "w", input, expected);
            throw new AssertionError("Accepted a document smaller than the staged export");
        } catch (IOException expectedFailure) { /* The provider's range was too short. */ }
    }
    private static void verifyImportFailures(Context isolated, NativePdfStore writer, SharedPreferences registry)
            throws Exception {
        ArrayList<String> failures = new ArrayList<>();
        Map<String, ?> prior = registry.getAll();
        File sources = new File(isolated.getFilesDir(), "pdf-sources"), staging = new File(sources, "staging");
        int copies = sources.listFiles(File::isFile).length;
        String zero = writer.stagePicked(PdfFixtureProvider.ZERO_SIZE_PIPE).getString("fileId");
        if (!writer.discard(zero)) throw new AssertionError("Could not remove zero-size metadata fixture");
        try {
            String shortId = writer.stagePicked(PdfFixtureProvider.SHORT_PIPE).getString("fileId");
            writer.discard(shortId);
            failures.add("Accepted a truncated stream despite provider SIZE");
        } catch (IOException expected) {
            if (!String.valueOf(expected.getMessage()).contains("不完整")) throw expected;
        }

        NativePdfStore blocked = new NativePdfStore(isolated);
        AtomicReference<Throwable> error = new AtomicReference<>();
        Thread worker = new Thread(() -> {
            try { blocked.stagePicked(PdfFixtureProvider.STALLED_PIPE); }
            catch (Throwable problem) { error.set(problem); }
        });
        worker.start();
        try {
            long limit = android.os.SystemClock.elapsedRealtime() + 5000;
            while (worker.isAlive() && android.os.SystemClock.elapsedRealtime() < limit &&
                    staging.listFiles(f -> f.length() > 0).length == 0) Thread.sleep(20);
            if (staging.listFiles(f -> f.length() > 0).length == 0)
                throw new AssertionError("Stalled stream did not write its first bytes", error.get());
            Thread.sleep(100); // The next read has no data and the provider keeps the pipe open.
            blocked.close();
            worker.join(2000);
            if (worker.isAlive()) failures.add("Closing the store left a blocked reader");
            else if (!(error.get() instanceof IOException)) throw new AssertionError("Missing cancellation", error.get());
        } finally {
            isolated.getContentResolver().call(PdfFixtureProvider.STALLED_PIPE, "releasePipe", null, null);
            blocked.close();
            worker.join(2000);
        }

        // A stalled provider must not occupy the shared file executor forever.
        NativePdfStore waiting = new NativePdfStore(isolated, 400L);
        AtomicReference<Throwable> timeout = new AtomicReference<>();
        Thread stalled = new Thread(() -> {
            try { waiting.stagePicked(PdfFixtureProvider.STALLED_PIPE); }
            catch (Throwable problem) { timeout.set(problem); }
        });
        stalled.start();
        try {
            stalled.join(3000);
            if (stalled.isAlive() || !(timeout.get() instanceof java.io.InterruptedIOException)
                    || !String.valueOf(timeout.get().getMessage()).contains("超时"))
                failures.add("Stalled PDF provider did not time out");
        } finally {
            waiting.close();
            isolated.getContentResolver().call(PdfFixtureProvider.STALLED_PIPE, "releasePipe", null, null);
            stalled.join(2000);
        }
        SharedPreferences failing = failFirstCommit(registry);
        NativePdfStore unableToSave = new NativePdfStore(new ContextWrapper(isolated) {
            @Override public Context getApplicationContext() { return this; }
            @Override public SharedPreferences getSharedPreferences(String name, int mode) { return failing; }
        });
        try {
            unableToSave.confirmPicked(unableToSave.stagePicked(PdfFixtureProvider.FILE).getString("fileId"));
            throw new AssertionError("Failed registration returned a descriptor");
        } catch (IOException expected) {
            if (!String.valueOf(expected.getMessage()).contains("空间")) failures.add("Missing storage advice");
        } finally { unableToSave.close(); }
        if (!prior.equals(registry.getAll())) failures.add("Registry changed after failed import");
        if (staging.list().length != 0 || sources.listFiles(File::isFile).length != copies)
            failures.add("Failed import left a copy or staging file");
        if (!failures.isEmpty()) throw new AssertionError(failures.toString());
    }
    @Override public void onStart() {
        Bundle reply = new Bundle();
        String testId = "pdf-probe-" + UUID.randomUUID();
        Context ctx = getTargetContext();
        File dir = new File(ctx.getCacheDir(), testId);
        Context isolated = new ContextWrapper(ctx) {
            @Override public Context getApplicationContext() { return this; }
            @Override public File getFilesDir() { return dir; }
            @Override public SharedPreferences getSharedPreferences(String ignored, int mode) {
                return ctx.getSharedPreferences(testId, mode);
            }
        };
        NativePdfStore writer = new NativePdfStore(isolated);
        NativePdfStore reader = new NativePdfStore(isolated);
        int resultCode = Activity.RESULT_CANCELED;
        try {
            ctx.getContentResolver().call(PdfFixtureProvider.FILE, "grant", null, null);
            SharedPreferences registry = isolated.getSharedPreferences(testId, 0);
            File staging = new File(dir, "pdf-sources/staging");
            NativePdfStore interrupted = new NativePdfStore(isolated);
            org.json.JSONObject abandoned = interrupted.stagePicked(PdfFixtureProvider.FILE);
            if (!abandoned.getBoolean("pendingImport") || !registry.getAll().isEmpty() || staging.list().length != 1)
                throw new AssertionError("Picker copy was published before PDF validation");
            reader.cleanInterruptedImports();
            if (staging.list().length != 1) throw new AssertionError("Other activity removed an active PDF");
            interrupted.close();
            if (staging.list().length != 0) throw new AssertionError("Unvalidated PDF survived store close");
            String first = writer.stagePicked(PdfFixtureProvider.FILE).getString("fileId");
            writer.confirmPicked(first);
            if (staging.list().length != 0) throw new AssertionError("Promoted copy remained in staging");
            try {
                writer.confirmPicked(first);
                throw new AssertionError("The same pick was promoted twice");
            } catch (IOException expected) { /* No active pick. The promoted copy must remain intact. */ }
            File copy = new File(dir, "pdf-sources/" + first + ".pdf");
            if (!copy.isFile()) throw new AssertionError("Imported PDF still depends on the original URI");
            if (!registry.getString(first, "").contains("pendingProcess") || !reader.interruptedImports().equals("[]") ||
                    reader.settleImport(first, false) || !copy.isFile())
                throw new AssertionError("An active publication must survive another activity's cleanup");
            if (!writer.settleImport(first, true) || registry.getString(first, "").contains("pendingProcess") ||
                    reader.settleImport(first, false) || writer.discard(first))
                throw new AssertionError("Committed source must not roll back");
            String former = writer.stagePicked(PdfFixtureProvider.FILE).getString("fileId");
            writer.confirmPicked(former);
            org.json.JSONObject pendingRecord = new org.json.JSONObject(registry.getString(former, ""));
            registry.edit().putString(former, pendingRecord.put("pendingProcess", "previous").toString()).commit();
            if (!reader.interruptedImports().contains(former) || !reader.settleImport(former, false)
                    || registry.contains(former) || new File(dir, "pdf-sources/" + former + ".pdf").exists())
                throw new AssertionError("Abandoned publication was not reclaimed");
            verifyExport(isolated, copy);
            if (!java.util.Arrays.equals(java.nio.file.Files.readAllBytes(copy.toPath()), PdfFixtureProvider.BYTES))
                throw new AssertionError("Copy must contain the declared slice without prefix or trailer");
            for (android.content.UriPermission p : ctx.getContentResolver().getPersistedUriPermissions())
                if (PdfFixtureProvider.FILE.equals(p.getUri())) throw new AssertionError("Copy retained a permanent grant");
            String second = writer.stagePicked(PdfFixtureProvider.PIPE).getString("fileId");
            writer.confirmPicked(second);
            if (new File(dir, "pdf-sources/" + second + ".pdf").length() != PdfFixtureProvider.BYTES.length)
                throw new AssertionError("Pipe backup is incomplete");
            for (Uri invalid : new Uri[]{PdfFixtureProvider.TOO_LARGE, PdfFixtureProvider.TRUNCATED}) {
                try {
                    writer.stagePicked(invalid);
                    throw new AssertionError("Should have refused " + invalid);
                } catch (Exception expected) {
                    if (invalid.equals(PdfFixtureProvider.TOO_LARGE) &&
                            (!String.valueOf(expected.getMessage()).contains("空间不足") ||
                             !String.valueOf(expected.getMessage()).contains("MiB")))
                        throw new AssertionError("Space error must explain how much space is needed", expected);
                }
                if (registry.getAll().size() != 2 || new File(dir, "pdf-sources/staging").list().length != 0 ||
                        new File(dir, "pdf-sources").listFiles(File::isFile).length != 2)
                    throw new AssertionError("Failed copy left files or registry rows behind");
            }
            // A previously imported locator must stay readable, without migrating user files.
            String legacy = UUID.randomUUID().toString();
            ctx.getContentResolver().takePersistableUriPermission(PdfFixtureProvider.FILE, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            registry.edit().putString(legacy, new org.json.JSONObject().put("uri", PdfFixtureProvider.FILE.toString())
                    .put("name", "legacy.pdf").put("size", PdfFixtureProvider.BYTES.length).toString())
                    .putBoolean("grant:" + PdfFixtureProvider.FILE, true).commit();
            verifyImportFailures(isolated, writer, registry);
            writer.close();
            fetchInWebView(ctx, reader, first, second, legacy);
            if (!reader.removeStored(legacy)) throw new AssertionError("Old locator was not removed");
            for (android.content.UriPermission p : ctx.getContentResolver().getPersistedUriPermissions())
                if (PdfFixtureProvider.FILE.equals(p.getUri())) throw new AssertionError("Old grant not released");
            if (reader.discard(second) || !reader.removeStored(second) || !reader.removeStored(second)
                    || new File(dir, "pdf-sources/" + second + ".pdf").exists())
                throw new AssertionError("Previously committed PDF was not removed idempotently");
            if (!reader.removeStored(first) || copy.exists()) throw new AssertionError("Private PDF was not removed");
            verifyMirrorGrants(isolated);
            resultCode = Activity.RESULT_OK;
            reply.putString("stream", "Private PDF staging/promotion, interrupted publication and rollback guard, pipe size/truncation/cancellation, registration rollback, low space, legacy grant, cleanup, mirror tree cancel/reselect/reopen, WebView GET/HEAD/206/416 passed\n");
        } catch (Throwable problem) { reply.putString("stream", android.util.Log.getStackTraceString(problem)); }
        finally {
            if (web.get() != null) runOnMainSync(() -> web.get().destroy());
            writer.close(); reader.close();
            ctx.getContentResolver().call(PdfFixtureProvider.FILE, "revoke", null, null);
            ctx.deleteSharedPreferences(testId);
            removeTestDirectory(dir);
        }
        finish(resultCode, reply);
    }
    private static void removeTestDirectory(File f) {
        File[] children = f.listFiles();
        if (children != null) for (File child : children) removeTestDirectory(child);
        f.delete();
    }
}
