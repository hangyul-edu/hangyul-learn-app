import AVFoundation
import AuthenticationServices
import Capacitor
import Contacts
import UIKit
import WebKit

/// What the bundled web app needs from iOS that a WebView cannot give it.
/// The web side is src/native/shell.ts; the Android twin is
/// HangyulShellPlugin.java and the two answer the same calls the same way.
///
/// * **Protected content.** iOS offers apps no way to block a screenshot or a
///   screen recording. What it does offer, and what this does while a lecture
///   video is on screen: (1) it reports when the screen is being recorded,
///   mirrored or AirPlayed, and the web side hides and pauses the video for
///   as long as that lasts (`captureChange`); (2) the app-switcher snapshot
///   is taken after the app resigns active, so a cover is put over the window
///   first and the video never appears there. A screenshot still captures the
///   video: the only system-enforced protection is FairPlay DRM, which the
///   video host would have to provide.
/// * **Permissions** `microphone` and `contacts`, in Capacitor's
///   check/request shape, and `openAppSettings` for one that was refused.
/// * **System sign-in** through ASWebAuthenticationSession: Google refuses
///   OAuth inside an embedded WebView, and this is Apple's own sheet for it.
/// * **Payment windows** kept inside the WebView, with their return URL
///   loaded from the bundled app (see `beginExternalFlow`).
@objc(HangyulShellPlugin)
public class HangyulShellPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "HangyulShellPlugin"
    public let jsName = "HangyulShell"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSecureContent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCaptureState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPushSupport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readContactPhoneNumbers", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "beginExternalFlow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endExternalFlow", returnType: CAPPluginReturnPromise)
    ]

    /// Upper bound on numbers read from the address book (the API takes 1000 per call; the web side batches).
    private static let maxContactNumbers = 2000

    private var secureContent = false
    private var privacyCover: UIView?
    private var authSession: ASWebAuthenticationSession?
    private var externalFlowReturns: [String] = []

    override public func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(sceneWillDeactivate), name: UIScene.willDeactivateNotification, object: nil)
        center.addObserver(self, selector: #selector(sceneDidActivate), name: UIScene.didActivateNotification, object: nil)
        if #available(iOS 17.0, *) {
            DispatchQueue.main.async { [weak self] in
                guard let controller = self?.bridge?.viewController else { return }
                controller.registerForTraitChanges([UITraitSceneCaptureState.self]) { (_: UIViewController, _: UITraitCollection) in
                    self?.captureStateChanged()
                }
            }
        } else {
            center.addObserver(self, selector: #selector(captureStateChanged), name: UIScreen.capturedDidChangeNotification, object: nil)
        }
    }

    // MARK: - Protected content

    @objc func setSecureContent(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async {
            self.secureContent = enabled
            if !enabled { self.removePrivacyCover() }
            call.resolve()
        }
    }

    @objc func getCaptureState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["captured": self.isCaptured()])
        }
    }

    private func isCaptured() -> Bool {
        if #available(iOS 17.0, *), let controller = bridge?.viewController {
            return controller.traitCollection.sceneCaptureState == .active
        }
        return UIScreen.main.isCaptured
    }

    @objc private func captureStateChanged() {
        DispatchQueue.main.async {
            self.notifyListeners("captureChange", data: ["captured": self.isCaptured()])
        }
    }

    /// The app is leaving the foreground (app switcher, Control Centre, a
    /// call): the snapshot iOS keeps for the switcher is taken after this, so
    /// a protected screen is covered now.
    @objc private func sceneWillDeactivate() {
        guard secureContent, privacyCover == nil, let window = bridge?.viewController?.view.window else { return }
        let cover = UIView(frame: window.bounds)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.backgroundColor = .white
        if let icon = UIImage(named: "AppIcon") ?? UIImage(named: "Splash") {
            let image = UIImageView(image: icon)
            image.contentMode = .scaleAspectFit
            image.frame = CGRect(x: 0, y: 0, width: 96, height: 96)
            image.center = CGPoint(x: cover.bounds.midX, y: cover.bounds.midY)
            image.autoresizingMask = [.flexibleTopMargin, .flexibleBottomMargin, .flexibleLeftMargin, .flexibleRightMargin]
            image.layer.cornerRadius = 22
            image.clipsToBounds = true
            cover.addSubview(image)
        }
        window.addSubview(cover)
        privacyCover = cover
    }

    @objc private func sceneDidActivate() {
        removePrivacyCover()
    }

    private func removePrivacyCover() {
        privacyCover?.removeFromSuperview()
        privacyCover = nil
    }

    // MARK: - Permissions

    @objc override public func checkPermissions(_ call: CAPPluginCall) {
        call.resolve(["microphone": microphoneState(), "contacts": contactsState()])
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        let wanted = call.getArray("permissions", String.self) ?? ["microphone", "contacts"]
        let group = DispatchGroup()
        if wanted.contains("microphone"), microphoneState() == "prompt" {
            group.enter()
            requestMicrophone { group.leave() }
        }
        if wanted.contains("contacts"), contactsState() == "prompt" {
            group.enter()
            CNContactStore().requestAccess(for: .contacts) { _, _ in group.leave() }
        }
        group.notify(queue: .main) {
            self.checkPermissions(call)
        }
    }

    private func microphoneState() -> String {
        if #available(iOS 17.0, *) {
            switch AVAudioApplication.shared.recordPermission {
            case .granted: return "granted"
            case .denied: return "denied"
            default: return "prompt"
            }
        }
        switch AVAudioSession.sharedInstance().recordPermission {
        case .granted: return "granted"
        case .denied: return "denied"
        default: return "prompt"
        }
    }

    private func requestMicrophone(_ done: @escaping () -> Void) {
        if #available(iOS 17.0, *) {
            AVAudioApplication.requestRecordPermission { _ in done() }
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission { _ in done() }
        }
    }

    private func contactsState() -> String {
        switch CNContactStore.authorizationStatus(for: .contacts) {
        case .authorized: return "granted"
        case .denied, .restricted: return "denied"
        case .notDetermined: return "prompt"
        default:
            // iOS 18 `.limited`: the member picked which contacts to share.
            return "limited"
        }
    }

    @objc func openAppSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("Settings are not available.", "UNAVAILABLE")
                return
            }
            UIApplication.shared.open(url) { opened in
                if opened { call.resolve() } else { call.reject("Settings are not available.", "UNAVAILABLE") }
            }
        }
    }

    // MARK: - Push

    /// APNs needs no configuration file in the app (Android's Firebase does);
    /// a build without the push entitlement learns so from the plugin's
    /// registrationError instead.
    @objc func getPushSupport(_ call: CAPPluginCall) {
        call.resolve(["available": true])
    }

    // MARK: - Contacts

    /// Every phone number the member let the app see, as written in the
    /// address book. The web side normalises and hashes them (lib/phone.ts);
    /// only the hashes leave the device.
    @objc func readContactPhoneNumbers(_ call: CAPPluginCall) {
        let state = contactsState()
        guard state == "granted" || state == "limited" else {
            call.reject("Contacts permission has not been granted.", "PERMISSION_DENIED")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            var numbers: [String] = []
            var seen = Set<String>()
            let request = CNContactFetchRequest(keysToFetch: [CNContactPhoneNumbersKey as CNKeyDescriptor])
            do {
                try CNContactStore().enumerateContacts(with: request) { contact, stop in
                    for phone in contact.phoneNumbers {
                        let value = phone.value.stringValue.trimmingCharacters(in: .whitespaces)
                        if !value.isEmpty, seen.insert(value).inserted { numbers.append(value) }
                    }
                    if numbers.count >= Self.maxContactNumbers { stop.pointee = true }
                }
            } catch {
                call.reject("The address book could not be read.", "UNAVAILABLE")
                return
            }
            call.resolve(["numbers": Array(numbers.prefix(Self.maxContactNumbers))])
        }
    }

    // MARK: - System sign-in session

    @objc func authenticate(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw),
              url.scheme == "https" || url.scheme == "http",
              let scheme = call.getString("callbackScheme"), !scheme.isEmpty else {
            call.reject("authenticate needs an http(s) url and a callbackScheme.", "INVALID")
            return
        }
        DispatchQueue.main.async {
            self.authSession?.cancel()
            let completion: ASWebAuthenticationSession.CompletionHandler = { [weak self] callbackURL, error in
                self?.authSession = nil
                if let callbackURL {
                    call.resolve(["url": callbackURL.absoluteString])
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    call.reject("The sign-in was cancelled.", "CANCELLED")
                } else {
                    call.reject("The sign-in could not be shown.", "UNAVAILABLE")
                }
            }
            let session: ASWebAuthenticationSession
            if #available(iOS 17.4, *) {
                session = ASWebAuthenticationSession(url: url, callback: .customScheme(scheme), completionHandler: completion)
            } else {
                session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme, completionHandler: completion)
            }
            session.presentationContextProvider = self
            // Shares Safari's cookies, so a member already signed in to the
            // provider there is not asked again.
            session.prefersEphemeralWebBrowserSession = false
            self.authSession = session
            if !session.start() {
                self.authSession = nil
                call.reject("The sign-in could not be shown.", "UNAVAILABLE")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    // MARK: - Payment windows

    /// A payment window is about to open. Until the WebView reaches one of
    /// `returnUrls` (prefixes: the window's success and fail URLs, on the web
    /// app's domain) every http(s) page stays in the WebView rather than
    /// going to Safari, and the return is loaded from the bundled app.
    @objc func beginExternalFlow(_ call: CAPPluginCall) {
        // https, or http to a development machine; set by the app's own code.
        let prefixes = (call.getArray("returnUrls", String.self) ?? []).filter { $0.hasPrefix("https://") || $0.hasPrefix("http://") }
        guard !prefixes.isEmpty else {
            call.reject("beginExternalFlow needs at least one http(s) return URL.", "INVALID")
            return
        }
        DispatchQueue.main.async {
            self.externalFlowReturns = prefixes
            // A payment page may offer no way back to the app: the edge swipe
            // goes back to the page that opened it.
            self.bridge?.webView?.allowsBackForwardNavigationGestures = true
            call.resolve()
        }
    }

    @objc func endExternalFlow(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.externalFlowReturns = []
            self.bridge?.webView?.allowsBackForwardNavigationGestures = false
            call.resolve()
        }
    }

    /// Whether a payment window is open (AppOriginGuard's popups). Main thread.
    var inExternalFlow: Bool { !externalFlowReturns.isEmpty }

    // swiftlint:disable:next discouraged_optional_boolean
    override public func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url else { return nil }
        let scheme = (url.scheme ?? "").lowercased()
        let full = url.absoluteString
        let appScheme = bridge?.config.localURL.scheme?.lowercased() ?? "capacitor"

        if externalFlowReturns.contains(where: { full.hasPrefix($0) }) {
            externalFlowReturns = []
            bridge?.webView?.allowsBackForwardNavigationGestures = false
            if let local = localURL(for: url) {
                DispatchQueue.main.async { self.bridge?.webView?.load(URLRequest(url: local)) }
            }
            return true
        }

        let webInternal = ["http", "https", "about", "data", "blob", "javascript", appScheme]
        if !webInternal.contains(scheme) {
            // Card-company and wallet apps (ispmobile://, kb-acp://, …), tel:,
            // mailto:. Only from the page itself, or anywhere in a payment
            // window (card pages hand off from frames) — never from some
            // other embedded frame (a messenger widget, an ad) on its own.
            let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
            guard mainFrame || !externalFlowReturns.isEmpty else { return true }
            // A payment page offers its own install link when the app is missing.
            DispatchQueue.main.async { UIApplication.shared.open(url, options: [:], completionHandler: nil) }
            return true
        }

        if !externalFlowReturns.isEmpty, scheme == "http" || scheme == "https" {
            return false
        }
        return nil
    }

    /// The bundled app's URL for the same path and query.
    private func localURL(for url: URL) -> URL? {
        guard let base = bridge?.config.localURL,
              var components = URLComponents(url: base, resolvingAgainstBaseURL: false),
              let source = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        components.percentEncodedPath = source.percentEncodedPath.isEmpty ? "/" : source.percentEncodedPath
        components.percentEncodedQuery = source.percentEncodedQuery
        return components.url
    }
}
