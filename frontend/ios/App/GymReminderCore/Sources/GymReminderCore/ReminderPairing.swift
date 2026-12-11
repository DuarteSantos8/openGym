import Foundation

/// Authorizes a native background check using the exact pairing on disk.
enum ReminderPairing {
    static func samePlan(_ plan: [String: Any], as current: [String: Any]?) -> Bool {
        guard let current = current else { return false }
        // Plans kept by older versions have no ID. Each replacement gets one.
        return (plan["planId"] as? String) == (current["planId"] as? String)
    }

    static func allows(_ auth: [String: Any], readPairing: (Bool) throws -> Data?,
                       readJournal: () throws -> Data?) -> Bool {
        do {
            guard let saved = try readPairing(false) ?? readPairing(true),
                  let pairing = try JSONSerialization.jsonObject(with: saved) as? [String: Any],
                  pairing["mode"] as? String == "remote",
                  let server = pairing["base"] as? String, !server.isEmpty,
                  auth["server"] as? String == server,
                  let token = pairing["token"] as? String, !token.isEmpty,
                  let user = pairing["user"] as? [String: Any],
                  let uid = user["id"] as? String, !uid.isEmpty else { return false }
            let id = pairing["pairingId"] as? String ?? ""
            let authId = auth["pairingId"] as? String ?? ""
            if id.isEmpty && authId.isEmpty {
                let headers = auth["headers"] as? [String: String]
                guard headers?["Authorization"] == "Bearer " + token else { return false }
            } else if id != authId { return false }

            guard let journal = try readJournal() else { return true }
            if let legacy = try? JSONDecoder().decode(Bool.self, from: journal) { return !legacy || !id.isEmpty }
            guard let marker = try JSONSerialization.jsonObject(with: journal) as? [String: Any],
                  marker["kind"] as? String == "delete",
                  let deletedServer = marker["server"] as? String,
                  let deletedUser = marker["uid"] as? String else { return false }
            return (marker["pairingId"] as? String ?? "") != id || deletedServer != server || deletedUser != uid
        } catch { return false }
    }
}
