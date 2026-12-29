package app.moxu.notebook;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONException;
import org.json.JSONObject;

/** One provider write per process. No Activity, document URI or filename is retained. */
final class ExportJobs {
    private static ExportJobs instance;
    static synchronized ExportJobs open(Context context, String restoredPicker) {
        if (instance == null) instance = new ExportJobs(context.getApplicationContext(), restoredPicker);
        return instance;
    }

    private final SharedPreferences storage;
    private String owner, request, phase, error;
    private boolean ok, canceled;

    private ExportJobs(Context app, String restoredPicker) {
        storage = app.getSharedPreferences("moxu-export-task", Context.MODE_PRIVATE);
        phase = storage.getString("phase", "idle");
        request = storage.getString("request", "");
        ok = storage.getBoolean("ok", false);
        canceled = storage.getBoolean("canceled", false);
        error = storage.getString("error", null);
        if (phase.equals("writing") || (phase.equals("choosing") && !request.equals(restoredPicker))) {
            // A previous process cannot tell us that a cloud provider closed successfully.
            finish(request, false, false, "导出时应用被中断，未确认文件完整。请检查保存位置后重试。");
        }
        if (restoredPicker != null && phase.equals("idle")) {
            phase = "choosing";
            request = restoredPicker;
            persist();
        }
    }
    // Caller must know before handing off to the system picker whether the
    // request survived a synchronous disk commit.
    private boolean persist() {
        return storage.edit().putString("phase", phase).putString("request", request)
                .putBoolean("ok", ok).putBoolean("canceled", canceled).putString("error", error).commit();
    }
    synchronized boolean reserve(String id) {
        if (owner != null || phase.equals("choosing") || phase.equals("writing")) return false;
        owner = id;
        return true;
    }
    synchronized void release(String id) {
        if (id.equals(owner)) owner = null;
    }
    synchronized boolean choose(String id, String token) {
        if (!id.equals(owner)) throw new IllegalStateException("Missing export owner");
        owner = null;
        request = token;
        phase = "choosing";
        ok = canceled = false;
        error = null;
        if (persist()) return true;
        phase = "idle";
        request = "";
        persist();
        return false;
    }
    synchronized boolean choosing(String token) {
        return phase.equals("choosing") && request.equals(token);
    }
    synchronized boolean write(String token) {
        if (!choosing(token)) return false;
        phase = "writing";
        return persist();
    }
    synchronized boolean finish(String token, boolean success, boolean aborted, String failure) {
        if (!request.equals(token) || !(phase.equals("writing") || phase.equals("choosing"))) return false;
        phase = "finished";
        ok = success;
        canceled = aborted;
        error = failure;
        persist();
        return true;
    }
    synchronized boolean acknowledge(String token) {
        if (!phase.equals("finished") || !request.equals(token)) return false;
        phase = "idle";
        request = "";
        error = null;
        ok = canceled = false;
        persist();
        return true;
    }
    synchronized String state() {
        try {
            return new JSONObject().put("requestId", request).put("phase", phase).put("ok", ok)
                    .put("canceled", canceled).put("error", error).toString();
        } catch (JSONException invalid) { return "{}"; }
    }
}
