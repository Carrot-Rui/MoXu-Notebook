package app.moxu.notebook;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import java.util.Set;

/** This sink accepts code locations, never Throwable messages, JS messages or raw URLs. */
public final class CrashLog {
    public static final int LIMIT = 200 * 1024;
    private CrashLog() {}
    public static synchronized void append(File file, String trustedText) throws IOException {
        byte[] record = (Instant.now()+" "+trustedText+"\n").getBytes(StandardCharsets.UTF_8);
        if (record.length > 16 * 1024) throw new IOException("oversized record");
        Files.createDirectories(file.getParentFile().toPath());
        long length = file.length();
        if (length + record.length <= LIMIT) {
            try (FileOutputStream out = new FileOutputStream(file,true)) { out.write(record); }
            return;
        }
        File tmp = new File(file.getParentFile(),"crash.next");
        try (RandomAccessFile old = new RandomAccessFile(file,"r");
             OutputStream out = new BufferedOutputStream(new FileOutputStream(tmp))) {
            old.seek(Math.max(0,length-(LIMIT-record.length)));
            // Skip a partial UTF-8 line at the oldest boundary.
            while (old.getFilePointer()<length && old.read()!='\n') {}
            byte[] block=new byte[8192];
            for(int n;(n=old.read(block))!=-1;)out.write(block,0,n);
            out.write(record);
        }
        Files.move(tmp.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
    }
    public static synchronized byte[] snapshot(File file) throws IOException {
        if(!file.isFile())return "No recent errors.\n".getBytes(StandardCharsets.UTF_8);
        try(RandomAccessFile in=new RandomAccessFile(file,"r")){
            int length=(int)Math.min(in.length(),LIMIT);
            byte[] out=new byte[length];in.seek(in.length()-length);in.readFully(out);return out;
        }
    }
    public static synchronized void clear(File file) throws IOException { Files.deleteIfExists(file.toPath()); }
    public static String stack(Throwable error) {
        StringBuilder out=new StringBuilder("NATIVE");
        for(int chain=0;error!=null&&chain<4;chain++,error=error.getCause()){
            out.append(chain==0?' ':'\n').append(error.getClass().getName().replaceAll("[^A-Za-z0-9_.$]","_"));
            StackTraceElement[] frames=error.getStackTrace();
            for(int i=0;i<Math.min(frames.length,18);i++){
                StackTraceElement frame=frames[i];
                String code=frame.getClassName()+"."+frame.getMethodName();
                if(code.length()<=200 && code.matches("[A-Za-z0-9_.$<>-]+"))
                    out.append("\n  at ").append(code).append(':').append(frame.getLineNumber());
            }
        }
        return out.toString();
    }
    public static String script(String kind,String raw,Set<String> bundled){
        if(!"error".equals(kind)&&!"rejection".equals(kind))return null;
        StringBuilder out=new StringBuilder("JS ").append(kind);
        if(raw==null||raw.length()>1600)return out.toString();
        String[] lines=raw.split("\n",13);
        for(int i=0;i<Math.min(12,lines.length);i++){
            String line=lines[i];int at=line.indexOf('@');
            if(at<1||!line.matches("[a-z][a-z0-9-]{0,48}\\.(?:m?js|html)@[0-9]{1,9}:[0-9]{1,9}"))continue;
            if(bundled.contains(line.substring(0,at)))out.append("\n  at ").append(line);
        }
        return out.toString();
    }
}
