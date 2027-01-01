// Compile alongside the app's ServerIdentity.swift on macOS. No Keychain writes.
import Foundation
import Security

// Supply a separate in-memory binding for each real Keychain account name.
private var bindings: [String: Data] = [:]
private var identities: [SecIdentity] = []

func SecItemDelete(_ query: CFDictionary) -> OSStatus {
    guard let account = (query as NSDictionary)[kSecAttrAccount] as? String else { return errSecParam }
    return bindings.removeValue(forKey: account) == nil ? errSecItemNotFound : errSecSuccess
}

func SecItemCopyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>) -> OSStatus {
    let attributes = query as NSDictionary
    if let account = attributes[kSecAttrAccount] as? String {
        guard let data = bindings[account] else { return errSecItemNotFound }
        result.pointee = data as CFData
    } else {
        result.pointee = identities as CFArray
    }
    return errSecSuccess
}

// Restrict trust to this run's CA, leaving hostname and chain validation to URLSession.
private final class TestTrust: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let delegate: IdentitySession
    let ca: SecCertificate
    init(_ delegate: IdentitySession, _ ca: SecCertificate) {
        self.delegate = delegate
        self.ca = ca
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        if challenge.protectionSpace.authenticationMethod != NSURLAuthenticationMethodServerTrust {
            delegate.urlSession(session, didReceive: challenge, completionHandler: completionHandler)
            return
        }
        guard let trust = challenge.protectionSpace.serverTrust,
              SecTrustSetAnchorCertificates(trust, [ca] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.performDefaultHandling, nil)
    }
}

@main
struct OriginCheck {
    static func main() async throws {
        guard #available(macOS 15, *) else { fatalError("Requires in-memory import on macOS 15+") }
        let data = try Data(contentsOf: URL(fileURLWithPath: "ca.cer"))
        let ca = SecCertificateCreateWithData(nil, data as CFData)!
        let urls = CommandLine.arguments.dropFirst().map { URL(string: $0 + "/api/health")! }
        precondition(urls.count == 3)
        for (url, name) in zip(urls, ["gym", "other", "second"]) {
            let unbound = try IdentitySession.selected(url, limit: 4096)
            precondition(unbound == nil)
            let bytes = try Data(contentsOf: URL(fileURLWithPath: name + ".p12"))
            let options: [CFString: Any] = [kSecImportExportPassphrase: "fixture", kSecImportToMemoryOnly: true]
            var records: CFArray?
            let code = SecPKCS12Import(bytes as CFData, options as CFDictionary, &records)
            precondition(code == errSecSuccess, "PKCS#12 import returned \(code)")
            let record = (records as! [[String: Any]])[0]
            identities.append(record[kSecImportItemIdentity as String] as! SecIdentity)
            let chain = record[kSecImportItemCertChain as String] as! [SecCertificate]
            let key = "\(url.host!):\(url.port!)"
            bindings[key] = try PropertyListEncoder().encode(chain.map { SecCertificateCopyData($0) as Data })
        }
        func check(_ url: URL) async throws {
            let app = try IdentitySession.selected(url, limit: 4096)!
            let success: Bool = await withCheckedContinuation { continuation in
                let task = app.start(URLRequest(url: url), upload: nil, download: false) { bytes, response, error in
                    if let error { print("Client error", error) }
                    let ok = response?.statusCode == 200 && bytes == Data(#"{"ok":true}"#.utf8) && error == nil
                    continuation.resume(returning: ok)
                }
                task.delegate = TestTrust(app, ca)
                task.resume()
            }
            guard success else { print("Native request failed", url); exit(1) }
        }
        for url in urls + [urls[0]] { try await check(url) }
        try ServerIdentity.clear(ServerIdentity.origin(urls[1])!)
        let removed = try IdentitySession.selected(urls[1], limit: 4096)
        precondition(removed == nil)
        try await check(urls[0])
        try await check(urls[2])
    }
}
