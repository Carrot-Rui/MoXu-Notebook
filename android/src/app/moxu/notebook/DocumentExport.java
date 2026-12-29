package app.moxu.notebook;

import android.content.ContentResolver;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;

/** Stream a completed export without loading it into the WebView or reopening a cloud document. */
final class DocumentExport {
    private DocumentExport() {}

    static void write(ContentResolver resolver, Uri target, String mode, FileInputStream source,
                      long expected) throws IOException {
        if (expected < 0 || source.getChannel().size() != expected)
            throw new IOException("Staged export changed");
        try (AssetFileDescriptor asset = resolver.openAssetFileDescriptor(target, mode)) {
            if (asset == null) throw new IOException("Missing output descriptor");
            long capacity = asset.getDeclaredLength();
            if (capacity >= 0 && capacity < expected) throw new IOException("Output range too short");
            try (FileOutputStream output = asset.createOutputStream()) {
                byte[] buffer = new byte[65536];
                long total = 0;
                for (int n; (n = source.read(buffer)) != -1; ) {
                    if (n == 0 || n > expected - total) throw new IOException("Staged export changed");
                    output.write(buffer, 0, n);
                    total += n;
                }
                if (total != expected) throw new IOException("Export incomplete");
                output.flush();
                // Pipe-only and write-only providers need no extra read grant. For regular
                // documents also check the file length the provider has actually accepted.
                ParcelFileDescriptor descriptor = asset.getParcelFileDescriptor();
                if (descriptor.getStatSize() >= 0) {
                    output.getFD().sync();
                    long actual = descriptor.getStatSize();
                    if (asset.getStartOffset() == 0 && capacity < 0 && actual != expected)
                        throw new IOException("Output length differs from staged export");
                }
            }
        }
    }
}
