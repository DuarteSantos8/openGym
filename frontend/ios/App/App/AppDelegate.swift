import UIKit
import Capacitor
// UIScene.ConnectionOptions.shouldHandleActiveWorkoutRecovery (iOS 26) lives here.
import HealthKitUI

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // The Live Activity's timing log (WorkoutActivity.swift LiveLog): when the process came up,
        // and whether iOS started it in the background (for a button, the watch, a region).
        LiveLog.launched(background: application.applicationState == .background)
        // The background check before a nudge (NudgeCheckPlugin): iOS hands the task only to a
        // handler registered before launching ends.
        NudgeCheckPlugin.registerTask()
        // The gym reminder (GymReminderPlugin): iOS relaunches the app in the background for a
        // region it watches and delivers the event to the location delegate that exists then.
        GymReminderCenter.shared.start()
        // The Apple Watch link (WatchBridgePlugin.swift WatchLink), up before any page: iOS launches
        // the app in the background for a set the watch sends, and only a session that is activated
        // then receives it (and answers the watch's "still going?") with the app closed.
        WatchLink.shared.start()
        // The Garmin link (GarminLink.swift): up at launch when a Garmin was picked before, so a
        // Bluetooth relaunch for the watch finds it listening. Without one it waits (no Bluetooth
        // question for an iPhone that has no Garmin).
        GarminLink.shared.start()
        // The Bluetooth heart-rate sensor link (BleHeartRatePlugin.swift): lazy like GarminLink,
        // started at launch only if a sensor is enabled or iOS restored our central manager.
        BleHrManager.shared.restoreIfNeeded(launchOptions: launchOptions)
        // No shake to undo (#921): iOS offers "Undo Typing" on a shake after any text was typed in
        // the page, and a phone carried in a pocket or jostled between sets shakes. The alert then
        // waited on screen at the next unlock, an Undo nobody asked for. Nothing in openGym undoes
        // by shaking; its own Undo buttons stay where they are.
        application.applicationSupportsShakeToEdit = false
        return true
    }

    // MARK: UISceneSession Lifecycle

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        // The app was killed with the iPhone's own workout session running (AirPods heart rate,
        // #818): iOS kept the session and hands it back now, as in Apple's iPhone workout sample.
        // The page adopts it for its running workout (lib/phone-workout.js).
        if #available(iOS 26.0, *), options.shouldHandleActiveWorkoutRecovery {
            PhoneWorkoutSession.shared.recover()
        }
        let sceneConfiguration = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        sceneConfiguration.delegateClass = SceneDelegate.self
        return sceneConfiguration
    }

    func application(_ application: UIApplication, didDiscardSceneSessions sceneSessions: Set<UISceneSession>) {
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
