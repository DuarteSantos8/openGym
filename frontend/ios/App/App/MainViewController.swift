import Capacitor
#if compiler(>=6.4)
import SwiftUI
#endif
import UIKit
import UserNotifications
import WebKit

private struct DuoOcclusionBox: Equatable {
    let minX: Double
    let minY: Double
    let maxX: Double
    let maxY: Double
}

#if compiler(>=6.4)
@available(iOS 27.1, *)
private struct DuoOcclusionProbe: View {
    let onChange: ([DuoOcclusionBox]) -> Void
    var body: some View {
        Color.clear
            .onGeometryChange(for: [DuoOcclusionBox].self) { proxy in
                proxy.reservedRegions(kind: .occlusion)
                    .filter { $0.isActive && !$0.frame.isEmpty }
                    .map { DuoOcclusionBox(minX: $0.frame.minX, minY: $0.frame.minY, maxX: $0.frame.maxX, maxY: $0.frame.maxY) }
            } action: { boxes in
                onChange(boxes)
            }
            .ignoresSafeArea()
    }
}
#endif

private final class DuoReadyHandler: NSObject, WKScriptMessageHandler {
    weak var owner: MainViewController?
    init(_ owner: MainViewController) { self.owner = owner }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        DispatchQueue.main.async { [weak self] in
            self?.owner?.pushDuoLayout(force: true)
        }
    }
}

/**
 * The app's own bridge view controller (Main.storyboard). Since Capacitor 6 the bridge only loads
 * the plugins that come from npm packages (packageClassList in capacitor.config.json); plugins
 * that live in the app itself are registered here, or the page finds none of them.
 */
class MainViewController: CAPBridgeViewController {
    /// The downloaded animation packs, read through Background Assets (AnimationPacksPlugin.swift).
    private let packFiles = AnimationPackSchemeHandler()
#if compiler(>=6.4)
    private var duoProbe: UIViewController?
#endif
    private var duoOcclusions: [DuoOcclusionBox] = []
    private var lastDuoPayload: String = ""

#if compiler(>=6.4)
    /// On iPhone Duo (iOS 27.1+), opt out of the system 84 pt vertical side column so the WebView
    /// gets the full display width (466 pt closed, 951 pt open landscape) instead of leaving an
    /// empty black side strip for custom HTML bars. Guarded for Xcode 26 / Swift 6.3 builds.
    @available(iOS 27.1, *)
    override open var preferredVerticalBarBehavior: UIVerticalBarBehavior { .disabled }
#endif

    override open func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let config = super.webViewConfiguration(for: instanceConfiguration)
        config.setURLSchemeHandler(packFiles, forURLScheme: AnimationPackSchemeHandler.scheme)
        // Text size "Like the phone" (lib/display-prefs.js): Dynamic Type's size, there before the
        // page's first line runs, so nothing jumps. A WKWebView never scales our own font with it.
        config.userContentController.addUserScript(WKUserScript(source: MainViewController.textScaleScript(event: false),
                                                                injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(DuoReadyHandler(self), name: "ogDuoReady")
        config.userContentController.addUserScript(WKUserScript(source: "window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.ogDuoReady&&window.webkit.messageHandlers.ogDuoReady.postMessage(1);",
                                                                injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        return config
    }

    override open func viewDidLoad() {
        super.viewDidLoad()
        mountDuoOcclusionProbe()
    }

    override open func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        pushDuoLayout(force: true)
    }

    override open func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        pushDuoLayout()
    }

    override open func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        pushDuoLayout()
    }

    override open func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: { [weak self] _ in
            self?.pushDuoLayout()
        }, completion: { [weak self] _ in
            self?.pushDuoLayout(force: true)
        })
    }

    private func mountDuoOcclusionProbe() {
#if compiler(>=6.4)
        guard #available(iOS 27.1, *), duoProbe == nil else { return }
        let probe = UIHostingController(rootView: DuoOcclusionProbe { [weak self] boxes in
            DispatchQueue.main.async {
                guard let self, self.duoOcclusions != boxes else { return }
                self.duoOcclusions = boxes
                self.pushDuoLayout(force: true)
            }
        })
        probe.view.backgroundColor = .clear
        probe.view.isUserInteractionEnabled = false
        probe.view.translatesAutoresizingMaskIntoConstraints = false
        addChild(probe)
        view.addSubview(probe.view)
        NSLayoutConstraint.activate([
            probe.view.topAnchor.constraint(equalTo: view.topAnchor),
            probe.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            probe.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            probe.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        probe.didMove(toParent: self)
        duoProbe = probe
#endif
    }

    private func computeDuoMetrics() -> (lift: Int, trailing: Int, width: Int, height: Int, top: Int, right: Int, bottom: Int, left: Int) {
        let w = max(0, Double(view.bounds.width))
        let h = max(0, Double(view.bounds.height))
        let insets = view.safeAreaInsets
        let t = max(0, Double(insets.top))
        let r = max(0, Double(insets.right))
        let b = max(0, Double(insets.bottom))
        let l = max(0, Double(insets.left))

        var lift = 0.0
        var trailing = 0.0
        // When the Duo status/camera sits in a corner of the top safe band (open portrait, or any
        // pose with preferredVerticalBarBehavior = .disabled), lift the header beside it whenever
        // enough horizontal space remains for the full workout bar.
        if t >= 60 && r < 20 && l < 20 {
            let topClock = duoOcclusions
                .filter { $0.minY < t && $0.maxY <= t + 2 && $0.minX > w * 0.45 }
                .min(by: { $0.minX < $1.minX })
            let cornerWidth: Double
            if let clock = topClock {
                cornerWidth = max(0, w - clock.minX)
            } else if duoOcclusions.isEmpty && t >= 70 && w >= 600 {
                cornerWidth = 144
            } else {
                cornerWidth = 0
            }
            if cornerWidth > 0 && (w - cornerWidth) >= 380 {
                lift = min(t, 54)
                trailing = cornerWidth
            }
        }
        return (Int(lift.rounded()), Int(trailing.rounded()),
                Int(w.rounded()), Int(h.rounded()),
                Int(t.rounded()), Int(r.rounded()), Int(b.rounded()), Int(l.rounded()))
    }

    fileprivate func pushDuoLayout(force: Bool = false) {
        guard let web = webView else { return }
        let m = computeDuoMetrics()
        let key = "\(m.lift),\(m.trailing),\(m.width),\(m.height),\(m.top),\(m.right),\(m.bottom),\(m.left),\(duoOcclusions.count)"
        guard force || key != lastDuoPayload else { return }
        lastDuoPayload = key
        let boxesJS = duoOcclusions
            .map { "{minX:\(Int($0.minX.rounded())),minY:\(Int($0.minY.rounded())),maxX:\(Int($0.maxX.rounded())),maxY:\(Int($0.maxY.rounded()))}" }
            .joined(separator: ",")
        let js = """
        (function(){
          var r = document.documentElement;
          if (!r) return;
          r.style.setProperty('--duo-band-lift', '\(m.lift)px');
          r.style.setProperty('--duo-band-trailing', '\(m.trailing)px');
          r.dataset.duoBand = \(m.lift > 0 ? "'1'" : "''");
          window.__ogDuoLayout = {lift:\(m.lift),trailing:\(m.trailing),width:\(m.width),height:\(m.height),top:\(m.top),right:\(m.right),bottom:\(m.bottom),left:\(m.left),occlusions:[\(boxesJS)]};
        })();
        """
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    /// Dynamic Type as a factor of the default size (Large, 17 pt body = 1), read through
    /// UIFontMetrics so every category, the accessibility ones too, maps the way UIKit scales body text.
    static func textScale() -> Double {
        let body = UIFontMetrics(forTextStyle: .body).scaledValue(for: 17)
        let k = Double(body / 17)
        return k.isFinite && k > 0 ? (k * 100).rounded() / 100 : 1
    }

    /// The page's copy of it; `event`: also tell a page that is already running (a change in Settings).
    static func textScaleScript(event: Bool) -> String {
        let set = "window.__ogTextScale=\(textScale());"
        return event ? set + "window.dispatchEvent(new Event('opengym:text-scale'));" : set
    }

    @objc private func textSizeChanged() {
        webView?.evaluateJavaScript(MainViewController.textScaleScript(event: true), completionHandler: nil)
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(PrintPlugin())
        bridge?.registerPluginInstance(SaveImagePlugin())
        bridge?.registerPluginInstance(RestAlertPlugin())
        bridge?.registerPluginInstance(DeviceAuthPlugin())
        bridge?.registerPluginInstance(OidcBrowserPlugin())
        bridge?.registerPluginInstance(AnimationPacksPlugin())
        bridge?.registerPluginInstance(NudgeCheckPlugin())
        bridge?.registerPluginInstance(GymReminderPlugin())
        bridge?.registerPluginInstance(GymMapPickerPlugin())
        bridge?.registerPluginInstance(WatchBridgePlugin())
        bridge?.registerPluginInstance(AppleHealthPlugin())
        bridge?.registerPluginInstance(PhoneWorkoutPlugin())
        bridge?.registerPluginInstance(WidgetBridgePlugin())
        bridge?.registerPluginInstance(LiveActivityPlugin())
        bridge?.registerPluginInstance(AppIconPlugin())
        bridge?.registerPluginInstance(NfcTagsPlugin())
        bridge?.registerPluginInstance(VoiceBridgePlugin())
        WidgetPreview.runIfAsked()
        NotificationCenter.default.addObserver(self, selector: #selector(textSizeChanged),
                                               name: UIContentSizeCategory.didChangeNotification, object: nil)
        // After loadView has finished: the view is the web view only once it has.
        if ProcessInfo.processInfo.arguments.contains(MainViewController.pendingProbeArgument) {
            DispatchQueue.main.async { [weak self] in self?.showPendingProbe() }
        }
    }

    /**
     * For the UI tests only (ios/App/AppUITests): launched with this argument, the app shows the
     * ids of the local notifications iOS holds for it, as a tiny label a test can read. A UI test
     * runs in its own process and cannot ask UNUserNotificationCenter about another app, and this
     * is what iOS really has pending, not what the page meant to schedule. Never shown otherwise:
     * nothing but XCUIApplication.launchArguments passes the argument.
     */
    static let pendingProbeArgument = "-OpenGymUITestPending"

    private func showPendingProbe() {
        // On the window, not inside the web view: what a WKWebView holds is its page as far as
        // accessibility goes, and a label among its subviews may never reach the test.
        guard let host = view.window else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.showPendingProbe() }
            return
        }
        let label = UILabel()
        label.accessibilityIdentifier = "og-pending-notifications"
        label.font = .systemFont(ofSize: 8)
        label.textColor = .systemGray
        label.numberOfLines = 1
        label.isUserInteractionEnabled = false
        label.text = "pending:"
        label.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: host.leadingAnchor, constant: 2),
            label.bottomAnchor.constraint(equalTo: host.bottomAnchor, constant: -2),
        ])
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak label] _ in
            UNUserNotificationCenter.current().getPendingNotificationRequests { requests in
                let ids = requests.map { $0.identifier }.sorted().joined(separator: ",")
                DispatchQueue.main.async {
                    guard let label = label else { return }
                    label.text = "pending:" + ids
                    label.accessibilityLabel = "pending:" + ids
                    label.superview?.bringSubviewToFront(label)
                }
            }
        }
    }
}
