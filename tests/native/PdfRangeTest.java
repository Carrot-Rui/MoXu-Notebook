package app.moxu.notebook;

import java.io.ByteArrayInputStream;
import java.io.EOFException;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.Objects;

/** Run with the JDK alongside PdfRange.java, ExportStaging.java and BackupStaging.java. */
public final class PdfRangeTest {
    private static int cases;
    static void equal(Object actual, Object expected) {
        if (!Objects.equals(actual, expected)) throw new AssertionError(actual + " != " + expected);
    }
    private static final byte[] TEXT = "0123456789".getBytes(StandardCharsets.UTF_8);
    private static void range(String method, String range, int code, String contentRange, String expected) throws Exception {
        boolean[] opened = {false};
        PdfRange.Reply reply = PdfRange.serve(method, range, TEXT.length, at -> {
            opened[0] = true;
            return new ByteArrayInputStream(TEXT, (int) at, TEXT.length - (int) at);
        });
        equal(reply.status, code);
        equal(reply.headers.get("Accept-Ranges"), "bytes");
        equal(reply.headers.get("Content-Range"), contentRange);
        try (InputStream input = reply.body) {
            equal(new String(input.readAllBytes(), StandardCharsets.UTF_8), expected);
        }
        equal(opened[0], !expected.isEmpty());
        if (!method.equals("HEAD")) equal(reply.headers.get("Content-Length"), String.valueOf(expected.length()));
        cases++;
    }
    private static void disk() throws Exception {
        Path path = Files.createTempFile("notebook-pdf-range-", ".pdf");
        long offset = (1L << 32) + 307, length = offset + 100;
        try {
            try (RandomAccessFile fixture = new RandomAccessFile(path.toFile(), "rw")) {
                fixture.setLength(length);
                fixture.seek(offset); fixture.write(TEXT);
            }
            PdfRange.Source source = at -> {
                FileInputStream input = new FileInputStream(path.toFile());
                input.getChannel().position(at);
                return input;
            };
            PdfRange.Reply a = PdfRange.serve("GET", "bytes=" + offset + "-" + (offset + 9), length, source);
            PdfRange.Reply b = PdfRange.serve("GET", "bytes=" + (offset + 5) + "-" + (offset + 7), length, source);
            try (InputStream first = a.body; InputStream second = b.body) {
                equal(first.read(), (int) '0'); equal(second.read(), (int) '5');
                equal(first.skip(6), 6L); equal(second.read(), (int) '6');
                equal(new String(first.readAllBytes(), StandardCharsets.UTF_8), "789");
                equal(second.read(), (int) '7'); equal(second.read(), -1);
                equal(a.headers.get("Content-Range"), "bytes " + offset + "-" + (offset + 9) + "/" + length);
            }
            PdfRange.Reply head = PdfRange.serve("HEAD", null, length, at -> { throw new AssertionError(); });
            equal(head.headers.get("Content-Length"), String.valueOf(length));
            equal(head.body.read(), -1);
            cases += 2;
        } finally { Files.deleteIfExists(path); }
    }
    private static void staging() throws Exception {
        Path dir = Files.createTempDirectory("notebook-pdf-stage-");
        ExportStaging writer = new ExportStaging();
        try {
            writer.begin(dir.toFile(), 10);
            writer.append(Base64.getEncoder().encodeToString("012".getBytes(StandardCharsets.UTF_8)));
            writer.append(Base64.getEncoder().encodeToString("3456789".getBytes(StandardCharsets.UTF_8)));
            Path commit = writer.finish().toPath();
            equal(Files.readString(commit), "0123456789"); Files.delete(commit); cases++;
            writer.begin(dir.toFile(), 11);
            writer.append(Base64.getEncoder().encodeToString(TEXT));
            try { writer.finish(); throw new AssertionError("Incomplete append committed"); }
            catch (java.io.IOException expected) { writer.abort(); }
            equal(dir.toFile().list().length, 0); cases++;
            Path previous = Files.createFile(dir.resolve("export-00000000-0000-4000-8000-000000000000-123.part"));
            Path other = Files.createFile(dir.resolve("other.part"));
            Path oldReady = Files.createFile(dir.resolve("export-123.tmp"));
            Path abandoned = Files.createFile(dir.resolve("export-00000000-0000-4000-8000-000000000000-456.tmp"));
            Path picking = Files.createFile(dir.resolve("export-00000000-0000-4000-8000-000000000000-789.tmp"));
            BackupStaging backup = new BackupStaging();
            try {
                writer.begin(dir.toFile(), 0);
                backup.begin(dir.toFile());
                backup.append("{\"item\":\"笔记\"}");
                ExportStaging.cleanInterrupted(dir.toFile(), picking.toFile());
                equal(Files.exists(picking), true); cases++;
                equal(Files.exists(previous), false); cases++;
                equal(Files.exists(abandoned), false); cases++;
                equal(Files.exists(oldReady) && Files.exists(other), true); cases++;
                Path export = writer.finish().toPath(), payload = backup.finish().toPath();
                ExportStaging.cleanInterrupted(dir.toFile());
                equal(export.toString().endsWith(".tmp") && Files.exists(export), true); cases++;
                equal(payload.toString().endsWith(".tmp") && Files.readString(payload).contains("笔记"), true); cases++;
                Files.delete(export); Files.delete(payload);
            } finally {
                backup.abort();Files.deleteIfExists(abandoned);Files.deleteIfExists(picking);Files.deleteIfExists(previous);Files.deleteIfExists(other);Files.deleteIfExists(oldReady);
            }
        } finally { writer.abort(); Files.delete(dir); }
    }
    public static void main(String[] args) throws Exception {
        range("GET", null, 200, null, "0123456789");
        range("GET", "bytes=0-0", 206, "bytes 0-0/10", "0");
        range("GET", "bytes=7-", 206, "bytes 7-9/10", "789");
        range("GET", "bytes=8-999", 206, "bytes 8-9/10", "89");
        range("GET", "bytes=-3", 206, "bytes 7-9/10", "789");
        range("GET", "bytes=-11", 206, "bytes 0-9/10", "0123456789");
        range("HEAD", "bytes=2-4", 206, "bytes 2-4/10", "");
        range("POST", null, 405, null, "");
        for (String invalid : new String[]{"bytes=10-", "bytes=4-3", "bytes=0-1,3-5", "bytes=-", "bytes=-0",
                "bytes=one-two", "items=0-1", "bytes=999999999999999999999-", "bytes=1-2x"}) {
            range("GET", invalid, 416, "bytes */10", "");
        }
        equal(PdfRange.serve("GET", "bytes=0-", 0, at -> { throw new AssertionError(); }).status, 416); cases++;
        equal(PdfRange.serve("GET", null, 0, at -> { throw new AssertionError(); }).body.read(), -1); cases++;
        try (InputStream shortRead = PdfRange.serve("GET", "bytes=0-1", 2, at -> new ByteArrayInputStream(new byte[1])).body) {
            try { shortRead.readAllBytes(); throw new AssertionError("Silent truncation"); }
            catch (EOFException expected) { cases++; }
        }
        disk(); staging();
        System.out.println(cases + " native range / disk tests passed");
    }
}
