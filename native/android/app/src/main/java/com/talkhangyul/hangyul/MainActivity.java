package com.talkhangyul.hangyul;

import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.GeolocationPermissions;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugin (src/native/shell.ts) is local to this project,
        // so it is registered here rather than discovered from node_modules.
        registerPlugin(HangyulShellPlugin.class);
        super.onCreate(savedInstanceState);
        PluginHandle shell = getBridge().getPlugin("HangyulShell");
        if (shell != null) {
            getBridge().setWebViewClient(new AppFrameWebViewClient(getBridge(), (HangyulShellPlugin) shell.getInstance()));
        }
        // Every current WebView can hand its client back; one too old to keeps
        // Capacitor's client as it is.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.GET_WEB_CHROME_CLIENT)) return;
        WebView webView = getBridge().getWebView();
        WebChromeClient capacitor = WebViewCompat.getWebChromeClient(webView);
        if (capacitor != null) webView.setWebChromeClient(new AppOriginChromeClient(getBridge(), capacitor));
    }

    /**
     * Capacitor's WebViewClient, except that an embedded frame (a messenger
     * widget, an ad) cannot open another app — tel:, a wallet, an intent:
     * link — on its own. Only the page itself can, or any frame during a
     * payment window, where card pages hand off from frames. Capacitor's
     * plugin hook (HangyulShellPlugin.shouldOverrideLoad) is not told which
     * frame a link came from; this is. The iOS twin is the frame check in
     * HangyulShellPlugin.swift's shouldOverrideLoad.
     */
    private static final class AppFrameWebViewClient extends BridgeWebViewClient {

        private final HangyulShellPlugin shell;

        AppFrameWebViewClient(Bridge bridge, HangyulShellPlugin shell) {
            super(bridge);
            this.shell = shell;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame() && HangyulShellPlugin.opensAnotherApp(request.getUrl()) && !shell.inExternalFlow()) {
                return true; // dropped
            }
            return super.shouldOverrideUrlLoading(view, request);
        }
    }

    /**
     * Capacitor's WebChromeClient, except that the microphone and camera go
     * only to the bundled app (https://localhost). A Toss payment window shows
     * outside pages in this WebView (HangyulShellPlugin.beginExternalFlow);
     * without this, any of them could record once the app holds the microphone
     * permission. The plugin bridge needs no guard here: Capacitor limits it
     * to the app origin wherever the WebView supports WEB_MESSAGE_LISTENER,
     * and on one too old for that the shell refuses to open a payment window
     * at all (HangyulShellPlugin.beginExternalFlow). The iOS twin is
     * AppOriginGuard.swift.
     *
     * A wrapper, not a subclass: Capacitor's client registers activity-result
     * launchers when it is constructed, and a second instance registering its
     * own set proved fragile (an "unregistered ActivityResultLauncher" crash on
     * a permission request). Every method Capacitor's client implements is
     * passed to the original instance, whose launchers are the ones in use.
     */
    private static final class AppOriginChromeClient extends WebChromeClient {

        private final Bridge bridge;
        private final WebChromeClient capacitor;

        AppOriginChromeClient(Bridge bridge, WebChromeClient capacitor) {
            this.bridge = bridge;
            this.capacitor = capacitor;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            Uri app = Uri.parse(bridge.getAppUrl());
            Uri origin = request.getOrigin();
            boolean fromApp =
                origin != null &&
                String.valueOf(app.getScheme()).equalsIgnoreCase(origin.getScheme()) &&
                String.valueOf(app.getHost()).equalsIgnoreCase(origin.getHost());
            if (fromApp) {
                capacitor.onPermissionRequest(request);
            } else {
                request.deny();
            }
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            capacitor.onPermissionRequestCanceled(request);
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            capacitor.onShowCustomView(view, callback);
        }

        @Override
        public void onHideCustomView() {
            capacitor.onHideCustomView();
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            return capacitor.onJsAlert(view, url, message, result);
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            return capacitor.onJsConfirm(view, url, message, result);
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
            return capacitor.onJsPrompt(view, url, message, defaultValue, result);
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            capacitor.onGeolocationPermissionsShowPrompt(origin, callback);
        }

        @Override
        public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
            return capacitor.onShowFileChooser(webView, filePathCallback, fileChooserParams);
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
            return capacitor.onConsoleMessage(consoleMessage);
        }

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            capacitor.onProgressChanged(view, newProgress);
        }

        @Override
        public void onReceivedTitle(WebView view, String title) {
            capacitor.onReceivedTitle(view, title);
        }
    }
}
