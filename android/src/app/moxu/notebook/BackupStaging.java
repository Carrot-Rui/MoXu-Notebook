package app.moxu.notebook;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

// Write the portable moxu-3 envelope and hash the original JSON payload as it arrives.
final class BackupStaging {
    private File file;
    private OutputStream output;
    private MessageDigest digest;

    void begin(File directory) throws IOException {
        try { digest = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException ex) { throw new IOException(ex); }
        file = ExportStaging.beginFile(directory);
        output = new BufferedOutputStream(new FileOutputStream(file), 65536);
        output.write("{\"format\":\"moxu-3\",\"payload\":\"".getBytes(StandardCharsets.UTF_8));
    }

    void append(String json) throws IOException {
        if (output == null || json == null || json.length() > 262144) throw new IOException("Invalid backup chunk");
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        digest.update(bytes);
        int start = 0;
        for (int i = 0; i < bytes.length; i++) {
            if (bytes[i] == '"' || bytes[i] == '\\') {
                output.write(bytes, start, i - start);
                output.write('\\');
                start = i;
            }
        }
        output.write(bytes, start, bytes.length - start);
    }

    File finish() throws IOException {
        if (output == null) throw new IOException("No backup");
        StringBuilder end = new StringBuilder("\",\"checksum\":\"");
        for (byte b : digest.digest()) end.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
        output.write(end.append("\"}").toString().getBytes(StandardCharsets.UTF_8));
        output.close();
        File ready = ExportStaging.markReady(file);
        output = null;
        file = null;
        return ready;
    }

    void abort() {
        if (output != null) try { output.close(); } catch (IOException ignored) {}
        if (file != null) file.delete();
        output = null;
        file = null;
    }
}
