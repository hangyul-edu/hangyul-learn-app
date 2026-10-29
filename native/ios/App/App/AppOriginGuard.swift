import Capacitor
import WebKit

/// Keeps the app's native powers to the app's own pages.
///
/// A Toss payment window runs in the app's WKWebView (HangyulShellPlugin
/// `beginExternalFlow`): Toss's and the card companies' pages, and whatever
/// they link to. Capacitor injects its bridge into every main-frame page and
/// answers every bridge message, and its WKUIDelegate grants every camera or
/// microphone request — so without this, any of those pages could call the
/// app's plugins (read the contacts, register for push, open sign-ins) or
/// record the microphone without a prompt.
///
/// Installed by MainViewController over Capacitor's own handler: plugin
/// messages are passed on only from the bundled app (`capacitor://localhost`,
/// main frame), and media capture is granted only to it. During a payment
/// window a popup (`window.open`, `target=_blank`) opens in this WebView, as
/// on Android, instead of in Safari, where the window's return would land on
/// the website. Every other WKUIDelegate call goes to Capacitor's handler
/// unchanged. On Android, Capacitor itself restricts the plugin bridge to the
/// app origin on WebViews that support it (MainActivity says which do); the
/// media grant is guarded in MainActivity.
final class AppOriginGuard: NSObject, WKScriptMessageHandler, WKUIDelegate {
    private let handler: WebViewDelegationHandler
    private let appScheme: String
    private let appHost: String
    private let inExternalFlow: () -> Bool

    init(handler: WebViewDelegationHandler, appURL: URL, inExternalFlow: @escaping () -> Bool) {
        self.handler = handler
        self.appScheme = (appURL.scheme ?? "capacitor").lowercased()
        self.appHost = (appURL.host ?? "localhost").lowercased()
        self.inExternalFlow = inExternalFlow
    }

    private func isApp(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol.lowercased() == appScheme && origin.host.lowercased() == appHost
    }

    // MARK: - Plugin calls

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, isApp(message.frameInfo.securityOrigin) else {
            CAPLog.print("⚡️  Ignored a bridge message from \(message.frameInfo.securityOrigin.host)")
            return
        }
        handler.userContentController(userContentController, didReceive: message)
    }

    // MARK: - Camera and microphone

    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(isApp(origin) ? .grant : .deny)
    }

    // MARK: - Popups

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard inExternalFlow() else {
            // Capacitor's default: the link opens in Safari.
            return handler.webView(webView, createWebViewWith: configuration, for: navigationAction, windowFeatures: windowFeatures)
        }
        // Through shouldOverrideLoad like any navigation: card apps still
        // open, and the window's return is still caught.
        webView.load(navigationAction.request)
        return nil
    }

    // MARK: - Everything else goes to Capacitor

    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || handler.responds(to: aSelector)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        handler.responds(to: aSelector) ? handler : super.forwardingTarget(for: aSelector)
    }
}
