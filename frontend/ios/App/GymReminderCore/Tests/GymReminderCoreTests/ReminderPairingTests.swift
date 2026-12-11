import Foundation
import XCTest
@testable import GymReminderCore

final class ReminderPairingTests: XCTestCase {
    private let server = "https://gym.example/gym"

    private func pairing(id: String? = nil, token: String = "current") throws -> Data {
        var saved: [String: Any] = ["mode": "remote", "base": server, "token": token, "user": ["id": "person"]]
        saved["pairingId"] = id
        return try JSONSerialization.data(withJSONObject: saved)
    }

    private func auth(id: String? = nil, token: String = "current") -> [String: Any] {
        var saved: [String: Any] = ["server": server, "headers": ["Authorization": "Bearer " + token]]
        saved["pairingId"] = id
        return saved
    }

    func testOlderBackgroundPlansUseTheExactLegacyBearer() throws {
        let legacy = try pairing()
        XCTAssertTrue(ReminderPairing.allows(auth(), readPairing: { $0 ? legacy : nil }, readJournal: { nil }))
        XCTAssertFalse(ReminderPairing.allows(auth(token: "previous"), readPairing: { _ in legacy }, readJournal: { nil }))
    }

    func testThePairingIdSurvivesRenewalAndRejectsAnOlderPairing() throws {
        let saved = try pairing(id: "new", token: "renewed")
        XCTAssertTrue(ReminderPairing.allows(auth(id: "new"), readPairing: { _ in saved }, readJournal: { nil }))
        XCTAssertFalse(ReminderPairing.allows(auth(id: "old"), readPairing: { _ in saved }, readJournal: { nil }))
    }

    func testCommittedDisconnectMasksLegacyPairing() throws {
        let legacy = try pairing()
        let local = Data(#"{"mode":"local","sessionCleanup":{"kind":"disconnect"}}"#.utf8)
        XCTAssertFalse(ReminderPairing.allows(auth(), readPairing: { $0 ? legacy : local }, readJournal: { nil }))
    }

    func testDeletionJournalRevokesTheNamedPairingBeforeItsFileChanges() throws {
        let journal = try JSONSerialization.data(withJSONObject: ["kind": "delete", "pairingId": "old", "server": server, "uid": "person"])
        let deleted = try pairing(id: "old")
        let replacement = try pairing(id: "new")
        XCTAssertFalse(ReminderPairing.allows(auth(id: "old"), readPairing: { _ in deleted }, readJournal: { journal }))
        XCTAssertTrue(ReminderPairing.allows(auth(id: "new"), readPairing: { _ in replacement }, readJournal: { journal }))
    }

    func testUnreadableJournalNeverAuthorizesABackgroundCheck() throws {
        let saved = try pairing(id: "new")
        XCTAssertFalse(ReminderPairing.allows(auth(id: "new"), readPairing: { _ in saved },
                                             readJournal: { Data("{".utf8) }))
    }

    func testLateCompletionFromAReplacedOrDisarmedPlanIsIgnored() {
        let old = ["planId": "old"]
        XCTAssertTrue(ReminderPairing.samePlan(old, as: old))
        XCTAssertFalse(ReminderPairing.samePlan(old, as: ["planId": "new"]))
        XCTAssertFalse(ReminderPairing.samePlan(old, as: nil))
        XCTAssertTrue(ReminderPairing.samePlan([:], as: [:]))
        XCTAssertFalse(ReminderPairing.samePlan([:], as: ["planId": "new"]))
    }
}
