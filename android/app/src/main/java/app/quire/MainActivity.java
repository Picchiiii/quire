package app.quire;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Insets;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PdfWriter;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final int PICK = 1, STORAGE = 2, CAMERA = 3;

    private FrameLayout root;
    private WebView web;
    private WebViewAssetLoader loader;
    private ValueCallback<Uri[]> picker;
    private Uri cameraShot;
    private String asking;
    private JSONArray incoming = new JSONArray();
    private String link = "";
    private TextToSpeech tts;
    private final Map<String, File> staged = new ConcurrentHashMap<>();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        for (String d : new String[]{"out", "in", "camera", "update"}) wipe(new File(getCacheDir(), d));

        loader = new WebViewAssetLoader.Builder()
            .addPathHandler("/native/", path -> {
                // Only files this app staged itself, addressed by opaque name
                try {
                    File f = new File(getCacheDir(), "in/" + new File(path).getName());
                    return new WebResourceResponse("application/octet-stream", null, new FileInputStream(f));
                } catch (IOException e) { return null; }
            })
            .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.mat));
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        root.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets b = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(b.left, b.top, b.right, b.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setBackgroundColor(getColor(R.color.mat));
        web.addJavascriptInterface(new Bridge(), "QuireDroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return loader.shouldInterceptRequest(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !HOST.equals(r.getUrl().getHost()); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) { return choose(cb, p); }
            /** Without this, a grey play button flashes up before the camera starts. */
            @Override public android.graphics.Bitmap getDefaultVideoPoster() { return android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888); }
            @Override public void onPermissionRequest(PermissionRequest r) { runOnUiThread(() -> camera(r)); }
        });
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);

        if (state == null) receive(getIntent());
        web.loadUrl(HOME);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        if (Build.VERSION.SDK_INT <= 28 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, STORAGE);
    }

    @Override protected void onDestroy() { if (tts != null) tts.shutdown(); web.destroy(); super.onDestroy(); }

    private static void wipe(File dir) {
        File[] l = dir.listFiles();
        if (l != null) for (File f : l) { if (f.isDirectory()) wipe(f); f.delete(); }
        dir.mkdirs();
    }

    private void back() {
        web.evaluateJavascript("!!(window.quireBack && window.quireBack())", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }
    @SuppressWarnings("deprecation") @Override public void onBackPressed() { back(); }

    // ---- files coming in ----

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        receive(i);
    }

    @SuppressWarnings("deprecation")
    private void receive(Intent i) {
        if (i == null || i.getAction() == null) return;
        if (Intent.ACTION_VIEW.equals(i.getAction()) && i.getData() != null && "quire".equals(i.getData().getScheme())) {
            // Scanned from the laptop's screen: only an address on the home network makes sense here
            Uri u = i.getData();
            String origin = "http://" + u.getAuthority(), key = i.getStringExtra("key");
            if (!nearby(origin) || key == null) return;
            try { synchronized (this) { link = new JSONObject().put("origin", origin).put("path", u.getPath()).put("key", key).toString(); } } catch (org.json.JSONException e) { return; }
            web.evaluateJavascript("window.quireLink && window.quireLink()", null);
            return;
        }
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(i.getAction()) && i.getData() != null) uris.add(i.getData());
        else if (Intent.ACTION_SEND.equals(i.getAction())) { Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM); if (u != null) uris.add(u); }
        else if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) { List<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (l != null) uris.addAll(l); }
        if (uris.isEmpty()) return;
        new Thread(() -> {
            for (Uri u : uris) {
                if (!"content".equals(u.getScheme())) continue; // file:// could point at our own private data
                String id = UUID.randomUUID().toString();
                try (InputStream in = getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(new File(getCacheDir(), "in/" + id))) {
                    pipe(in, out);
                    synchronized (this) { incoming.put(new JSONObject().put("name", nameOf(u)).put("url", "https://" + HOST + "/native/" + id)); }
                } catch (Exception ignored) { /* the sending app withdrew access */ }
            }
            runOnUiThread(() -> web.evaluateJavascript("window.quireIncoming && window.quireIncoming()", null));
        }).start();
    }

    /** A plain private IPv4 address and port, nothing else. */
    private static boolean nearby(String url) {
        return url.matches("http://(10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}:\\d{2,5}(/[\\w./-]*)?");
    }

    private void answer(String cb, String ok, String err) {
        runOnUiThread(() -> web.evaluateJavascript("window.quireCb && window.quireCb[" + JSONObject.quote(cb) + "]?.(" + JSONObject.quote(ok) + "," + JSONObject.quote(err) + ")", null));
    }

    private void voice(java.util.function.Consumer<TextToSpeech> then, String cb) {
        runOnUiThread(() -> {
            if (tts != null) { then.accept(tts); return; }
            final TextToSpeech[] t = new TextToSpeech[1];
            t[0] = new TextToSpeech(this, st -> {
                if (st != TextToSpeech.SUCCESS) { answer(cb, "", "This phone has no speech engine. Install “Speech Recognition & Synthesis” from the Play Store."); return; }
                tts = t[0];
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { }
                    @Override public void onDone(String id) { answer(id, "1", ""); }
                    @Override public void onStop(String id, boolean cut) { answer(id, "1", ""); }
                    @Override public void onError(String id) { answer(id, "", "This voice stopped working. Choose another one."); }
                });
                then.accept(tts);
            });
        });
    }

    private String nameOf(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) { }
        String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(getContentResolver().getType(u));
        return "document." + (ext == null ? "pdf" : ext);
    }

    private static void pipe(InputStream in, OutputStream out) throws IOException {
        byte[] b = new byte[1 << 16];
        for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
    }

    /** The scanner may use the camera once the person has said yes. Nothing may use the microphone. The page asks through Bridge.camera first, because WebView remembers a refusal until the app restarts. */
    private void camera(PermissionRequest r) {
        String[] want = r.getResources();
        boolean ours = HOST.equals(r.getOrigin().getHost()) && want.length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(want[0]);
        if (ours && mayFilm()) r.grant(want); else r.deny();
    }

    private boolean mayFilm() { return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED; }

    @Override public void onRequestPermissionsResult(int req, String[] names, int[] ok) {
        super.onRequestPermissionsResult(req, names, ok);
        if (req != CAMERA || asking == null) return;
        String cb = asking;
        asking = null;
        answer(cb, mayFilm() ? "yes" : "no", "");
    }

    private boolean choose(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams p) {
        if (picker != null) picker.onReceiveValue(null);
        picker = cb;
        cameraShot = null;
        Intent open;
        if (p.isCaptureEnabled()) {
            cameraShot = FileProvider.getUriForFile(this, "app.quire.files", new File(getCacheDir(), "camera/" + UUID.randomUUID() + ".jpg"));
            open = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, cameraShot);
            open.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } else {
            boolean images = true;
            for (String t : p.getAcceptTypes()) images &= t.startsWith("image/");
            open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(images && p.getAcceptTypes().length > 0 ? "image/*" : "*/*");
            open.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
        }
        try { startActivityForResult(open, PICK); }
        catch (ActivityNotFoundException | SecurityException e) { picker = null; return false; }
        return true;
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != PICK || picker == null) return;
        Uri[] out = null;
        if (res == RESULT_OK) {
            if (cameraShot != null) out = new Uri[]{cameraShot};
            else if (data != null && data.getClipData() != null) {
                ClipData c = data.getClipData();
                out = new Uri[c.getItemCount()];
                for (int i = 0; i < out.length; i++) out[i] = c.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) out = new Uri[]{data.getData()};
        }
        picker.onReceiveValue(out);
        picker = null;
    }

    // ---- files going out ----

    private String mime(String name) {
        int dot = name.lastIndexOf('.');
        String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase());
        return m == null ? "application/octet-stream" : m;
    }

    private Uri saveToDownloads(File f) throws IOException {
        String name = f.getName();
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime(name));
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Quire");
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) throw new IOException("Downloads isn't available.");
            try (InputStream in = new FileInputStream(f); OutputStream out = getContentResolver().openOutputStream(u)) { pipe(in, out); }
            catch (IOException e) { getContentResolver().delete(u, null, null); throw e; }
            v.clear();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(u, v, null, null);
            return u;
        }
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Quire");
        dir.mkdirs();
        int dot = name.lastIndexOf('.');
        File t = new File(dir, name);
        for (int i = 1; t.exists(); i++) t = new File(dir, name.substring(0, dot) + " (" + i + ")" + name.substring(dot));
        try (InputStream in = new FileInputStream(f); OutputStream out = new FileOutputStream(t)) { pipe(in, out); }
        MediaScannerConnection.scanFile(this, new String[]{t.getPath()}, null, null);
        return FileProvider.getUriForFile(this, "app.quire.files", f);
    }

    private void view(Uri u, String type) {
        try { startActivity(Intent.createChooser(new Intent(Intent.ACTION_VIEW).setDataAndType(u, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null)); }
        catch (ActivityNotFoundException ignored) { }
    }

    private void printPdf(File f) {
        PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
        pm.print(f.getName(), new PrintDocumentAdapter() {
            @Override public void onLayout(PrintAttributes o, PrintAttributes n, CancellationSignal c, LayoutResultCallback cb, Bundle x) {
                if (c.isCanceled()) cb.onLayoutCancelled();
                else cb.onLayoutFinished(new PrintDocumentInfo.Builder(f.getName()).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), !n.equals(o));
            }
            @Override public void onWrite(PageRange[] p, ParcelFileDescriptor d, CancellationSignal c, WriteResultCallback cb) {
                try (InputStream in = new FileInputStream(f); OutputStream out = new FileOutputStream(d.getFileDescriptor())) {
                    pipe(in, out);
                    cb.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
                } catch (IOException e) { cb.onWriteFailed(e.getMessage()); }
            }
        }, null);
    }

    private void toPdf(String id, String url, String css, PrintAttributes attrs, String cb) {
        WebView w = new WebView(this);
        boolean local = url.isEmpty();
        w.getSettings().setJavaScriptEnabled(!local);
        w.getSettings().setAllowFileAccess(false);
        w.getSettings().setAllowContentAccess(false);
        w.getSettings().setBlockNetworkLoads(local);
        w.setVisibility(View.INVISIBLE);
        root.addView(w, 0, new FrameLayout.LayoutParams(-1, -1));
        String out = UUID.randomUUID().toString();
        final boolean[] once = {false};
        PdfWriter.Done done = err -> {
            root.removeView(w);
            w.destroy();
            String u = err == null ? "https://" + HOST + "/native/" + out : "";
            web.evaluateJavascript("window.quireCb[" + JSONObject.quote(cb) + "]?.(" + JSONObject.quote(u) + "," + JSONObject.quote(err == null ? "" : err) + ")", null);
        };
        w.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedError(WebView v, WebResourceRequest r, android.webkit.WebResourceError e) {
                if (r.isForMainFrame() && !once[0]) { once[0] = true; done.run("That page didn't load. Check the address and your connection."); }
            }
            @Override public void onPageFinished(WebView v, String u) {
                if (once[0]) return;
                once[0] = true;
                // A constructed sheet works even where the site forbids inline styles
                if (!local) v.evaluateJavascript("{const s=new CSSStyleSheet();s.replaceSync(" + JSONObject.quote(css) + ");document.adoptedStyleSheets=[...document.adoptedStyleSheets,s]}", null);
                v.postDelayed(() -> PdfWriter.write(v.createPrintDocumentAdapter("Quire"), attrs, new File(getCacheDir(), "in/" + out), done), local ? 300 : 1500);
            }
        });
        if (!local) { w.loadUrl(url); return; }
        try (InputStream in = new FileInputStream(staged.get(id))) {
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
            pipe(in, b);
            w.loadDataWithBaseURL("https://quire.invalid/", b.toString("UTF-8"), "text/html", "UTF-8", null);
        } catch (Exception e) { once[0] = true; done.run("The document couldn't be read."); }
    }

    /** Downloads one update. Returns "" when the file matches, "checksum" when it is not the published one, or throws when the connection fails. */
    private String fetchApk(String url, long want, String sha256, File apk) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(10000);
            c.setReadTimeout(30000);
            if (c.getResponseCode() != 200) throw new IOException("status");
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long got = 0, last = 0;
            try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(apk)) {
                byte[] b = new byte[1 << 16];
                for (int n; (n = in.read(b)) > 0; ) {
                    got += n;
                    if (got > want) return "checksum";
                    md.update(b, 0, n);
                    o.write(b, 0, n);
                    if (got - last > want / 100) { last = got; double p = (double) got / want; runOnUiThread(() -> web.evaluateJavascript("window.quireUpdateProgress && window.quireUpdateProgress(" + p + ")", null)); }
                }
            }
            if (got < want) throw new IOException("dropped");
            StringBuilder h = new StringBuilder();
            for (byte x : md.digest()) h.append(String.format("%02x", x));
            return h.toString().equals(sha256.toLowerCase(Locale.ROOT)) ? "" : "checksum";
        } finally { c.disconnect(); }
    }

    /** Only the bundled page ever loads in the main WebView, so only it can call this. */
    private final class Bridge {
        @JavascriptInterface public String begin(String name) {
            String id = UUID.randomUUID().toString();
            File dir = new File(getCacheDir(), "out/" + id);
            dir.mkdirs();
            staged.put(id, new File(dir, name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_")));
            return id;
        }
        @JavascriptInterface public void chunk(String id, String b64) throws IOException {
            try (OutputStream o = new FileOutputStream(staged.get(id), true)) { o.write(Base64.decode(b64, Base64.DEFAULT)); }
        }
        @JavascriptInterface public String finish(String id, String mode) {
            File f = staged.get(id);
            try {
                switch (mode) {
                    case "save": { String u = saveToDownloads(f).toString(); if (Build.VERSION.SDK_INT >= 29) f.delete(); return u; }
                    case "print": runOnUiThread(() -> printPdf(f)); return "";
                    default: return "";
                }
            } catch (Exception e) { return "!Couldn't save. " + e.getMessage(); }
        }
        @JavascriptInterface public void shareMany(String ids) {
            ArrayList<Uri> l = new ArrayList<>();
            String type = null;
            for (String id : ids.split(",")) {
                File f = staged.get(id);
                l.add(FileProvider.getUriForFile(MainActivity.this, "app.quire.files", f));
                type = type == null || type.equals(mime(f.getName())) ? mime(f.getName()) : "*/*";
            }
            Intent i = l.size() == 1 ? new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, l.get(0))
                : new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, l);
            ClipData c = ClipData.newRawUri("", l.get(0));
            for (int k = 1; k < l.size(); k++) c.addItem(new ClipData.Item(l.get(k)));
            i.setType(type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).setClipData(c);
            startActivity(Intent.createChooser(i, null));
        }
        @JavascriptInterface public void visit(String url) {
            if (!url.startsWith("https://")) return;
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (android.content.ActivityNotFoundException e) { /* no browser on this phone */ }
        }
        @JavascriptInterface public void shareText(String text) { startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)); }
        @JavascriptInterface public void openSaved(String uri) {
            Uri u = Uri.parse(uri);
            String t = getContentResolver().getType(u);
            runOnUiThread(() -> view(u, t));
        }
        @JavascriptInterface public void htmlToPdf(String id, String url, double w, double h, String css, String cb) {
            if (!url.isEmpty() && !url.startsWith("https://")) { runOnUiThread(() -> web.evaluateJavascript("window.quireCb[" + JSONObject.quote(cb) + "]('','Enter an address starting with https://')", null)); return; }
            PrintAttributes a = new PrintAttributes.Builder()
                .setMediaSize(new PrintAttributes.MediaSize("quire", "Quire", mils(w), mils(h)))
                .setResolution(new PrintAttributes.Resolution("quire", "Quire", 600, 600))
                .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                .setColorMode(PrintAttributes.COLOR_MODE_COLOR).build();
            runOnUiThread(() -> toPdf(id, url, css, a, cb));
        }
        private int mils(double pt) { return (int) Math.round(pt / 72 * 1000); }
        @JavascriptInterface public String incoming() {
            synchronized (MainActivity.this) { String s = incoming.toString(); incoming = new JSONArray(); return s; }
        }
        @JavascriptInterface public String link() {
            synchronized (MainActivity.this) { String s = link; link = ""; return s; }
        }
        /** Moves one already encrypted file to or from the laptop on the same Wi-Fi. */
        @JavascriptInterface public void http(String id, String url, String cb) {
            if (!nearby(url)) { answer(cb, "", "That address isn't on your own Wi-Fi."); return; }
            new Thread(() -> {
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(60000);
                    if (!id.isEmpty()) {
                        File f = staged.get(id);
                        c.setRequestMethod("POST");
                        c.setDoOutput(true);
                        c.setFixedLengthStreamingMode(f.length());
                        try (InputStream in = new FileInputStream(f); OutputStream out = c.getOutputStream()) { pipe(in, out); }
                        f.delete();
                    }
                    if (c.getResponseCode() != 200) throw new IOException("closed");
                    String out = UUID.randomUUID().toString();
                    try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(new File(getCacheDir(), "in/" + out))) { pipe(in, o); }
                    answer(cb, "https://" + HOST + "/native/" + out, "");
                } catch (Exception e) { answer(cb, "", "The laptop didn't answer. Keep the link screen open there, and check that both are on the same Wi-Fi."); }
                finally { if (c != null) c.disconnect(); }
            }).start();
        }
        @JavascriptInterface public void voices(String cb) {
            voice(t -> {
                JSONArray l = new JSONArray();
                try {
                    if (t.getVoices() != null) for (Voice v : t.getVoices())
                        if (!v.isNetworkConnectionRequired() && !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))
                            l.put(new JSONObject().put("id", v.getName()).put("name", v.getLocale().getDisplayName() + ", " + v.getName().replaceAll("^.*x-|-local$", "")).put("lang", v.getLocale().toLanguageTag()));
                } catch (Exception ignored) { /* some engines list voices badly; the rest still work */ }
                answer(cb, l.toString(), "");
            }, cb);
        }
        @JavascriptInterface public void say(String text, String name, String lang, double rate, String cb) {
            voice(t -> {
                t.setLanguage(Locale.forLanguageTag(lang));
                if (t.getVoices() != null) for (Voice v : t.getVoices()) if (v.getName().equals(name)) t.setVoice(v);
                t.setSpeechRate((float) rate);
                if (t.speak(text, TextToSpeech.QUEUE_FLUSH, null, cb) != TextToSpeech.SUCCESS) answer(cb, "", "This voice stopped working. Choose another one.");
            }, cb);
        }
        @JavascriptInterface public void hush() { runOnUiThread(() -> { if (tts != null) tts.stop(); }); }
        @JavascriptInterface public void camera(String cb) {
            runOnUiThread(() -> {
                if (mayFilm()) { answer(cb, "yes", ""); return; }
                if (asking != null) answer(asking, "no", "");
                asking = cb;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
            });
        }
        /** Downloads a newer Quire and hands it to the system installer only if its SHA-256 matches. The person still taps Install. */
        @JavascriptInterface public void update(String url, String sha256, double size, String cb) {
            long want = (long) size;
            if (!url.startsWith("https://") || !url.toLowerCase(Locale.ROOT).endsWith(".apk") || !sha256.matches("[0-9a-fA-F]{64}") || want <= 0) { answer(cb, "", "bad"); return; }
            new Thread(() -> {
                File dir = new File(getCacheDir(), "update"), apk = new File(dir, "Quire.apk");
                wipe(dir);
                String r;
                // A dropped connection is tried once more by itself; a file that isn't the published one never is
                try { r = fetchApk(url, want, sha256, apk); }
                catch (Exception first) { try { r = fetchApk(url, want, sha256, apk); } catch (Exception e) { r = "network"; } }
                if (!r.isEmpty()) { apk.delete(); answer(cb, "", r); return; }
                Uri u = FileProvider.getUriForFile(MainActivity.this, "app.quire.files", apk);
                runOnUiThread(() -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK)); answer(cb, "1", ""); }
                    catch (Exception e) { answer(cb, "", "installer"); }
                });
            }).start();
        }
        @JavascriptInterface public void appSettings() { startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); }
        @JavascriptInterface public void setDark(boolean dark) { /* the mat sits behind both system bars in either theme */ }
    }
}
