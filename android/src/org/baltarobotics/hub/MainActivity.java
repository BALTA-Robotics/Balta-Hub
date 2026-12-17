package org.baltarobotics.hub;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

// Ekranlar APK'nın içindedir; internete yalnızca /api istekleri çıkar.
public class MainActivity extends Activity {
    static final String ORIGIN = "https://balta-hub.balta-hub.workers.dev";
    private WebView view;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        view = new WebView(this);
        view.setBackgroundColor(0xff0e0e10);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        view.setWebChromeClient(new WebChromeClient());
        view.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!u.toString().startsWith(ORIGIN + "/") || u.getPath().startsWith("/api/")) return null;
                return serve(u.getPath().equals("/") ? "index.html" : u.getPath().substring(1));
            }

            // Uygulama dışına çıkan bağlantılar normal tarayıcıda açılır.
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (u.toString().startsWith(ORIGIN + "/#")) return false;
                if ("https".equals(u.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { /* tarayıcı yok */ }
                }
                return true;
            }
        });
        setContentView(view);
        if (state == null || view.restoreState(state) == null) view.loadUrl(ORIGIN + "/");
    }

    private WebResourceResponse serve(String name) {
        Map<String, String> headers = new HashMap<>();
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Cache-Control", "no-store");
        try {
            headers.put("Content-Security-Policy", new String(read("csp.txt"), StandardCharsets.UTF_8).trim());
            byte[] data = name.equals("platform.js")
                ? "window.BALTA={platform:'android',version:5}".getBytes(StandardCharsets.UTF_8) : read(name);
            return new WebResourceResponse(type(name), "utf-8", 200, "OK", headers, new ByteArrayInputStream(data));
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, new ByteArrayInputStream(new byte[0]));
        }
    }

    private byte[] read(String name) throws IOException {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    private static String type(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".woff2")) return "font/woff2";
        return "text/plain";
    }

    @Override
    protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); view.saveState(state); }

    @Override
    protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() { if (view.canGoBack()) view.goBack(); else super.onBackPressed(); }
}
