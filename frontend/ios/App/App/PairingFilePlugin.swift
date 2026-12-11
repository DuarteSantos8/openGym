import Capacitor
import Foundation

/// Reads and atomically replaces the bearer-token record in Library/NoCloud.
@objc(PairingFilePlugin)
public class PairingFilePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PairingFilePlugin"
    public let jsName = "PairingFile"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "readPairing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "replacePairing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "replaceRecoveryRecord", returnType: CAPPluginReturnPromise),
    ]

    private static let filename = "opengym-remote.json"
    private static let deletionJournal = "opengym-remote-deleted.json"
    private static let publication = NSLock()

    private static func directory(legacy: Bool) throws -> URL {
        let location: FileManager.SearchPathDirectory = legacy ? .documentDirectory : .libraryDirectory
        let base = try FileManager.default.url(for: location, in: .userDomainMask, appropriateFor: nil, create: false)
        return legacy ? base : base.appendingPathComponent("NoCloud", isDirectory: true)
    }

    private static func read(_ name: String, legacy: Bool) throws -> Data? {
        let file = try directory(legacy: legacy).appendingPathComponent(name)
        do {
            return try Data(contentsOf: file)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
            // A real read distinguishes absence from permission errors that fileExists can hide.
            return nil
        }
    }

    static func withCurrentPairing(_ auth: [String: Any], _ run: () -> Void) -> Bool {
        publication.lock()
        defer { publication.unlock() }
        guard ReminderPairing.allows(auth, readPairing: { try read(filename, legacy: $0) },
                                     readJournal: { try read(deletionJournal, legacy: true) }) else { return false }
        run()
        return true
    }

    @objc func readPairing(_ call: CAPPluginCall) {
        do {
            guard let data = try Self.read(Self.filename, legacy: call.getBool("legacy") ?? false) else {
                call.resolve()
                return
            }
            guard let contents = String(data: data, encoding: .utf8) else {
                call.reject("Could not read file")
                return
            }
            call.resolve(["data": contents])
        } catch {
            call.reject("Could not read file")
        }
    }

    @objc func replacePairing(_ call: CAPPluginCall) {
        guard let contents = call.getString("data") else {
            call.reject("Missing file contents")
            return
        }
        Self.publication.lock()
        defer { Self.publication.unlock() }
        do {
            let files = FileManager.default
            var privateDirectory = try Self.directory(legacy: false)
            var legacy = try Self.directory(legacy: true).appendingPathComponent(Self.filename)
            try files.createDirectory(at: privateDirectory, withIntermediateDirectories: true)
            var excluded = URLResourceValues()
            excluded.isExcludedFromBackup = true
            try privateDirectory.setResourceValues(excluded)
            if files.fileExists(atPath: legacy.path) {
                try legacy.setResourceValues(excluded)
            }
            // A failed or interrupted write leaves the previous complete record in place.
            try Data(contents.utf8).write(to: privateDirectory.appendingPathComponent(Self.filename), options: .atomic)
            call.resolve()
        } catch {
            call.reject("Could not save file")
        }
    }

    @objc func replaceRecoveryRecord(_ call: CAPPluginCall) {
        let name: String
        switch call.getString("kind") {
        case "deletionJournal": name = Self.deletionJournal
        case "watchDeletionCutoff": name = "watch-deletion-cutoff.json"
        case "stash": name = "opengym-stash.json"
        default:
            call.reject("Unknown recovery record")
            return
        }
        guard let contents = call.getString("data") else {
            call.reject("Missing file contents")
            return
        }
        do {
            // These records accompany the workout backup in Documents and contain no token.
            let file = try Self.directory(legacy: true).appendingPathComponent(name)
            if name == Self.deletionJournal { Self.publication.lock() }
            defer { if name == Self.deletionJournal { Self.publication.unlock() } }
            try Data(contents.utf8).write(to: file, options: .atomic)
            call.resolve()
        } catch {
            call.reject("Could not save file")
        }
    }
}
