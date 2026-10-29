package com.talkhangyul.hangyul;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.view.WindowManager;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.app.NotificationManagerCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.net.URISyntaxException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * What the bundled web app needs from Android that a WebView cannot give it.
 * The web side is src/native/shell.ts; every method there is documented
 * against this file and HangyulShellPlugin.swift.
 *
 * <ul>
 *   <li><b>Protected content.</b> While a lecture video is on screen the window
 *   carries {@code FLAG_SECURE}: screenshots are refused, screen recordings and
 *   casts to an insecure display show black, and the recent-apps thumbnail is
 *   blank. From Android 13 the recents screenshot is also switched off
 *   explicitly. Outside the video screens the flag is cleared, so a member can
 *   still screenshot their league rank.</li>
 *   <li><b>Permissions</b> under the aliases {@code microphone} (speaking
 *   practice) and {@code contacts} (friend suggestions), through Capacitor's
 *   own {@code checkPermissions} / {@code requestPermissions}, which tell a
 *   first ask from "denied, ask again with a reason" from "denied for good".
 *   {@code openAppSettings} is the way back from the last.</li>
 *   <li><b>System sign-in.</b> Google refuses OAuth inside an embedded
 *   WebView, so social sign-in runs in a Custom Tab and returns through the
 *   app's URL scheme to {@link #handleOnNewIntent}.</li>
 *   <li><b>Payment windows.</b> A Toss registration window is a chain of web
 *   pages and card-company app hand-offs that must stay inside this WebView
 *   (Capacitor would otherwise send every foreign page to the browser) and
 *   whose return URL — the web app's {@code /account/payment} — must land in
 *   the bundled app, not on the website.</li>
 * </ul>
 */
@CapacitorPlugin(
    name = "HangyulShell",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS })
    }
)
public class HangyulShellPlugin extends Plugin {

    /** Upper bound on numbers read from the address book (the API takes 1000 per call; the web side batches). */
    private static final int MAX_CONTACT_NUMBERS = 2000;

    /** How long after returning to the app a sign-in without a callback counts as cancelled. */
    private static final long AUTH_CANCEL_GRACE_MS = 1000;

    private final Handler main = new Handler(Looper.getMainLooper());

    // ---- sign-in session -------------------------------------------------
    private String pendingAuthCallId;
    private String pendingAuthScheme;
    private boolean authLeftApp;
    private Runnable authCancelCheck;

    // ---- payment window --------------------------------------------------
    /** Return URL prefixes of the payment window now open; empty when none is. */
    private final List<String> externalFlowReturns = new ArrayList<>();

    // =====================================================================
    // Protected content
    // =====================================================================

    @PluginMethod
    public void setSecureContent(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity()
            .runOnUiThread(() -> {
                if (enabled) {
                    getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    getActivity().setRecentsScreenshotEnabled(!enabled);
                }
                call.resolve();
            });
    }

    /**
     * Android has no app-visible "the screen is being recorded" state before
     * Android 15, and FLAG_SECURE already blacks the video out of any capture,
     * so the web side never needs to hide it itself here.
     */
    @PluginMethod
    public void getCaptureState(PluginCall call) {
        JSObject result = new JSObject();
        result.put("captured", false);
        call.resolve(result);
    }

    // =====================================================================
    // Permissions
    // =====================================================================

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Settings are not available on this device.", "UNAVAILABLE");
        }
    }

    // =====================================================================
    // Push
    // =====================================================================

    /**
     * Whether Firebase is configured in this build. The google-services
     * Gradle plugin turns native/android/app/google-services.json into the
     * {@code google_app_id} string; without it FirebaseMessaging is not
     * initialised and the push plugin's register() would throw, so the web
     * side skips push altogether (src/native/push.ts).
     *
     * {@code enabled}: whether the system lets this app post notifications at
     * all. Before Android 13 there is no runtime permission to ask (the push
     * plugin reports "granted"), but the member can still switch the app's
     * notifications off in system settings; this is the only way to know.
     */
    @SuppressLint("DiscouragedApi") // by name: the resource exists only with Firebase configured
    @PluginMethod
    public void getPushSupport(PluginCall call) {
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject result = new JSObject();
        result.put("available", id != 0);
        result.put("enabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        call.resolve(result);
    }

    // =====================================================================
    // Contacts
    // =====================================================================

    /**
     * Every phone number in the address book, as written there. They are
     * normalised and hashed by the web side (lib/phone.ts, the same code a
     * phone search uses) and only the hashes leave the device.
     */
    @PluginMethod
    public void readContactPhoneNumbers(PluginCall call) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            call.reject("Contacts permission has not been granted.", "PERMISSION_DENIED");
            return;
        }
        new Thread(() -> {
            Set<String> numbers = new LinkedHashSet<>();
            String[] projection = { ContactsContract.CommonDataKinds.Phone.NUMBER };
            try (
                Cursor cursor = getContext()
                    .getContentResolver()
                    .query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI, projection, null, null, null)
            ) {
                if (cursor != null) {
                    int column = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                    while (column >= 0 && cursor.moveToNext() && numbers.size() < MAX_CONTACT_NUMBERS) {
                        String number = cursor.getString(column);
                        if (number != null && !number.trim().isEmpty()) numbers.add(number.trim());
                    }
                }
            } catch (SecurityException e) {
                call.reject("Contacts permission was revoked.", "PERMISSION_DENIED");
                return;
            } catch (Exception e) {
                call.reject("The address book could not be read.", "UNAVAILABLE");
                return;
            }
            JSObject result = new JSObject();
            result.put("numbers", new JSArray(numbers));
            call.resolve(result);
        })
            .start();
    }

    // =====================================================================
    // System sign-in session
    // =====================================================================

    /**
     * Open {@code url} in a Custom Tab and resolve with the URL the sign-in
     * returns to through {@code callbackScheme}, or reject {@code CANCELLED}
     * when the member comes back without finishing.
     */
    @PluginMethod
    public void authenticate(PluginCall call) {
        String url = call.getString("url");
        String scheme = call.getString("callbackScheme");
        if (url == null || scheme == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("authenticate needs an http(s) url and a callbackScheme.", "INVALID");
            return;
        }
        cancelPendingAuth();
        call.setKeepAlive(true);
        getBridge().saveCall(call);
        pendingAuthCallId = call.getCallbackId();
        pendingAuthScheme = scheme.toLowerCase(Locale.ROOT);
        authLeftApp = false;
        Uri uri = Uri.parse(url);
        try {
            new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(getActivity(), uri);
        } catch (ActivityNotFoundException e) {
            // No browser offers Custom Tabs: any browser will do.
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException none) {
                finishAuth(null, "UNAVAILABLE");
            }
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data == null || pendingAuthScheme == null) return;
        if (pendingAuthScheme.equals(String.valueOf(data.getScheme()).toLowerCase(Locale.ROOT))) {
            finishAuth(data.toString(), null);
        }
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (pendingAuthCallId != null) authLeftApp = true;
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (pendingAuthCallId == null || !authLeftApp) return;
        // The callback intent is delivered just before onResume; give it a
        // moment, then treat a return without one as the member closing the tab.
        if (authCancelCheck != null) main.removeCallbacks(authCancelCheck);
        authCancelCheck = () -> {
            if (pendingAuthCallId != null) finishAuth(null, "CANCELLED");
        };
        main.postDelayed(authCancelCheck, AUTH_CANCEL_GRACE_MS);
    }

    private void cancelPendingAuth() {
        if (pendingAuthCallId != null) finishAuth(null, "CANCELLED");
    }

    private void finishAuth(String url, String errorCode) {
        if (authCancelCheck != null) {
            main.removeCallbacks(authCancelCheck);
            authCancelCheck = null;
        }
        String id = pendingAuthCallId;
        pendingAuthCallId = null;
        pendingAuthScheme = null;
        authLeftApp = false;
        PluginCall call = id == null ? null : getBridge().getSavedCall(id);
        if (call == null) return;
        if (url != null) {
            JSObject result = new JSObject();
            result.put("url", url);
            call.resolve(result);
        } else {
            call.reject(
                "CANCELLED".equals(errorCode) ? "The sign-in was cancelled." : "No browser can open the sign-in.",
                errorCode
            );
        }
        getBridge().releaseCall(call);
    }

    // =====================================================================
    // Payment windows
    // =====================================================================

    /**
     * A payment window is about to open. Until the WebView reaches one of
     * {@code returnUrls} (prefixes; the window's success and fail URLs, which
     * come from the app's own code, never from a page) every
     * http(s) page stays in the WebView, and the return itself is loaded from
     * the bundled app.
     */
    @PluginMethod
    public void beginExternalFlow(PluginCall call) {
        JSArray returns = call.getArray("returnUrls");
        List<String> prefixes = new ArrayList<>();
        try {
            for (Object value : returns.toList()) {
                if (value instanceof String && isHttpUrl((String) value)) prefixes.add((String) value);
            }
        } catch (Exception ignored) {
            // Validated below.
        }
        if (prefixes.isEmpty()) {
            call.reject("beginExternalFlow needs at least one http(s) return URL.", "INVALID");
            return;
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Capacitor then reaches the app through a JavaScript interface
            // that every page and frame can call: the window's outside pages
            // could use the app's plugins. Better no payment window than that.
            call.reject("This WebView cannot keep a payment window's pages from the app's plugins.", "WEBVIEW_OUTDATED");
            return;
        }
        synchronized (externalFlowReturns) {
            externalFlowReturns.clear();
            externalFlowReturns.addAll(prefixes);
        }
        call.resolve();
    }

    @PluginMethod
    public void endExternalFlow(PluginCall call) {
        synchronized (externalFlowReturns) {
            externalFlowReturns.clear();
        }
        call.resolve();
    }

    /** Whether a payment window is open (MainActivity's frame check). */
    boolean inExternalFlow() {
        synchronized (externalFlowReturns) {
            return !externalFlowReturns.isEmpty();
        }
    }

    /** A link another app opens: neither a web page nor the WebView's own. */
    static boolean opensAnotherApp(Uri url) {
        String scheme = url.getScheme() == null ? "" : url.getScheme().toLowerCase(Locale.ROOT);
        return !scheme.equals("http") && !scheme.equals("https") && !isWebInternal(scheme);
    }

    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        String scheme = url.getScheme() == null ? "" : url.getScheme().toLowerCase(Locale.ROOT);
        String full = url.toString();

        boolean inFlow;
        String returnHit = null;
        synchronized (externalFlowReturns) {
            inFlow = !externalFlowReturns.isEmpty();
            for (String prefix : externalFlowReturns) {
                if (full.startsWith(prefix)) returnHit = prefix;
            }
        }

        if (returnHit != null) {
            // The window is done: show its result in the bundled app.
            synchronized (externalFlowReturns) {
                externalFlowReturns.clear();
            }
            String local = localUrlFor(url);
            main.post(() -> getBridge().getWebView().loadUrl(local));
            return true;
        }

        if ("intent".equals(scheme)) {
            launchIntentUri(full, inFlow);
            return true;
        }
        if (opensAnotherApp(url)) {
            // Card-company and wallet apps (ispmobile://, kb-acp://, …) and
            // tel:/mailto: links: hand them to whichever app claims them.
            // From an embedded frame only during a payment window
            // (MainActivity.AppFrameWebViewClient).
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, url);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            } catch (ActivityNotFoundException ignored) {
                // Nothing claims it; the payment page offers its own fallback.
            }
            return true;
        }
        if (inFlow && (scheme.equals("http") || scheme.equals("https"))) {
            // Payment pages and card-company pages stay in the WebView.
            return false;
        }
        return null;
    }

    /** The web app's address: https, or http to a development backend. */
    private static boolean isHttpUrl(String value) {
        return value.startsWith("https://") || value.startsWith("http://");
    }

    private static boolean isWebInternal(String scheme) {
        return scheme.equals("about") || scheme.equals("data") || scheme.equals("blob") || scheme.equals("javascript");
    }

    /** The bundled app's URL for the same path and query. */
    private String localUrlFor(Uri url) {
        String base = getBridge().getLocalUrl();
        if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        String path = url.getEncodedPath() == null ? "/" : url.getEncodedPath();
        String query = url.getEncodedQuery();
        return base + path + (query == null ? "" : "?" + query);
    }

    /**
     * {@code intent://…#Intent;scheme=…;package=…;end} — how Korean payment
     * pages open card apps from Chrome. Start the app if it is installed,
     * otherwise its fallback page or its Play Store listing.
     */
    private void launchIntentUri(String uri, boolean inFlow) {
        Intent intent;
        try {
            intent = Intent.parseUri(uri, Intent.URI_INTENT_SCHEME);
        } catch (URISyntaxException e) {
            return;
        }
        // A page decides only which app to open and with what link — never a
        // component it names, flags it sets (launchFlags= could grant another
        // app this app's files through the FileProvider), or local data.
        String dataScheme = intent.getScheme() == null ? "" : intent.getScheme().toLowerCase(Locale.ROOT);
        if (dataScheme.equals("content") || dataScheme.equals("file")) return;
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setComponent(null);
        intent.setSelector(null);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            return;
        } catch (ActivityNotFoundException ignored) {
            // Not installed: fall through.
        }
        String fallback = intent.getStringExtra("browser_fallback_url");
        if (fallback != null && (fallback.startsWith("https://") || fallback.startsWith("http://"))) {
            if (inFlow) {
                // The payment page's own fallback, inside the payment window.
                main.post(() -> getBridge().getWebView().loadUrl(fallback));
            } else {
                // Outside one, a page may not replace the app: the browser shows it.
                try {
                    Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(fallback));
                    browser.addCategory(Intent.CATEGORY_BROWSABLE);
                    browser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(browser);
                } catch (ActivityNotFoundException ignored) {
                    // No browser; nothing to show.
                }
            }
            return;
        }
        String pkg = intent.getPackage();
        if (pkg != null && !pkg.isEmpty()) {
            try {
                Intent store = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg));
                store.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(store);
            } catch (ActivityNotFoundException ignored) {
                // No Play Store either; nothing more to try.
            }
        }
    }
}
