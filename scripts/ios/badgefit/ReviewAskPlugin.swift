import Foundation
import Capacitor
import StoreKit
import UIKit

/**
 * Apple's own "Enjoying BadgeFit?" rating prompt, asked only after a real win (a personal best, or
 * a week's stripe earned): never in the first week, never rewarded. Apple decides whether it
 * shows, shows it at most three times a year, and never tells the app what was answered.
 * frontend/src/lib/police/review-ask.js decides when to ask.
 *
 * Usage from JS:
 *   await registerPlugin('ReviewAsk').ask()
 */
@objc(ReviewAskPlugin)
public class ReviewAskPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ReviewAskPlugin"
    public let jsName = "ReviewAsk"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "ask", returnType: CAPPluginReturnPromise),
    ]

    @objc func ask(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let scene = UIApplication.shared.connectedScenes
                .first { $0.activationState == .foregroundActive } as? UIWindowScene
            if let scene = scene {
                SKStoreReviewController.requestReview(in: scene)
            }
            call.resolve()
        }
    }
}
