package app.moxu.notebook;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** Installed only in the instrumentation APK. Supplies synthetic slices and a non-seekable pipe. */
public final class PdfFixtureProvider extends ContentProvider {
    static final byte[] BYTES = "%PDF-1.7\nfixture\n%%EOF".getBytes(StandardCharsets.US_ASCII);
    static final Uri FILE = Uri.parse("content://com.moxu.notebook.test.fixturepdf/file");
    static final Uri TREE_A = Uri.parse("content://com.moxu.notebook.test.fixturepdf/tree/qa-a");
    static final Uri TREE_B = Uri.parse("content://com.moxu.notebook.test.fixturepdf/tree/qa-b");
    static final Uri PIPE = Uri.parse("content://com.moxu.notebook.test.fixturepdf/pipe");
    static final Uri SHORT_PIPE = Uri.parse("content://com.moxu.notebook.test.fixturepdf/pipe-short");
    static final Uri ZERO_SIZE_PIPE = Uri.parse("content://com.moxu.notebook.test.fixturepdf/pipe-zero");
    static final Uri STALLED_PIPE = Uri.parse("content://com.moxu.notebook.test.fixturepdf/pipe-stalled");
    static final Uri TOO_LARGE = Uri.parse("content://com.moxu.notebook.test.fixturepdf/oversize");
    static final Uri TRUNCATED = Uri.parse("content://com.moxu.notebook.test.fixturepdf/truncated");
    static final Uri SLOW_OUTPUT = Uri.parse("content://com.moxu.notebook.test.fixturepdf/output-paused");
    private boolean delayed, writing;
    static final Uri OUTPUT = Uri.parse("content://com.moxu.notebook.test.fixturepdf/output");
    static final Uri LIMITED = Uri.parse("content://com.moxu.notebook.test.fixturepdf/output-limited");
    private File fixture;
    private boolean pipeOpened;
    private ParcelFileDescriptor stalledWriter;
    @Override public boolean onCreate() {
        fixture = new File(getContext().getCacheDir(), "offset-fixture.bin");
        try (FileOutputStream out = new FileOutputStream(fixture)) {
            out.write(new byte[7]); out.write(BYTES); out.write(new byte[12]);
            return true;
        } catch (IOException ex) { throw new IllegalStateException("Cannot create PDF test fixture", ex); }
    }
    @Override public String getType(Uri uri) { return "application/pdf"; }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        MatrixCursor cursor = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
        Long size = null;
        if (SHORT_PIPE.equals(uri)) size = BYTES.length + 100L;
        if (ZERO_SIZE_PIPE.equals(uri)) size = 0L;
        if (FILE.equals(uri)) size = fixture.length(); // The asset's declared slice takes precedence.
        cursor.addRow(new Object[]{"fixture.pdf", size});
        return cursor;
    }
    @Override public synchronized Bundle call(String method, String arg, Bundle extras) {
        if ("delayWrite".equals(method)) { delayed = true; writing = false; }
        else if ("writing".equals(method)) { Bundle state = new Bundle(); state.putBoolean("writing", writing); return state; }
        else if ("releaseWrite".equals(method)) { delayed = false; notifyAll(); }
        else if ("grant".equals(method)) {
            pipeOpened = false;
            getContext().grantUriPermission("com.moxu.notebook", FILE,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        }
        else if ("grantTrees".equals(method)) {
            int write = Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION;
            getContext().grantUriPermission("com.moxu.notebook", TREE_A, write | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().grantUriPermission("com.moxu.notebook", TREE_B, write);
        } else if ("releasePipe".equals(method)) {
            if (stalledWriter != null) {
                try { stalledWriter.close(); } catch (IOException ignored) {}
                stalledWriter = null;
            }
        } else if ("revoke".equals(method)) {
            getContext().revokeUriPermission(FILE, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            for (Uri tree : new Uri[]{TREE_A, TREE_B})
                getContext().revokeUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        }
        return Bundle.EMPTY;
    }
    @Override public synchronized AssetFileDescriptor openAssetFile(Uri uri, String mode) throws FileNotFoundException {
        try {
            if (SLOW_OUTPUT.equals(uri)) {
                writing = true;
                long until = android.os.SystemClock.uptimeMillis() + 20000;
                while (delayed && android.os.SystemClock.uptimeMillis() < until) {
                    try { wait(100); } catch (InterruptedException e) { throw new FileNotFoundException("interrupted"); }
                }
                uri = OUTPUT;
            }
            if (OUTPUT.equals(uri) || LIMITED.equals(uri)) {
                File target = new File(getContext().getCacheDir(), LIMITED.equals(uri) ? "limited.bin" : "output.bin");
                return new AssetFileDescriptor(ParcelFileDescriptor.open(target, ParcelFileDescriptor.parseMode(mode)),
                        0, LIMITED.equals(uri) ? 7 : AssetFileDescriptor.UNKNOWN_LENGTH);
            }
            if (PIPE.equals(uri) || SHORT_PIPE.equals(uri) || ZERO_SIZE_PIPE.equals(uri) || STALLED_PIPE.equals(uri)) {
                if (PIPE.equals(uri)) {
                    if (pipeOpened) throw new FileNotFoundException("Cannot reopen this stream");
                    pipeOpened = true;
                }
                ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
                if (STALLED_PIPE.equals(uri)) {
                    stalledWriter = pipe[1];
                    try (FileOutputStream output = new ParcelFileDescriptor.AutoCloseOutputStream(
                            ParcelFileDescriptor.dup(stalledWriter.getFileDescriptor()))) {
                        output.write(BYTES);
                    }
                    return new AssetFileDescriptor(pipe[0], 0, AssetFileDescriptor.UNKNOWN_LENGTH);
                }
                new Thread(() -> {
                    try (FileOutputStream output = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                        output.write(BYTES);
                    } catch (IOException closed) { /* The importer may cancel the copy. */ }
                }).start();
                return new AssetFileDescriptor(pipe[0], 0, AssetFileDescriptor.UNKNOWN_LENGTH);
            }
            if (!FILE.equals(uri) && !TOO_LARGE.equals(uri) && !TRUNCATED.equals(uri)) throw new FileNotFoundException();
            long length = TOO_LARGE.equals(uri) ? 1L << 43 : TRUNCATED.equals(uri) ? BYTES.length + 100 : BYTES.length;
            return new AssetFileDescriptor(ParcelFileDescriptor.open(fixture, ParcelFileDescriptor.MODE_READ_ONLY), 7, length);
        } catch (IOException ex) { throw new FileNotFoundException(ex.getMessage()); }
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
}
