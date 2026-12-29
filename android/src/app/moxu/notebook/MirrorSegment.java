package app.moxu.notebook;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.UUID;

/** A staged immutable segment is visible only after its exact length and hash match. */
final class MirrorSegment {
    private final File temporary;
    private final long expectedSize;
    private final FileOutputStream out;
    private final MessageDigest digest;
    private long written;

    MirrorSegment(File directory,long size) throws IOException {
        if(size<=0)throw new IOException("Empty mirror");
        try {digest=MessageDigest.getInstance("SHA-256");}
        catch(NoSuchAlgorithmException e){throw new IOException(e);}
        expectedSize=size;
        temporary=new File(directory,".pending-"+UUID.randomUUID());
        out=new FileOutputStream(temporary);
    }
    void write(byte[] bytes) throws IOException {
        if(bytes.length==0||expectedSize-written<bytes.length)throw new IOException("Invalid mirror chunk");
        out.write(bytes);digest.update(bytes);written+=bytes.length;
    }
    void publish(File target,String expectedHash) throws IOException {
        if(written!=expectedSize||!hex(digest.digest()).equals(expectedHash))throw new IOException("Incomplete mirror");
        if(target.exists())throw new IOException("Existing immutable mirror");
        out.getFD().sync();out.close();
        Files.move(temporary.toPath(),target.toPath(),StandardCopyOption.ATOMIC_MOVE);
    }
    void abort() {
        try{out.close();}catch(IOException ignored){}temporary.delete();
    }
    static String hex(byte[] bytes){
        StringBuilder b=new StringBuilder(64);
        for(byte v:bytes)b.append(Character.forDigit((v&255)>>>4,16)).append(Character.forDigit(v&15,16));
        return b.toString();
    }
}
