package app.moxu.notebook;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.util.Base64;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.SequenceInputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import org.json.JSONObject;

/** Exercise the actual Android staging bridge using a local, streamed DAV fixture. */
public final class DavListingDeviceTest extends Instrumentation {
    private static final String BASE = "https://example.invalid/notes/MoxuSync-v1/commits/";
    private static final String START = "<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\">";
    private static final String END = "</d:multistatus>";
    private static String row(String url) {
        return "<d:response><d:href>" + url + "</d:href></d:response>";
    }
    private static String padded(char c, int n) { return new String(new char[n]).replace('\0',c); }
    private static ByteArrayInputStream input(String value) {
        return new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8));
    }
    private static JSONObject list(MoxuSyncBridge bridge, InputStream stream, long size) throws Exception {
        Method m = MoxuSyncBridge.class.getDeclaredMethod("stage", InputStream.class, long.class, String.class);
        m.setAccessible(true);
        return (JSONObject)m.invoke(bridge, stream, size, BASE);
    }
    private static String read(MoxuSyncBridge bridge, JSONObject response) throws Exception {
        String file = response.getString("file");
        try {
            int n = response.getInt("size");
            if (!response.optBoolean("commitIndex") || n > 4096) throw new AssertionError("Unbounded DAV directory");
            return n == 0 ? "" : new String(Base64.decode(bridge.readFile(file, 0, n), Base64.NO_WRAP),StandardCharsets.UTF_8);
        } finally { bridge.dropFile(file); }
    }
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }
    @Override public void onStart() {
        Bundle report = new Bundle();
        int code = Activity.RESULT_CANCELED;
        Activity activity = null;
        try {
            if (!NativePrivacy.accepted(getTargetContext())) throw new AssertionError("Use a consented test profile");
            activity = startActivitySync(new Intent(getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            Field field = MainActivity.class.getDeclaredField("sync");field.setAccessible(true);
            MoxuSyncBridge bridge = (MoxuSyncBridge)field.get(activity);
            if (bridge == null) throw new AssertionError("Missing bridge");
            String a = padded('a',64), b = padded('b',64), c = padded('c',64);
            String first = START + row(a+".json") + row(BASE+"nested/"+b+".json") +
                row("https://another.invalid/notes/MoxuSync-v1/commits/"+a+".json");
            String last = row(BASE+b+".json") + row("/notes/MoxuSync-v1/commits/"+c+".json")+END;
            byte[] ignored = ("<d:response><d:href>other.txt</d:href><d:propstat><d:prop><d:displayname>"+
                padded('z',4096)+"</d:displayname></d:prop></d:propstat></d:response>").getBytes(StandardCharsets.UTF_8);
            ArrayList<InputStream> parts = new ArrayList<>();parts.add(input(first));
            for(int i=0;i<4200;i++)parts.add(new ByteArrayInputStream(ignored));
            parts.add(input(last));
            long size = first.length()+last.length()+4200L*ignored.length;
            try (InputStream source = new SequenceInputStream(Collections.enumeration(parts))) {
                String actual = read(bridge,list(bridge,source,size));
                if (!(a+"\n"+b+"\n"+c+"\n").equals(actual)) throw new AssertionError("Invalid DAV index");
            }
            if (!read(bridge,list(bridge,input(START+END),-1)).isEmpty()) throw new AssertionError("Empty listing");
            for (int i=0;i<7;i++) {
                boolean rejected=false;
                try { list(bridge,input(START+row(a+".json")),-1); } catch (Exception expected) { rejected=true; }
                if(!rejected) throw new AssertionError("Truncated listing accepted");
            }
            if (!(c+"\n").equals(read(bridge,list(bridge,input(START+row(c+".json")+END),-1))))
                throw new AssertionError("Temporary slot leaked");
            report.putString("stream","PASS "+size+" byte DAV XML -> 195 bytes, absolute and relative URLs, foreign paths excluded, empty and truncated listings, slot reuse\n");
            code=Activity.RESULT_OK;
        } catch(Throwable e) {
            report.putString("stream","FAIL "+android.util.Log.getStackTraceString(e)+"\n");
        } finally {
            if(activity!=null)runOnMainSync(activity::finish);
            finish(code,report);
        }
    }
}
