package app.moxu.notebook;

import java.io.ByteArrayInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Single byte range over a seekable PDF. Each GET owns its stream and independent offset. */
final class PdfRange {
    interface Source {
        InputStream open(long offset) throws IOException;
    }

    static final class Reply {
        final int status;
        final String reason;
        final Map<String, String> headers;
        final InputStream body;
        Reply(int status, String reason, Map<String, String> headers, InputStream body) {
            this.status = status;
            this.reason = reason;
            this.headers = headers;
            this.body = body;
        }
    }
    private static final Pattern RANGE = Pattern.compile("bytes=([0-9]*)-([0-9]*)", Pattern.CASE_INSENSITIVE);
    private static InputStream empty() { return new ByteArrayInputStream(new byte[0]); }

    static Reply serve(String method, String range, long size, Source source) throws IOException {
        if (size < 0) throw new IllegalArgumentException("Unknown file length");
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Accept-Ranges", "bytes");
        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            headers.put("Allow", "GET, HEAD, OPTIONS");
            headers.put("Content-Length", "0");
            return new Reply(405, "Method Not Allowed", headers, empty());
        }
        long start = 0, end = size - 1;
        if (range != null) {
            Matcher match = RANGE.matcher(range.trim());
            try {
                if (!match.matches() || size == 0) throw new NumberFormatException();
                String first = match.group(1), last = match.group(2);
                if (first.isEmpty()) {
                    long suffix = Long.parseLong(last);
                    if (suffix <= 0) throw new NumberFormatException();
                    start = size - Math.min(size, suffix);
                } else {
                    start = Long.parseLong(first);
                    if (!last.isEmpty()) end = Math.min(end, Long.parseLong(last));
                    if (start > end) throw new NumberFormatException();
                }
            } catch (NumberFormatException invalid) {
                headers.put("Content-Range", "bytes */" + size);
                headers.put("Content-Length", "0");
                return new Reply(416, "Range Not Satisfiable", headers, empty());
            }
            headers.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
        }
        long length = end - start + 1;
        headers.put("Content-Length", Long.toString(length));
        InputStream body = "HEAD".equals(method) || length == 0
                ? empty() : new Window(source.open(start), length);
        return new Reply(range == null ? 200 : 206, range == null ? "OK" : "Partial Content", headers, body);
    }

    private static final class Window extends InputStream {
        private final InputStream source;
        private long remaining;
        Window(InputStream source, long length) { this.source = source; remaining = length; }
        @Override public int read() throws IOException {
            if (remaining == 0) return -1;
            int value = source.read();
            if (value < 0) throw new EOFException("PDF was truncated");
            remaining--;
            return value;
        }
        @Override public int read(byte[] buffer, int offset, int count) throws IOException {
            if (offset < 0 || count < 0 || offset > buffer.length - count) throw new IndexOutOfBoundsException();
            if (count == 0) return 0;
            if (remaining == 0) return -1;
            int n = source.read(buffer, offset, (int) Math.min(count, remaining));
            if (n < 0) throw new EOFException("PDF was truncated");
            remaining -= n;
            return n;
        }
        @Override public long skip(long count) throws IOException {
            long n = source.skip(Math.min(Math.max(0, count), remaining));
            remaining -= n;
            return n;
        }
        @Override public int available() throws IOException {
            return (int) Math.min(remaining, source.available());
        }
        @Override public void close() throws IOException { source.close(); }
    }
}
