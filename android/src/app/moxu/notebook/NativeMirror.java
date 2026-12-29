package app.moxu.notebook;

import android.app.Activity;
import android.content.Intent;
import android.content.UriPermission;
import android.content.SharedPreferences;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Immutable segment bytes become reachable only after the atomic manifest commit.
// The mirror lives outside WebView data/cache. App data clearing/uninstall removes it.
public final class NativeMirror {
    static final int PICK_TREE=4372;
    private static final int BLOCK=196608;
    private final Activity activity;
    private final WebView web;
    private final File directory;
    private final AtomicFile index;
    private final SharedPreferences prefs;
    private final ExecutorService copies=Executors.newSingleThreadExecutor();
    private final java.util.Map<String,Long> readyExports=new java.util.HashMap<>();
    private boolean choosing;
    private Write pending;
    private static final class Write {
        MirrorSegment segment;
        String token,name,previous; long size,revision,clock;
    }
    NativeMirror(Activity a, WebView w) {
        activity=a; web=w; directory=new File(a.getFilesDir(),"backups");
        directory.mkdirs(); index=new AtomicFile(new File(directory,"manifest.json"));
        prefs=a.getSharedPreferences("native-mirror",0);
        try { clean(head()); File[] stale=directory.listFiles((dir,name)->name.startsWith("export-")&&safe(name));
            if(stale!=null)for(File f:stale)if(f.lastModified()<System.currentTimeMillis()-86400000L)f.delete();
        } catch(Exception ignored) { /* Preserve evidence on damaged manifest. */ }
    }
    private static boolean safe(String n) {
        return n!=null && n.matches("(base|delta|export)-[a-fA-F0-9-]{36}\\.moxu");
    }
    private JSONObject head() throws Exception {
        if(!index.getBaseFile().exists()&&!new File(index.getBaseFile()+".bak").exists())
            return new JSONObject().put("files",new JSONArray()).put("revision",0).put("clock",0).put("head","");
        return new JSONObject(new String(index.readFully(),StandardCharsets.UTF_8));
    }
    private void clean(JSONObject h) throws Exception {
        java.util.Set<String> keep=new java.util.HashSet<>(); JSONArray rows=h.getJSONArray("files");
        for(int i=0;i<rows.length();i++)keep.add(rows.getJSONObject(i).getString("name"));
        File[] files=directory.listFiles(); if(files==null)return;
        for(File f:files)if((safe(f.getName())&&!f.getName().startsWith("export-")||f.getName().startsWith(".pending-"))&&!keep.contains(f.getName()))f.delete();
    }
    // Kept outside the WebView so storage eviction cannot reset the restore guard.
    @JavascriptInterface public synchronized boolean protectMirror(boolean protect) {
        return prefs.edit().putBoolean("restoreBlocked",protect).commit();
    }
    @JavascriptInterface public synchronized String listMirrorSnapshots() {
        try {return head().put("folder",prefs.getString("tree","")).put("restoreBlocked",prefs.getBoolean("restoreBlocked",false)).toString();}
        catch(Exception e) {return "{\"error\":\"镜像目录无法读取\"}";}
    }
    @JavascriptInterface public synchronized String beginMirrorSnapshot(String name,long size,String previous,long rev,long clock) {
        if(pending!=null||!safe(name)||size<=0||rev<0||clock<0)return "";
        Write p=new Write();
        try {
            JSONObject h=head(); if(!name.startsWith("export-")&&!h.getString("head").equals(previous)||new File(directory,name).exists()||
                    name.startsWith("delta-")&&h.getJSONArray("files").length()==0)return "";
            p.token=UUID.randomUUID().toString();p.name=name;p.size=size;p.previous=previous;p.revision=rev;p.clock=clock;
            p.segment=new MirrorSegment(directory,size);
            pending=p;return p.token;
        }catch(Exception e){if(p.segment!=null)p.segment.abort();return "";}
    }
    @JavascriptInterface public synchronized boolean writeMirrorChunk(String token,String data) {
        Write p=pending;
        if(p==null||!p.token.equals(token)||data==null||data.length()>BLOCK*4/3)return false;
        try {
            p.segment.write(Base64.decode(data,Base64.NO_WRAP));return true;
        }catch(Exception e){cancelMirrorSnapshot(token);return false;}
    }
    @JavascriptInterface public synchronized boolean commitMirrorSnapshot(String token,String expectedHash) {
        Write p=pending;if(p==null||!p.token.equals(token))return false;
        try {
            if(p.name.startsWith("export-")){
                p.segment.publish(new File(directory,p.name),expectedHash);
                readyExports.put(p.name,p.size);
                pending=null;return true;
            }
            JSONObject h=head();if(prefs.getBoolean("restoreBlocked",false)||!h.getString("head").equals(p.previous))throw new IOException();
            JSONArray rows=p.name.startsWith("base-")?new JSONArray():h.getJSONArray("files");
            rows.put(new JSONObject().put("name",p.name).put("size",p.size).put("sha256",expectedHash));
            p.segment.publish(new File(directory,p.name),expectedHash);
            JSONObject next=new JSONObject().put("files",rows).put("revision",p.revision).put("clock",p.clock)
                    .put("updated",System.currentTimeMillis()).put("head",p.name);
            FileOutputStream stream=index.startWrite();
            try { stream.write(next.toString().getBytes(StandardCharsets.UTF_8));index.finishWrite(stream); }
            catch(Exception e){index.failWrite(stream);throw e;}
            pending=null;try{clean(next);}catch(Exception ignored){} return true;
        }catch(Exception e){cancelMirrorSnapshot(token);return false;}
    }
    @JavascriptInterface public synchronized void cancelMirrorSnapshot(String token) {
        if(pending==null||!pending.token.equals(token))return;
        pending.segment.abort();pending=null;
    }
    // Convenience method for small complete snapshots. Large callers use the chunk interface.
    @JavascriptInterface public synchronized boolean saveMirrorSnapshot(String filename,String base64OrBytes) {
        if(!safe(filename)||!filename.startsWith("base-")||base64OrBytes==null||base64OrBytes.length()>BLOCK*4/3)return false;
        try{
            byte[] bytes=Base64.decode(base64OrBytes,Base64.NO_WRAP);
            String id=beginMirrorSnapshot(filename,bytes.length,head().getString("head"),0,0);
            if(id.isEmpty())return false;
            return writeMirrorChunk(id,base64OrBytes)&&commitMirrorSnapshot(id,MirrorSegment.hex(MessageDigest.getInstance("SHA-256").digest(bytes)));
        }catch(Exception e){return false;}
    }
    @JavascriptInterface public synchronized String readMirrorChunk(String filename,long offset,int n) {
        if(!safe(filename)||offset<0||n<=0||n>BLOCK)return "";
        try(RandomAccessFile f=new RandomAccessFile(new File(directory,filename),"r")){
            if(offset>f.length()-n)return "";f.seek(offset);byte[] b=new byte[n];f.readFully(b);return Base64.encodeToString(b,Base64.NO_WRAP);
        }catch(Exception e){return "";}
    }
    private void result(String type,boolean ok,String error){
        try {
            JSONObject value=new JSONObject().put("ok",ok).put("error",error);
            activity.runOnUiThread(()->{if(!activity.isDestroyed())web.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('"+type+"',{detail:"+value+"}))",null);});
        }catch(Exception ignored){}
    }
    @JavascriptInterface public synchronized boolean chooseMirrorDirectory(){
        if(choosing)return false;choosing=true;
        activity.runOnUiThread(()->{
            try{Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION|
                    Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);activity.startActivityForResult(pick,PICK_TREE);}
            catch(Exception e){synchronized(this){choosing=false;}result("moxu-mirror-directory",false,"无法打开文件夹选择器");}
        });return true;
    }
    public synchronized boolean onResult(int request,int resultCode,Intent data){
        if(request!=PICK_TREE)return false;choosing=false;
        if(resultCode!=Activity.RESULT_OK||data==null||data.getData()==null){result("moxu-mirror-directory",false,"");return true;}
        try{
            Uri uri=data.getData();int flags=data.getFlags()&(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if((flags&Intent.FLAG_GRANT_WRITE_URI_PERMISSION)==0)throw new IOException();
            if ((flags & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0)
                activity.getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            else activity.getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            String old=prefs.getString("tree","");
            prefs.edit().putString("tree",uri.toString()).apply();
            if(!old.isEmpty()&&!old.equals(uri.toString()))releaseTree(Uri.parse(old));
            result("moxu-mirror-directory",true,"");
        }catch(Exception e){result("moxu-mirror-directory",false,"未取得持久写入授权，请重新选择文件夹");}
        return true;
    }
    private void releaseTree(Uri uri) {
        for (UriPermission permission : activity.getContentResolver().getPersistedUriPermissions()) {
            if (!permission.getUri().equals(uri)) continue;
            try {
                if (permission.isReadPermission() && permission.isWritePermission())
                    activity.getContentResolver().releasePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                else if (permission.isWritePermission())
                    activity.getContentResolver().releasePersistableUriPermission(uri,Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                else if (permission.isReadPermission())
                    activity.getContentResolver().releasePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException ignored) { /* The provider may already have revoked the grant. */ }
            break;
        }
    }
    @JavascriptInterface public synchronized boolean exportMirrorFile(String filename){
        String tree=prefs.getString("tree","");if(tree.isEmpty()||!safe(filename)||!filename.startsWith("export-"))return false;
        Long expected=readyExports.remove(filename);
        if(expected==null)return false;
        File file=new File(directory,filename);
        if(copies.isShutdown()||file.length()!=expected){file.delete();return false;}
        try {
            // Open before releasing the monitor. Later compaction can unlink this file safely.
            FileInputStream in=new FileInputStream(file);file.delete(); copies.execute(()->{
                Uri created=null;try(FileInputStream source=in){
                    Uri root=Uri.parse(tree), parent=DocumentsContract.buildDocumentUriUsingTree(root,DocumentsContract.getTreeDocumentId(root));
                    created=DocumentsContract.createDocument(activity.getContentResolver(),parent,"application/json","墨序镜像-"+System.currentTimeMillis()+".moxu");
                    if(created==null)throw new IOException();
                    DocumentExport.write(activity.getContentResolver(),created,"w",source,expected);
                    result("moxu-mirror-export",true,"");
                }catch(Exception e){
                    if(created!=null)try{DocumentsContract.deleteDocument(activity.getContentResolver(),created);}catch(Exception ignored){}
                    result("moxu-mirror-export",false,"无法写入系统文件夹，请检查空间并重新授权");
                }
            });return true;
        }catch(Exception e){return false;}
    }
    public synchronized void close(){
        if(pending!=null)cancelMirrorSnapshot(pending.token);
        for(String name:readyExports.keySet())new File(directory,name).delete();
        readyExports.clear();
        copies.shutdown();
    }
}
