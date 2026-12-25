import Foundation
import Capacitor
import UIKit
import UniformTypeIdentifiers

/**
 * The folder auto-backup writes into, chosen by the person (#1542): one in iCloud Drive, in On My
 * iPhone, or in any app that shows up in Files. The same calls as Android's
 * BackupFolderPlugin.java, so lib/mobile.js uses either:
 *
 *   const BackupFolder = registerPlugin('BackupFolder');
 *   const { uri, label } = await BackupFolder.pick();          // {} when cancelled
 *   const { ok, reason } = await BackupFolder.check({ uri });  // still there and ours to write?
 *   await BackupFolder.write({ uri, name, data });
 *   await BackupFolder.prune({ uri, keep, pattern, written }); // keeps the newest `keep`
 *   await BackupFolder.release({ uri });
 *
 * Why a folder cannot be used is told apart here (Android does not): `reason` of check, and the
 * code write rejects with, is
 *   'gone'         deleted, in the trash, or no longer allowed: it has to be chosen again
 *   'unreachable'  anything else (offline, signed out, no room, no answer in time): worth another
 *                  try at the next backup
 *
 * `uri` is "bookmark:<uuid>", the name of a bookmark kept in UserDefaults, never a path: only the
 * bookmark carries the right to the folder over a restart. (On iOS a bookmark made from a picked
 * URL is security-scoped by itself; the .withSecurityScope option is the Mac's.) write and prune
 * act only on a folder this app holds a bookmark for, and only on the app's own dated file names;
 * `pattern` from the page is not used, so nothing it sends can widen what is written or deleted.
 */
@objc(BackupFolderPlugin)
public class BackupFolderPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BackupFolderPlugin"
    public let jsName = "BackupFolder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "check", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prune", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
    ]

    /// How long a folder may take before the page is told it cannot be reached.
    private static let patience: TimeInterval = 30

    // A folder can be another app's or iCloud's, and those may take their time: off the main
    // thread, and one at a time so two backups never race for the same name.
    private let io = DispatchQueue(label: "ch.opengym.app.backup-folder", qos: .utility)
    private var picker: BackupFolderPicker?   // main thread only

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard var host = self.bridge?.viewController else {
                call.reject("the folder picker is not available")
                return
            }
            while let next = host.presentedViewController { host = next }
            // One left open by an earlier tap counts as cancelled, so no call waits for ever.
            self.picker?.finish(nil)
            let picker = BackupFolderPicker()
            self.picker = picker
            picker.show(on: host) { url in
                guard let url = url else { call.resolve([:]); return }
                do {
                    call.resolve(try BackupFolder.keep(url))
                } catch {
                    call.reject("this folder cannot be kept for later writes", "failed", error)
                }
            }
        }
    }

    @objc func check(_ call: CAPPluginCall) {
        let uri = call.getString("uri") ?? ""
        work(done: { (result: Result<Void, Error>) in
            switch result {
            case .success: call.resolve(["ok": true])
            case .failure(let error): call.resolve(["ok": false, "reason": BackupFolder.reason(error)])
            }
        }, { _ in try BackupFolder.open(uri) { _ in } })
    }

    @objc func write(_ call: CAPPluginCall) {
        guard let uri = call.getString("uri"), let name = call.getString("name"), let data = call.getString("data") else {
            call.reject("uri, name and data are required")
            return
        }
        guard BackupFolder.isBackupName(name) else {
            call.reject("not a backup file name")
            return
        }
        work(done: { (result: Result<Void, Error>) in
            switch result {
            case .success: call.resolve(["ok": true])
            case .failure(let error):
                call.reject("could not write to the backup folder: " + error.localizedDescription, BackupFolder.reason(error), error)
            }
        }, { coordinator in
            try BackupFolder.open(uri) { folder in try BackupFolder.write(Data(data.utf8), name, in: folder, coordinator) }
        })
    }

    @objc func prune(_ call: CAPPluginCall) {
        let keep = call.getInt("keep") ?? 14
        guard let uri = call.getString("uri"), call.getString("pattern") != nil, keep >= 1 else {
            call.reject("uri, pattern and keep are required")
            return
        }
        let written = call.getString("written") ?? ""
        work(done: { (result: Result<Int, Error>) in
            // Pruning is housekeeping; the copy is already written.
            if case .success(let deleted) = result { call.resolve(["deleted": deleted]) } else { call.resolve(["deleted": 0]) }
        }, { coordinator in
            try BackupFolder.open(uri) { folder in try BackupFolder.prune(folder, keep: keep, written: written, coordinator) }
        })
    }

    @objc func release(_ call: CAPPluginCall) {
        if let uri = call.getString("uri") { BackupFolder.forget(uri) }
        call.resolve()
    }

    /// Runs `body` on the io queue and answers once: with its result, or with a timeout when the
    /// folder does not respond. A cancelled coordinator gives up waiting for its turn, so the
    /// queue is free again for the next backup.
    private func work<T>(done: @escaping (Result<T, Error>) -> Void, _ body: @escaping (NSFileCoordinator) throws -> T) {
        let coordinator = NSFileCoordinator(filePresenter: nil)
        let answer = BackupFolderAnswer()
        io.async {
            let result = Result { try body(coordinator) }
            if answer.first() { done(result) }
        }
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + BackupFolderPlugin.patience) {
            guard answer.first() else { return }
            coordinator.cancel()
            done(.failure(BackupFolder.Problem.noAnswer))
        }
    }
}

/// True the first time only: the work and its timeout may both want to answer.
private final class BackupFolderAnswer: @unchecked Sendable {
    private let lock = NSLock()
    private var given = false
    func first() -> Bool {
        lock.lock(); defer { lock.unlock() }
        if given { return false }
        given = true
        return true
    }
}

/// The system's folder picker, for one pick. Main thread only.
private final class BackupFolderPicker: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    private var done: ((URL?) -> Void)?

    func show(on host: UIViewController, _ done: @escaping (URL?) -> Void) {
        self.done = done
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
        picker.allowsMultipleSelection = false
        picker.delegate = self
        // Swiped away instead of cancelled: that must answer too.
        picker.presentationController?.delegate = self
        host.present(picker, animated: true)
    }

    /// Answers the call that opened the picker, once.
    func finish(_ url: URL?) {
        let answer = done
        done = nil
        answer?(url)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { finish(urls.first) }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(nil) }
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish(nil) }
}

/// What the plugin does with a folder: its bookmark, and the dated copies in it.
private enum BackupFolder {
    enum Problem: LocalizedError {
        case gone, noAnswer
        var errorDescription: String? {
            switch self {
            case .gone: return "the folder is not there any more"
            case .noAnswer: return "the folder did not answer"
            }
        }
    }

    // The only files write and prune touch: "opengym-backup-2026-10-15.json", "...-2.json" (the
    // same rule as lib/mobile.js AUTO_BACKUP_NAME).
    private static let backupName = try! NSRegularExpression(pattern: "^opengym-backup-\\d{4}-\\d{2}-\\d{2}(-[2-9])?\\.json\\z")
    static func isBackupName(_ name: String) -> Bool {
        backupName.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) != nil
    }

    // MARK: the bookmark

    private static let scheme = "bookmark:"
    /// Where a bookmark is kept, or nil for anything that is not one of our addresses.
    private static func slot(_ uri: String) -> String? {
        guard uri.hasPrefix(scheme), let id = UUID(uuidString: String(uri.dropFirst(scheme.count))) else { return nil }
        return "backupFolder." + id.uuidString
    }

    /// Keeps the right to a folder just picked: { uri, label? }.
    static func keep(_ url: URL) throws -> [String: Any] {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let data = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
        let uri = scheme + UUID().uuidString
        guard let key = slot(uri) else { throw Problem.gone }
        UserDefaults.standard.set(data, forKey: key)
        var out: [String: Any] = ["uri": uri]
        if let label = shownName(url) { out["label"] = label }
        return out
    }

    static func forget(_ uri: String) {
        if let key = slot(uri) { UserDefaults.standard.removeObject(forKey: key) }
    }

    /// The folder's name for Settings. The top of a place has an inner name on disk that means
    /// nothing to anyone; without a readable one the page says "Chosen folder".
    private static func shownName(_ url: URL) -> String? {
        let name = (try? url.resourceValues(forKeys: [.localizedNameKey]))?.localizedName ?? url.lastPathComponent
        if name == "com~apple~CloudDocs" { return "iCloud Drive" }
        return name.isEmpty || name == "File Provider Storage" ? nil : name
    }

    /// Runs `body` with the right to the folder behind `uri`; throws when it is not there.
    static func open<T>(_ uri: String, _ body: (URL) throws -> T) throws -> T {
        guard let key = slot(uri), let data = UserDefaults.standard.data(forKey: key) else { throw Problem.gone }
        var stale = false
        let folder = try URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
        // Not a failure on its own: a folder that really is off limits fails the read or the write.
        let scoped = folder.startAccessingSecurityScopedResource()
        defer { if scoped { folder.stopAccessingSecurityScopedResource() } }
        // A bookmark follows its folder, into Recently Deleted too, where copies would go with it.
        if folder.pathComponents.contains(".Trash") { throw Problem.gone }
        guard try folder.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true else { throw Problem.gone }
        // Moved or renamed: the bookmark is made again under the same address, unless the folder
        // was given up in the meantime.
        if stale, UserDefaults.standard.data(forKey: key) != nil,
           let fresh = try? folder.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
            UserDefaults.standard.set(fresh, forKey: key)
        }
        return try body(folder)
    }

    /// 'gone' for what only choosing the folder again can mend, 'unreachable' for the rest.
    static func reason(_ error: Error) -> String {
        if (error as? Problem) == .gone { return "gone" }
        let e = error as NSError
        let gone = [NSFileNoSuchFileError, NSFileReadNoSuchFileError, NSFileReadNoPermissionError,
                    NSFileReadCorruptFileError, NSFileWriteNoPermissionError, NSFileWriteVolumeReadOnlyError]
        return e.domain == NSCocoaErrorDomain && gone.contains(e.code) ? "gone" : "unreachable"
    }

    // MARK: the copies

    /// Writes one copy through a file coordinator, as iCloud Drive and other apps' folders want
    /// it, and as a whole: a write that breaks off leaves the day's earlier copy as it was.
    static func write(_ data: Data, _ name: String, in folder: URL, _ coordinator: NSFileCoordinator) throws {
        var refused: NSError?
        var failed: Error?
        coordinator.coordinate(writingItemAt: folder.appendingPathComponent(name, isDirectory: false), options: .forReplacing, error: &refused) { url in
            do { try data.write(to: url, options: .atomic) } catch { failed = error }
        }
        if let error = failed ?? (refused as Error?) { throw error }
    }

    /// Deletes the app's own dated copies but the newest `keep`, the one just written among them.
    static func prune(_ folder: URL, keep: Int, written: String, _ coordinator: NSFileCoordinator) throws -> Int {
        var refused: NSError?
        var failed: Error?
        var listed: [URL] = []
        coordinator.coordinate(readingItemAt: folder, options: .withoutChanges, error: &refused) { url in
            do {
                listed = try FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: [.isDirectoryKey], options: [])
            } catch { failed = error }
        }
        if let error = failed ?? (refused as Error?) { throw error }
        // Newest first by the date in the name, as the Documents/openGym prune does. A folder that
        // happens to carry such a name is not a copy.
        let older = listed
            .filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory != true }
            .map { (name: plainName($0.lastPathComponent), url: $0) }
            .filter { isBackupName($0.name) && $0.name != written }
            .sorted { $0.name > $1.name }
        var deleted = 0
        for copy in older.dropFirst(keep - 1) {
            var busy: NSError?   // one stuck file does not stop the rest
            coordinator.coordinate(writingItemAt: copy.url, options: .forDeleting, error: &busy) { url in
                if (try? FileManager.default.removeItem(at: url)) != nil { deleted += 1 }
            }
        }
        return deleted
    }

    /// iCloud Drive lists a file it has moved off the phone as ".<name>.icloud" on older systems.
    private static func plainName(_ name: String) -> String {
        name.hasPrefix(".") && name.hasSuffix(".icloud") ? String(name.dropFirst().dropLast(".icloud".count)) : name
    }
}
