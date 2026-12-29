package app.moxu.notebook;

import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import android.app.AlertDialog;
import android.os.Build;
import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.PermissionRequest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.Toast;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public abstract class NotebookActivity extends ComponentActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String QUARK = "https://pan.quark.cn/";
    private static final int SAVE = 18;
    protected NativePdfStore pdfStore;
    protected final MainFrameBridges localBridges = new MainFrameBridges();
    protected final void addLocalBridge(String name, Object object) { localBridges.add(name, object); }
    private String pdfRequest;
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final LocalActions localActions = new LocalActions();
    private WebView notebook;
    private AlertDialog startupFailure;
    private InkBridge inkBridge;
    private PermissionRequest microphone;
    private boolean requestingMicrophone;
    private volatile boolean visible, microphoneAuthorized;
    private AlertDialog microphoneExplanation;
    private final ActivityResultLauncher<String> microphonePermission =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
                if (granted) askNotificationPermission(); else completeMicrophone(false);
            });
    private final ActivityResultLauncher<String> notificationPermission =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> completeMicrophone(true));
    private final ActivityResultLauncher<String> diagnosticDestination =
            registerForActivityResult(new ActivityResultContracts.CreateDocument("text/plain"), target -> {
                if (target == null || !NativePrivacy.accepted(this)) return;
                files.execute(() -> {
                    try (OutputStream out = getContentResolver().openOutputStream(target, "wt")) {
                        if (out == null) throw new IOException("destination");
                        out.write(CrashLog.snapshot(PrivacyBridge.file(this))); message("诊断日志已导出");
                    } catch (IOException | RuntimeException error) { message("未能保存诊断日志"); }
                });
            });
    private final Runnable interrupted = () -> {
        if (hasLocalPage()) notebook.evaluateJavascript("window.dispatchEvent(new Event('moxu-recording-interrupted'))", null);
    };
    private ValueCallback<Uri[]> chooser;
    private static final java.util.concurrent.atomic.AtomicBoolean cacheChecked = new java.util.concurrent.atomic.AtomicBoolean();
    private volatile File pending;
    private long pendingBytes;
    private ExportJobs exportJobs;
    private final String exportOwner = java.util.UUID.randomUUID().toString();
    private String pendingExportId;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        NativePrivacy.ensureConsent(this, () -> openNotebook(state));
    }
    protected WebView createNotebookWebView() { return new WebView(this); }
    private void showWebViewFailure(Throwable failure) {
        try {
            if (NativePrivacy.accepted(this)) {
                CrashLog.append(PrivacyBridge.file(this), "API " + Build.VERSION.SDK_INT + " " + CrashLog.stack(failure));
            }
        } catch (IOException | RuntimeException ignored) {
            // The recovery screen must also work when local diagnostics cannot be written.
        }
        startupFailure = new AlertDialog.Builder(this)
                .setTitle("暂时无法打开笔记")
                .setMessage("系统 WebView 启动失败。请稍后重试。如果仍然打不开，请检查系统 WebView 更新或重启设备。"
                        + "\n\n请勿清除墨序笔记的应用数据或卸载应用，以免丢失本机笔记。")
                .setPositiveButton("重试", (dialog, which) -> recreate())
                .setNegativeButton("退出", (dialog, which) -> finish())
                .setOnCancelListener(dialog -> finish())
                .show();
    }
    private void openNotebook(Bundle state) {
        PrivacyBridge.installCrashHandler(this);
        if (state != null) {
            String name = state.getString("exportFile", "");
            if (name.matches("export-[a-zA-Z0-9_-]+\\.tmp")) {
                // A recreated WebView has no waiting JS request. Use a native
                // result message, including when Android reclaimed the cache.
                pendingBytes = state.getLong("exportBytes", -1);
                pending = new File(getCacheDir(), name);
                pendingExportId = state.getString("exportRequestId");
                if (pendingExportId == null) pendingExportId = "legacy-" + java.util.UUID.randomUUID();
            }
        }
        exportJobs = ExportJobs.open(this, pendingExportId);
        if (pending != null && !exportJobs.choosing(pendingExportId)) {
            pending = null;
            pendingExportId = null;
        }
        try {
            notebook = createNotebookWebView();
        } catch (RuntimeException | LinkageError failure) {
            showWebViewFailure(failure);
            return;
        }
        pdfStore = new NativePdfStore(this);
        // Check the previous process only once. Another Activity can be
        // recreated while an earlier restored picker is copying its file.
        if (cacheChecked.compareAndSet(false, true)) {
            File restored = pending;
            files.execute(() -> {
                ExportStaging.cleanInterrupted(getCacheDir(), restored);
                pdfStore.cleanInterruptedImports();
            });
        }
        notebook.setBackgroundColor(0xfff6f8fb);
        notebook.getSettings().setJavaScriptEnabled(true);
        notebook.getSettings().setDomStorageEnabled(true);
        notebook.getSettings().setAllowFileAccess(false);
        notebook.getSettings().setAllowContentAccess(true);
        notebook.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        notebook.getSettings().setMediaPlaybackRequiresUserGesture(true);
        addLocalBridge("MoxuAndroid", localActions);
        addLocalBridge("MoxuPrivacy", new PrivacyBridge(this, this::hasLocalPage,
                () -> visible && microphoneAuthorized, () -> diagnosticDestination.launch("墨序笔记-诊断日志.txt")));
        RecordingNoticeService.listen(interrupted);
        inkBridge = new InkBridge(notebook);
        addLocalBridge("MoxuInk", inkBridge);
        notebook.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!NativePrivacy.accepted(NotebookActivity.this) || !hasLocalPage() || !local(request.getOrigin()) || requestingMicrophone ||
                        !java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.deny(); return;
                }
                microphone = request; requestingMicrophone = true;
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    askNotificationPermission(); return;
                }
                microphoneExplanation = new AlertDialog.Builder(NotebookActivity.this).setTitle("允许录制课堂音频？")
                        .setMessage("开始录音需要麦克风权限，以在本机保存音频并关联书写时间。安卓 13 及以上还可允许通知，在锁屏时查看录音状态。拒绝麦克风权限仍可使用笔记。")
                        .setPositiveButton("继续申请", (d, w) -> microphonePermission.launch(Manifest.permission.RECORD_AUDIO))
                        .setNegativeButton("暂不录音", (d, w) -> completeMicrophone(false))
                        .setOnCancelListener(d -> completeMicrophone(false)).show();
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (microphone == request) {
                    microphone = null;
                    if (microphoneExplanation != null && microphoneExplanation.isShowing()) {
                        microphoneExplanation.dismiss(); requestingMicrophone = false;
                    }
                    // A launched system permission request still owns its callback.
                }
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = result;
                try { selectFiles(params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE, params.getAcceptTypes()); }
                catch (ActivityNotFoundException ex) { filesSelected(null); message("设备未提供文件选择器"); }
                return true;
            }
        });
        onNotebookReady(notebook);
        immersive();
    }
    private static boolean local(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getEncodedAuthority());
    }
    protected abstract void onNotebookReady(WebView view);
    protected abstract void selectPdf();
    protected abstract void selectFiles(boolean multiple, String[] types);
    protected final void filesSelected(Uri[] selected) {
        ValueCallback<Uri[]> callback = chooser;
        chooser = null;
        if (callback != null) callback.onReceiveValue(selected);
    }
    protected final void pdfSelected(Uri uri) {
        final String token;
        synchronized (localActions) { token = pdfRequest; }
        // Activity recreation also creates a new JS context, with no outstanding chooser Promise.
        if (token == null || pdfStore == null) return;
        if (uri == null) { pdfResult(token, null, null); return; }
        files.execute(() -> {
            try {
                pdfResult(token, pdfStore.stagePicked(uri), null);
            } catch (NativePdfStore.InsufficientSpace | NativePdfStore.ReadTimeout ex) {
                pdfResult(token, null, ex.getMessage());
            } catch (Exception ex) { pdfResult(token, null, "PDF 无法读取或保存，请检查可用空间并重新选择文件"); }
        });
    }
    private void message(String value) {
        runOnUiThread(() -> Toast.makeText(this, value, Toast.LENGTH_SHORT).show());
    }
    private void immersive() {
        notebook.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && notebook != null) immersive();
    }
    private boolean hasLocalPage() {
        if (isFinishing() || isDestroyed() || notebook == null) return false;
        String url = notebook.getUrl();
        if (url == null) return false;
        Uri location = Uri.parse(url);
        return local(location) && "/assets/web/index.html".equals(location.getEncodedPath());
    }
    private void pdfResult(String token, JSONObject file, String errorText) {
        runOnUiThread(() -> {
            synchronized (localActions) {
                if (!token.equals(pdfRequest) || !hasLocalPage()) {
                    if (token.equals(pdfRequest)) pdfRequest = null;
                    if (file != null) pdfStore.removeStored(file.optString("fileId"));
                    return;
                }
                pdfRequest = null;
            }
            JSONObject detail = new JSONObject();
            try {
                detail.put("requestId", token).put("file", file == null ? JSONObject.NULL : file);
                if (errorText != null) detail.put("error", errorText);
            } catch (JSONException invalid) { return; }
            String json = detail.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
            notebook.evaluateJavascript("window.dispatchEvent(new CustomEvent('moxu-pdf-picked',{detail:" + json + "}))", null);
        });
    }
    private final class LocalActions {
        @JavascriptInterface public synchronized boolean choosePdf(String token) {
            if (stopped || pdfRequest != null || token == null || !token.matches("[A-Za-z0-9_-]{1,128}")) return false;
            pdfRequest = token;
            runOnUiThread(() -> {
                if (!hasLocalPage()) { pdfResult(token, null, "文档页面已关闭"); return; }
                try { selectPdf(); }
                catch (ActivityNotFoundException ex) { pdfResult(token, null, "设备未提供文件选择器"); }
            });
            return true;
        }
        @JavascriptInterface public String confirmPickedPdf(String id) {
            if (id == null) return "PDF 暂存副本不可用";
            try {
                pdfStore.confirmPicked(id);
                return "";
            } catch (NativePdfStore.InsufficientSpace | NativePdfStore.RegistrationFailed ex) {
                return ex.getMessage();
            } catch (Exception ex) { return "无法保存 PDF 副本，请检查本机剩余空间后重试。"; }
        }
        @JavascriptInterface public String beginPdfImport(String name, long size) {
            return name == null ? "" : pdfStore.beginImport(name, size);
        }
        @JavascriptInterface public boolean writePdfImport(String id, String data) {
            return id != null && data != null && pdfStore.writeImport(id, data);
        }
        @JavascriptInterface public boolean finishPdfImport(String id) {
            return id != null && pdfStore.finishImport(id);
        }
        @JavascriptInterface public void cancelPdfImport(String id) {
            if (id != null) pdfStore.cancelImport(id);
        }
        @JavascriptInterface public String interruptedPdfImports() {
            return pdfStore.interruptedImports();
        }
        @JavascriptInterface public boolean settlePdfImport(String id, boolean keep) {
            return id != null && pdfStore.settleImport(id, keep);
        }
        @JavascriptInterface public boolean removeStoredPdf(String id) {
            return id != null && pdfStore.removeStored(id);
        }
        @JavascriptInterface public boolean discardPdfImport(String id) {
            return id != null && pdfStore.discard(id);
        }
        @JavascriptInterface public void openQuark() {
            runOnUiThread(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(QUARK)).addCategory(Intent.CATEGORY_BROWSABLE)); }
                catch (ActivityNotFoundException ex) { message("请安装浏览器后打开夸克网盘"); }
            });
        }
        private final ExportStaging export = new ExportStaging();
        private final BackupStaging backup = new BackupStaging();
        private boolean backingUp;
        private boolean staging;

        @JavascriptInterface public synchronized boolean beginBackup() {
            if (stopped || staging || pending != null || !exportJobs.reserve(exportOwner)) return false;
            try {
                backup.begin(getCacheDir());
                backingUp = staging = true;
                return true;
            } catch (IOException | RuntimeException ex) { cancelExport(); return false; }
        }

        @JavascriptInterface public synchronized boolean writeBackupText(String text) {
            if (!backingUp) return false;
            try { backup.append(text); return true; }
            catch (IOException ex) { cancelExport(); return false; }
        }
        private boolean stopped;

        @JavascriptInterface public synchronized boolean beginExport(long size) {
            if (stopped || staging || pending != null || !exportJobs.reserve(exportOwner)) return false;
            try {
                export.begin(getCacheDir(), size);
                staging = true;
                return true;
            } catch (IOException | RuntimeException ex) { cancelExport(); return false; }
        }

        @JavascriptInterface public synchronized boolean writeExportChunk(String encoded) {
            if (!staging || backingUp) return false;
            try {
                export.append(encoded);
                return true;
            } catch (IOException | IllegalArgumentException ex) {
                cancelExport();
                return false;
            }
        }

        @JavascriptInterface public synchronized boolean finishExport(String name, String type) {
            return finishExportConfirmed(name, type, null);
        }
        @JavascriptInterface public synchronized boolean finishExportConfirmed(String name, String type, String requestId) {
            if (!staging || name == null || (requestId != null && !requestId.matches("[A-Za-z0-9_-]{1,128}"))) return false;
            try {
                File ready = backingUp ? backup.finish() : export.finish();
                backingUp = staging = false;
                pendingExportId = requestId == null ? "legacy-" + java.util.UUID.randomUUID() : requestId;
                if (!exportJobs.choose(exportOwner, pendingExportId)) {
                    pendingExportId = null;
                    ready.delete();
                    return false;
                }
                pendingBytes = ready.length();
                pending = ready;
                runOnUiThread(() -> chooseDestination(ready, name, type));
                return true;
            } catch (IOException ex) {
                cancelExport();
                return false;
            }
        }

        @JavascriptInterface public String exportState() { return exportJobs.state(); }
        @JavascriptInterface public boolean acknowledgeExport(String token) { return exportJobs.acknowledge(token); }
        @JavascriptInterface public synchronized void cancelExport() {
            if (exportJobs != null) exportJobs.release(exportOwner);
            backup.abort();
            backingUp = false;
            export.abort();
            staging = false;
        }

        synchronized void stop() {
            stopped = true;
            cancelExport();
        }
    }
    private void chooseDestination(File staged, String name, String type) {
        if (isFinishing() || isDestroyed()) {
            pending = null; staged.delete();
            exportJobs.finish(pendingExportId, false, false, "导出页面已关闭，请重新选择保存位置。");
            return;
        }
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(type == null || type.isEmpty() ? "application/octet-stream" : type)
                .putExtra(Intent.EXTRA_TITLE, name.replace('/', '_').replace('\\', '_'));
        try { startActivityForResult(create, SAVE); }
        catch (RuntimeException ex) {
            String token = pendingExportId;
            pending = null; pendingExportId = null; staged.delete();
            exportResult(token, false, false, "设备未提供文件保存器");
        }
    }
    @Override protected void onStart() { super.onStart(); visible = true; }
    @Override protected void onStop() { visible = false; super.onStop(); }
    private void askNotificationPermission() {
        if (microphone == null) { requestingMicrophone = false;return; }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
                !getSharedPreferences("notebook_recording", MODE_PRIVATE).getBoolean("notificationAsked", false)) {
            getSharedPreferences("notebook_recording", MODE_PRIVATE).edit().putBoolean("notificationAsked", true).apply();
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS);
        } else completeMicrophone(true);
    }
    private void completeMicrophone(boolean allowed) {
        PermissionRequest current = microphone;
        requestingMicrophone = false; microphone = null; microphoneExplanation = null;
        if (current == null) return;
        if (allowed && hasLocalPage() && local(current.getOrigin()) && NativePrivacy.accepted(this) &&
                checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            microphoneAuthorized = true; current.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else current.deny();
    }
    private void closePrivacySession() {
        if (microphoneExplanation != null) microphoneExplanation.dismiss();
        RecordingNoticeService.unlisten(interrupted);
        RecordingNoticeService.finish();
        if (notebook != null) notebook.removeJavascriptInterface("MoxuPrivacy");
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == SAVE && pending != null) {
            String token = pendingExportId;
            File staged = pending;
            long bytes = pendingBytes;
            pendingExportId = null;
            pending = null;
            if (!exportJobs.choosing(token)) return;
            if (!exportJobs.write(token)) {
                staged.delete();
                exportResult(token, false, false, "无法记录导出任务，请检查本机存储后重试。");
                return;
            }
            if (result != RESULT_OK || data == null || data.getData() == null) {
                staged.delete(); exportResult(token, false, true, null); return;
            }
            Uri uri = data.getData();
            android.content.ContentResolver resolver = getApplicationContext().getContentResolver();
            ExportJobs jobs = exportJobs;
            java.lang.ref.WeakReference<NotebookActivity> activity = new java.lang.ref.WeakReference<>(this);
            files.execute(() -> {
                boolean ok = false;
                try (FileInputStream in = new FileInputStream(staged)) {
                    DocumentExport.write(resolver, uri, "wt", in, bytes);
                    ok = true;
                } catch (IOException | RuntimeException ex) {
                    ok = false;
                } finally { staged.delete(); }
                String error = ok ? null : "保存未完成，请勿使用刚导出的文件。请检查剩余空间后重试。";
                if (!jobs.finish(token, ok, false, error)) return;
                NotebookActivity target = activity.get();
                if (target != null) target.deliverExportResult(token, ok, false, error);
            });
        }
    }
    private void exportResult(String token, boolean ok, boolean canceled, String error) {
        if (exportJobs.finish(token, ok, canceled, error)) deliverExportResult(token, ok, canceled, error);
    }
    private void deliverExportResult(String token, boolean ok, boolean canceled, String error) {
        runOnUiThread(() -> {
            if (token.startsWith("legacy-")) {
                if (!canceled) message(ok ? "文件已保存" : error);
                exportJobs.acknowledge(token);
                return;
            }
            if (!hasLocalPage()) return;
            JSONObject detail = new JSONObject();
            try {
                detail.put("requestId", token).put("ok", ok).put("canceled", canceled);
                if (error != null) detail.put("error", error);
            } catch (JSONException invalid) { return; }
            notebook.evaluateJavascript("window.dispatchEvent(new CustomEvent('moxu-export-result',{detail:" + detail + "}))", null);
        });
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        File staged = pending;
        if (staged != null) {
            state.putString("exportFile", staged.getName());
            state.putLong("exportBytes", pendingBytes);
            state.putString("exportRequestId", pendingExportId);
        }
    }
    @Override protected void onDestroy() {
        if (startupFailure != null) startupFailure.dismiss();
        if (chooser != null) chooser.onReceiveValue(null);
        if (isFinishing() && pending != null) {
            pending.delete();exportJobs.finish(pendingExportId, false, true, null);
        }
        if (microphone != null) { microphone.deny(); microphone = null; }
        closePrivacySession();
        if (pdfStore != null) pdfStore.close();
        if (inkBridge != null) inkBridge.close();
        if (notebook != null) {
            notebook.removeJavascriptInterface("MoxuBootstrap");
            localBridges.close();
            notebook.destroy();
        }
        localActions.stop();
        files.shutdown();
        super.onDestroy();
    }
}
