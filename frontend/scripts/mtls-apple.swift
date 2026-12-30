// Compiled with the app's ServerIdentity.swift by mtls.test.js on macOS.
import Foundation
import Security

// Model only the OS identity store. Do not query or change the developer's Keychain.
private var identities: [SecIdentity] = []
private var binding: Data?
private let reading = DispatchSemaphore(value: 0)
private let releaseRead = DispatchSemaphore(value: 0)
func SecItemDelete(_ query: CFDictionary) -> OSStatus {
    binding = nil
    return errSecSuccess
}

func SecItemCopyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>) -> OSStatus {
    if (query as NSDictionary)[kSecReturnData] != nil {
        if (query as NSDictionary)[kSecAttrAccount] as? String == "slow.test:443" {
            reading.signal()
            precondition(releaseRead.wait(timeout: .now() + 5) == .success)
            return errSecItemNotFound
        }
        guard let binding else { return errSecItemNotFound }
        result.pointee = binding as CFData
        return errSecSuccess
    }
    result.pointee = identities as CFArray
    return errSecSuccess
}

// Add this run's CA for one task. SecTrust still checks the hostname, dates
// and chain. All other events go to the app's session delegate.
private final class LabTrust: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let app: URLSessionDelegate
    let ca: SecCertificate

    init(_ app: URLSessionDelegate, ca: SecCertificate) {
        self.app = app
        self.ca = ca
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust else {
            app.urlSession!(session, didReceive: challenge, completionHandler: completionHandler)
            return
        }
        guard let trust = space.serverTrust,
              SecTrustSetAnchorCertificates(trust, [ca] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        // Let URLSession return the same peer trust error the production delegate sees.
        completionHandler(.performDefaultHandling, nil)
    }
}

@main
struct AppleCredentialCheck {
    static func checkSlowRead() {
        let cancelled = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            do {
                let session = try IdentitySession.background(URL(string: "https://slow.test")!, config: .ephemeral)
                session.invalidateAndCancel()
                preconditionFailure("A revoked lookup returned an unauthenticated session")
            } catch ServerIdentity.Failure.unavailable { cancelled.signal() }
            catch { preconditionFailure("Unexpected lookup error: \(error)") }
        }
        precondition(reading.wait(timeout: .now() + 2) == .success)
        let ready = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            let other = try! IdentitySession.background(URL(string: "https://slow.test:8443")!, config: .ephemeral)
            other.invalidateAndCancel()
            ready.signal()
        }
        precondition(ready.wait(timeout: .now() + 2) == .success, "A slow Keychain read blocked another port")
        try! ServerIdentity.clear("slow.test:443")
        releaseRead.signal()
        precondition(cancelled.wait(timeout: .now() + 2) == .success)
    }

    static func checkUpload() throws {
        var upload: IdentityUpload? = IdentityUpload()
        let url = upload!.url
        let part = Data(repeating: 7, count: 3 * 1024 * 1024)
        for _ in 0..<38 { try upload!.append(part) }
        try upload!.append(Data([1, 2, 3]))
        let stored = try Data(contentsOf: url, options: .alwaysMapped)
        precondition(stored.count == 38 * part.count + 3 && stored.suffix(3) == Data([1, 2, 3]))
        upload = nil
        precondition(!FileManager.default.fileExists(atPath: url.path))
    }

    static func main() async throws {
        checkSlowRead()
        try checkUpload()
        let bytes = try Data(contentsOf: URL(fileURLWithPath: "phone.p12"))
        var items: CFArray?
        let options: [CFString: Any] = [kSecImportExportPassphrase: "fixture", kSecImportToMemoryOnly: true]
        precondition(SecPKCS12Import(bytes as CFData, options as CFDictionary, &items) == errSecSuccess)
        let record = (items as! [[String: Any]])[0]
        identities = [record[kSecImportItemIdentity as String] as! SecIdentity]
        let chain = record[kSecImportItemCertChain as String] as! [SecCertificate]
        precondition(chain.count == 1)
        let credential = try ServerIdentity.credential(chain)
        precondition(credential.identity != nil)
        let ca = try Data(contentsOf: URL(fileURLWithPath: "ca.der"))
        let issuer = SecCertificateCreateWithData(nil, ca as CFData)!
        let withIssuer = try ServerIdentity.credential(chain + [issuer])
        precondition(withIssuer.certificates.count == 1)

        let base = CommandLine.arguments[1]
        let probe = CertificateProbe(url: URL(string: base)!)
        let requested = await withCheckedContinuation { continuation in
            let task = probe.task { continuation.resume(returning: $0) }
            task.delegate = LabTrust(probe, ca: issuer)
            task.resume()
        }
        precondition(requested, "The proxy requested a client certificate")
        func send(_ path: String, server: String = base, trust: Bool = true, access: Bool = true, download: Bool = false,
                  upload: IdentityUpload? = nil, progress: ((Int64) -> Void)? = nil) async throws
            -> (data: Data, status: Int?, error: String?) {
            let url = URL(string: server + path)!
            let app = try IdentitySession.selected(url, limit: 4 * 1024 * 1024, progress: progress)!
            var request = URLRequest(url: url)
            if access {
                request.setValue("lab", forHTTPHeaderField: "CF-Access-Client-Id")
                request.setValue("fixture", forHTTPHeaderField: "CF-Access-Client-Secret")
            }
            if upload != nil {
                request.httpMethod = "POST"
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
            return await withCheckedContinuation { continuation in
                let task = app.start(request, upload: upload, download: download) { data, response, error in
                    continuation.resume(returning: (data, response?.statusCode, error))
                }
                if trust { task.delegate = LabTrust(app, ca: issuer) }
                task.resume()
            }
        }

        // Both task owners have already obtained the identity, but neither has started TLS.
        let url = URL(string: base + "/api/health")!
        let origin = ServerIdentity.origin(url)!
        let encoded = try PropertyListEncoder().encode(chain.map { SecCertificateCopyData($0) as Data })
        binding = encoded
        var pending = URLRequest(url: url)
        pending.setValue("lab", forHTTPHeaderField: "CF-Access-Client-Id")
        pending.setValue("fixture", forHTTPHeaderField: "CF-Access-Client-Secret")
        let background = try IdentitySession.background(url, config: .ephemeral)
        let reminder = background.dataTask(with: pending)
        IdentitySession.track(reminder, in: background)
        reminder.delegate = LabTrust(background.delegate as! IdentitySession, ca: issuer)
        let revision = ServerIdentity.Selection.capture(origin).revision
        let foreground = try IdentitySession.selected(url, limit: 4096, revision: revision)!
        let request = foreground.start(pending, upload: nil, download: false) { _, _, _ in }
        request.delegate = LabTrust(foreground, ca: issuer)
        try ServerIdentity.clear("localhost:0")
        precondition(reminder.state == .suspended && request.state == .suspended)
        try ServerIdentity.clear(origin)
        // Selecting even the same leaf again must not revive the old requests.
        binding = encoded
        do {
            _ = try IdentitySession.selected(url, limit: 4096, revision: revision)
            fatalError("Staged upload accepted a replacement identity")
        } catch ServerIdentity.Failure.unavailable {}
        reminder.resume()
        request.resume()
        background.finishTasksAndInvalidate()
        for task in [reminder, request] {
            while task.state != .completed { try await Task.sleep(nanoseconds: 10_000_000) }
            precondition((task.error as? URLError)?.code == .cancelled, "Removed selection authenticated a pending task")
        }

        // A queued challenge can arrive after cancellation. Drive a new TLS handshake
        // through the old delegate to verify its captured credential is unusable.
        let late = URLSession(configuration: .ephemeral, delegate: LabTrust(foreground, ca: issuer), delegateQueue: nil)
        defer { late.invalidateAndCancel() }
        do {
            _ = try await late.data(for: pending)
            preconditionFailure("A revoked delegate authenticated a new connection")
        } catch is URLError { }

        let untrusted = try await send("/api/health", trust: false, download: true)
        precondition(untrusted.data.isEmpty && untrusted.status == nil)
        precondition(untrusted.error == "trust" || untrusted.error == "tls")
        // The server's only SAN is DNS:localhost, even though it listens on loopback.
        let wrongHost = try await send("/api/health", server: base.replacingOccurrences(of: "localhost", with: "127.0.0.1"))
        precondition(wrongHost.status == nil && wrongHost.error == "hostname",
                     "Expected a hostname mismatch, got \(wrongHost.error ?? "no error")")
        let health = try await send("/api/health", download: true)
        precondition(health.status == 200 && !health.data.isEmpty && health.error == nil)
        var updates: [Int64] = []
        let start = DispatchTime.now()
        let file = try await send("/lab/download", download: true) { updates.append($0) }
        let elapsed = DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds
        precondition(file.status == 200 && file.error == nil && file.data.count == 4 * 1024 * 1024)
        precondition(updates.last == Int64(file.data.count) && zip(updates, updates.dropFirst()).allSatisfy(<))
        precondition(updates.count <= 2 + Int(elapsed / 100_000_000),
                     "Too many progress events for one download: \(updates.count)")
        let redirect = try await send("/api/redirect")
        precondition(redirect.status == 307 && redirect.error == nil)
        // The proxy accepted this certificate but denied the missing Access headers.
        // Some versions of URLSession suppress the HTTP response entirely.
        let refused = try await send("/api/health", access: false)
        precondition(refused.status == 403 || (refused.status == nil && refused.error == "tls"),
                     "An HTTP 403 after a successful handshake must not be reported as a missing certificate")

        let upload = IdentityUpload()
        try upload.append(Data(contentsOf: URL(fileURLWithPath: "pair.json")))
        let paired = try await send("/api/pair/redeem", upload: upload)
        let body = try JSONSerialization.jsonObject(with: paired.data) as? [String: Any]
        precondition(paired.status == 200 && paired.error == nil && body?["token"] is String)
    }
}
