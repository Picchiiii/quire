package android.print;

import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import java.io.File;

/** Lives in android.print because the callback constructors are package-private. */
public final class PdfWriter {
    public interface Done { void run(String error); }

    public static void write(PrintDocumentAdapter adapter, PrintAttributes attrs, File out, Done done) {
        adapter.onStart();
        adapter.onLayout(null, attrs, new CancellationSignal(), new PrintDocumentAdapter.LayoutResultCallback() {
            @Override public void onLayoutFinished(PrintDocumentInfo info, boolean changed) {
                try {
                    ParcelFileDescriptor fd = ParcelFileDescriptor.open(out,
                        ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE);
                    adapter.onWrite(new PageRange[]{PageRange.ALL_PAGES}, fd, new CancellationSignal(), new PrintDocumentAdapter.WriteResultCallback() {
                        @Override public void onWriteFinished(PageRange[] pages) { end(fd, null); }
                        @Override public void onWriteFailed(CharSequence error) { end(fd, error == null ? "The page couldn't be written." : error.toString()); }
                        private void end(ParcelFileDescriptor f, String error) {
                            try { f.close(); } catch (Exception ignored) { }
                            adapter.onFinish();
                            done.run(error);
                        }
                    });
                } catch (Exception e) { done.run(e.getMessage()); }
            }
            @Override public void onLayoutFailed(CharSequence error) { done.run(error == null ? "The page couldn't be laid out." : error.toString()); }
        }, null);
    }
}
