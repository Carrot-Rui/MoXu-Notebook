package app.moxu.notebook;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Pattern;

final class ExportStaging {
    static final int CHUNK_BYTES = 192 * 1024;
    // Activities may be recreated while a picker or a different export is active.
    // Preserve the restored picker and all files made by this process.
    private static final String ACTIVE = "export-" + UUID.randomUUID() + "-";
    private static final Pattern OWNED = Pattern.compile("export-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]+\\.(?:part|tmp)");

    static void cleanInterrupted(File directory) {
        cleanInterrupted(directory, null);
    }

    static void cleanInterrupted(File directory, File picker) {
        File[] stale = directory.listFiles((parent, name) -> !name.startsWith(ACTIVE)
                && (picker == null || !name.equals(picker.getName())) && OWNED.matcher(name).matches());
        if (stale != null) for (File part : stale) if (part.isFile()) part.delete();
    }

    static File beginFile(File directory) throws IOException {
        return File.createTempFile(ACTIVE, ".part", directory);
    }

    static File markReady(File part) throws IOException {
        String name = part.getName();
        File target = new File(part.getParentFile(), name.substring(0, name.length() - ".part".length()) + ".tmp");
        if (target.exists() || !part.renameTo(target)) throw new IOException("Cannot finalize export");
        return target;
    }
    private File file;
    private FileOutputStream stream;
    private long expected;
    private long written;

    void begin(File directory, long size) throws IOException {
        if (file != null || size < 0) throw new IOException("Export already started or invalid size");
        file = beginFile(directory);
        try {
            stream = new FileOutputStream(file);
            expected = size;
            written = 0;
        } catch (IOException ex) {
            abort();
            throw ex;
        }
    }

    void append(String encoded) throws IOException {
        if (stream == null || encoded == null || encoded.length() > CHUNK_BYTES / 3 * 4) {
            throw new IOException("Invalid export chunk");
        }
        byte[] raw = Base64.getDecoder().decode(encoded);
        if (raw.length == 0 || raw.length > expected - written) throw new IOException("Invalid export size");
        stream.write(raw);
        written += raw.length;
    }

    File finish() throws IOException {
        if (stream == null || written != expected) throw new IOException("Export is incomplete");
        stream.close();
        File ready = markReady(file);
        stream = null;
        file = null;
        return ready;
    }

    void abort() {
        if (stream != null) {
            try { stream.close(); } catch (IOException ignored) {}
            stream = null;
        }
        if (file != null) {
            file.delete();
            file = null;
        }
    }
}
