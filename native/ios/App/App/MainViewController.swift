import Capacitor
import UIKit

/// The scene's root view controller: Capacitor's bridge, plus
/// - the app's own plugin, which lives in this project rather than in
///   node_modules and so is registered here instead of being discovered;
/// - AppOriginGuard in front of Capacitor's bridge and media handlers, so the
///   outside pages of a payment window cannot use the app's native powers,
///   and its popups stay in the app.
class MainViewController: CAPBridgeViewController {
    private var originGuard: AppOriginGuard?

    override open func capacitorDidLoad() {
        let shell = HangyulShellPlugin()
        bridge?.registerPluginInstance(shell)
        guard let bridge = bridge as? CapacitorBridge, let webView = bridge.webView else { return }
        let handler = bridge.webViewDelegationHandler
        let originGuard = AppOriginGuard(
            handler: handler,
            appURL: bridge.config.localURL,
            inExternalFlow: { [weak shell] in shell?.inExternalFlow ?? false }
        )
        let controller = webView.configuration.userContentController
        // Capacitor's handler answers the "bridge" messages; the guard now
        // receives them first.
        controller.removeScriptMessageHandler(forName: "bridge")
        controller.add(originGuard, name: "bridge")
        webView.uiDelegate = originGuard
        self.originGuard = originGuard
    }
}
