import UIKit
import WebKit

/**
 * iPhone Duo held half open: the page is told where the fold is. WebKit keeps the web's own way to
 * ask (Viewport Segments) behind a feature flag, so UIKit's answer goes to the page as custom
 * properties, which index.css reads: --native-fold-x, the right edge of a fold running top to
 * bottom (--native-fold-w is its width, and data-fold="x" on the root says it is there), and
 * --native-fold-y, the bottom edge of one running side to side. Flat, closed, or on any
 * other device there is no active division, and none is set.
 *
 * A clear view over the web view that takes no touches: UIKit tracks the regions read in
 * updateConstraints() and runs it again when they change, so the reading has to live in a view.
 */
@available(iOS 27.1, *)
final class FoldObserverView: UIView {
    private weak var web: WKWebView?
    private var loading: NSKeyValueObservation?
    private var sent = ""
    private var measured = CGSize.zero

    static func attach(to web: WKWebView) -> FoldObserverView {
        let view = FoldObserverView(frame: web.bounds)
        view.web = web
        view.isUserInteractionEnabled = false
        view.accessibilityElementsHidden = true
        view.backgroundColor = .clear
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.addSubview(view)
        // A new document has none of the properties the last one was given.
        view.loading = web.observe(\.isLoading, options: [.new]) { [weak view] _, change in
            guard change.newValue == false else { return }
            DispatchQueue.main.async {
                view?.sent = ""
                view?.setNeedsUpdateConstraints()
            }
        }
        view.setNeedsUpdateConstraints()
        return view
    }

    override class var requiresConstraintBasedLayout: Bool { true }

    // Opened, closed, turned, or put beside another app: the same fold is somewhere else in here.
    // Only when the size really changed, and after this pass: asking for a constraints update asks
    // for another layout too, so doing it on every pass never ends and the app hangs at launch.
    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.size != measured else { return }
        measured = bounds.size
        DispatchQueue.main.async { [weak self] in self?.setNeedsUpdateConstraints() }
    }

    override func updateConstraints() {
        // Only active regions come back: none while the phone is flat. The frame is in this view's
        // points, which are the page's CSS pixels, and has the margin around the fold in it.
        send(reservedRegions(kind: .division).first?.frame)
        super.updateConstraints()
    }

    private func send(_ fold: CGRect?) {
        var x = "", y = "", w = ""
        if let fold = fold, bounds.width > 0, bounds.height > 0 {
            // A fold at the very edge (the app beside another one in Split View) splits nothing.
            if fold.height >= fold.width {
                if fold.minX > 1 && fold.maxX < bounds.width - 1 {
                    x = "\(Int(fold.maxX.rounded(.up)))px"
                    w = "\(Int(fold.width.rounded(.up)))px"
                }
            } else if fold.minY > 1 && fold.maxY < bounds.height - 1 {
                y = "\(Int(fold.maxY.rounded(.up)))px"
            }
        }
        let script = "(function(s){s.setProperty('--native-fold-x','\(x)');s.setProperty('--native-fold-y','\(y)');s.setProperty('--native-fold-w','\(w)')})(document.documentElement.style);"
            + "document.documentElement.toggleAttribute('data-fold',\(!x.isEmpty));"
            + (x.isEmpty ? "" : "document.documentElement.setAttribute('data-fold','x');")
        guard script != sent else { return }
        sent = script
        web?.evaluateJavaScript(script, completionHandler: nil)
    }
}
