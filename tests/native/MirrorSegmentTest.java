package app.moxu.notebook;

import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.Arrays;

public final class MirrorSegmentTest {
    private interface Operation {void run() throws Exception;}
    private static void fails(Operation action) throws Exception {
        try{action.run();throw new AssertionError("Expected I/O failure");}catch(IOException expected){}
    }
    public static void main(String[] args) throws Exception {
        File dir=Files.createTempDirectory("mirror-atomic-").toFile();
        File target=new File(dir,"base.moxu");
        byte[] bytes=new byte[600001];for(int i=0;i<bytes.length;i++)bytes[i]=(byte)i;
        String hash=MirrorSegment.hex(MessageDigest.getInstance("SHA-256").digest(bytes));
        try{
            MirrorSegment partial=new MirrorSegment(dir,bytes.length);
            partial.write(new byte[65536]);fails(()->partial.publish(target,hash));
            partial.abort();if(target.exists())throw new AssertionError("Partial exposed");
            MirrorSegment wrong=new MirrorSegment(dir,bytes.length);wrong.write(bytes);
            fails(()->wrong.publish(target,"0".repeat(64)));wrong.abort();
            MirrorSegment ok=new MirrorSegment(dir,bytes.length);
            for(int at=0;at<bytes.length;at+=196608)ok.write(Arrays.copyOfRange(bytes,at,Math.min(at+196608,bytes.length)));
            fails(()->ok.write(new byte[]{1}));ok.publish(target,hash);
            MirrorSegment duplicate=new MirrorSegment(dir,bytes.length);duplicate.write(bytes);
            fails(()->duplicate.publish(target,hash));duplicate.abort();
            if(!Arrays.equals(bytes,Files.readAllBytes(target.toPath()))||dir.list().length!=1)throw new AssertionError("Corrupt or leftover mirror");
            System.out.println("Mirror filesystem: streamed commit, truncation, hash mismatch, length bounds, immutable overwrite, cleanup PASS");
        }finally{for(File f:dir.listFiles())f.delete();dir.delete();}
    }
}
