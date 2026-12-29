package app.moxu.notebook;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.Set;
import java.util.concurrent.*;
public final class CrashLogTest {
    private static int checks;
    static void check(boolean ok){if(!ok)throw new AssertionError("diagnostics check "+(checks+1));checks++;}
    public static void main(String[] args) throws Exception {
        Path root=Files.createTempDirectory("moxu-crash");File file=root.resolve("logs/crash.log").toFile();
        try {
            check(new String(CrashLog.snapshot(file),StandardCharsets.UTF_8).contains("No recent errors"));
            Throwable t=new IllegalStateException("user account document uri secret",new IllegalArgumentException("secret text"));
            String stack=CrashLog.stack(t);
            check(!stack.contains("secret"));check(!stack.contains("user account"));
            check(stack.contains("IllegalStateException"));check(stack.contains("IllegalArgumentException"));
            check(stack.contains("app.moxu.notebook.CrashLogTest.main"));
            Set<String> files=Set.of("editor.js","index.html");
            String js=CrashLog.script("rejection","editor.js@23:95\nhttps://evil/secret.js@11:20\npassword.js@11:20\nindex.html@5:1",files);
            check(js.contains("editor.js@23:95"));check(js.contains("index.html@5:1"));
            check(!js.contains("evil"));check(!js.contains("password"));check(CrashLog.script("copy note","",files)==null);
            CrashLog.append(file,"first entry");byte[] block=new byte[3200];java.util.Arrays.fill(block,(byte)'x');
            String payload=new String(block,StandardCharsets.US_ASCII);
            ExecutorService pool=Executors.newFixedThreadPool(4);
            try {java.util.List<Future<?>> jobs=new java.util.ArrayList<>();
                for(int i=0;i<120;i++)jobs.add(pool.submit(()->{CrashLog.append(file,payload);return null;}));
                for(Future<?> job:jobs)job.get();
            }finally{pool.shutdown();}
            CrashLog.append(file,"latest completed entry");
            String out=new String(CrashLog.snapshot(file),StandardCharsets.UTF_8);
            check(file.length()<=200*1024);check(out.endsWith("latest completed entry\n"));check(!out.contains("first entry"));
            check(!root.resolve("logs/crash.next").toFile().exists());
            CrashLog.clear(file);check(!file.exists());
            System.out.println(checks+" native crash log and redaction checks passed");
        }finally{try(java.util.stream.Stream<Path> paths=Files.walk(root)){paths.sorted(java.util.Comparator.reverseOrder()).forEach(p->{try{Files.deleteIfExists(p);}catch(Exception e){throw new RuntimeException(e);}});}}
    }
}
