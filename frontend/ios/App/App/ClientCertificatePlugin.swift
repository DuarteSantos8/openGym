import Capacitor
import Security
import UIKit
import UniformTypeIdentifiers

@objc(ClientCertificatePlugin)
public class ClientCertificatePlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "ClientCertificatePlugin"
    public let jsName = "ClientCertificate"
    public let pluginMethods: [CAPPluginMethod] = [
        "status", "select", "clear", "details", "probe",
        "request", "cancel", "append", "read"
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    private let queue = DispatchQueue(label: "ch.opengym.identity")
    private let limit = 200 * 1024 * 1024 // media-refs.js MAX_SIZE
    private var tasks: [String: URLSessionTask] = [:]
    private var uploads: [String: IdentityUpload] = [:]
    private var buffers: [String: Data] = [:]
    private var selection: (call: CAPPluginCall, binding: ServerIdentity.Selection)? // main thread only

    private func origin(_ call: CAPPluginCall) throws -> String {
        guard let url = URL(string: call.getString("server") ?? ""),
              let origin = ServerIdentity.origin(url) else { throw ServerIdentity.Failure.invalid }
        return origin
    }

    private func perform(_ call: CAPPluginCall, _ work: @escaping () throws -> Void) {
        queue.async {
            do { try work() }
            catch { call.reject("Client certificate", (error as? ServerIdentity.Failure)?.rawValue ?? "invalid") }
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        perform(call) {
            let origin = try self.origin(call)
            let selection = ServerIdentity.Selection.capture(origin)
            let configured = try selection.chain(origin) != nil
            call.resolve(["configured": configured, "revision": selection.revision])
        }
    }

    @objc func probe(_ call: CAPPluginCall) {
        perform(call) {
            let origin = try self.origin(call)
            guard try ServerIdentity.chain(origin) == nil,
                  let url = URL(string: "https://\(origin)/") else {
                call.resolve(["requested": false])
                return
            }
            CertificateProbe(url: url).task { requested in
                call.resolve(["requested": requested])
            }.resume()
        }
    }

    @objc func details(_ call: CAPPluginCall) {
        perform(call) {
            guard let chain = try ServerIdentity.chain(self.origin(call)), let leaf = chain.first else {
                call.resolve()
                return
            }
            var info: JSObject = [:]
            info["subject"] = SecCertificateCopySubjectSummary(leaf) as String?
            if let issuer = chain.dropFirst().first {
                info["issuer"] = SecCertificateCopySubjectSummary(issuer) as String?
            }
            if #available(iOS 18, *), let date = SecCertificateCopyNotValidAfterDate(leaf) as Date? {
                info["expires"] = date.timeIntervalSince1970 * 1000
            }
            do { _ = try ServerIdentity.credential(chain) }
            catch let problem as ServerIdentity.Failure { info["problem"] = problem.rawValue }
            call.resolve(info)
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        perform(call) {
            let origin = try self.origin(call)
            try ServerIdentity.clear(origin)
            call.resolve(["configured": false])
        }
    }

    @objc func select(_ call: CAPPluginCall) {
        guard let origin = try? origin(call) else { call.reject("Unavailable", "unavailable"); return }
        let pending = ServerIdentity.Selection.capture(origin)
        DispatchQueue.main.async {
            guard self.selection == nil, let host = self.bridge?.viewController, host.presentedViewController == nil else {
                call.reject("Unavailable", "unavailable")
                return
            }
            self.selection = (call, pending)
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: false)
            picker.delegate = self
            picker.isModalInPresentation = true
            host.present(picker, animated: true)
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        selection?.call.reject("Cancelled", "cancelled")
        selection = nil
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let (call, pending) = selection else { return }
        guard let url = urls.first, ["p12", "pfx"].contains(url.pathExtension.lowercased()),
              let host = bridge?.viewController else {
            selection = nil
            call.reject("PKCS#12", "invalid")
            return
        }
        let alert = UIAlertController(title: call.getString("passwordLabel"), message: call.getString("server"), preferredStyle: .alert)
        alert.addTextField { $0.isSecureTextEntry = true }
        alert.addAction(UIAlertAction(title: call.getString("cancelLabel"), style: .cancel) { _ in
            self.selection = nil
            call.reject("Cancelled", "cancelled")
        })
        alert.addAction(UIAlertAction(title: call.getString("importLabel"), style: .default) { [weak alert] _ in
            guard self.selection?.call === call else { return }
            let password = alert?.textFields?.first?.text ?? ""
            self.selection = nil
            self.perform(call) {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                let handle = try FileHandle(forReadingFrom: url)
                defer { try? handle.close() }
                guard let data = try handle.read(upToCount: 1048577), data.count <= 1048576 else {
                    throw ServerIdentity.Failure.invalid
                }
                try ServerIdentity.install(data, password: password, for: self.origin(call), expected: pending)
                call.resolve(["configured": true])
            }
        })
        if host.presentedViewController === controller {
            controller.dismiss(animated: true) { host.present(alert, animated: true) }
        } else { host.present(alert, animated: true) }
    }

    @objc func append(_ call: CAPPluginCall) {
        perform(call) {
            guard let id = call.getString("id"), let bytes = Data(base64Encoded: call.getString("data") ?? ""),
                  (self.uploads[id]?.count ?? 0) + bytes.count <= self.limit else {
                call.reject("Upload", "too-large")
                return
            }
            let upload = self.uploads[id] ?? IdentityUpload()
            do {
                try upload.append(bytes)
                self.uploads[id] = upload
                call.resolve()
            } catch { call.reject("Upload", "save") }
        }
    }

    @objc func request(_ call: CAPPluginCall) {
        perform(call) {
            guard let id = call.getString("id"), let url = URL(string: call.getString("url") ?? "") else {
                throw ServerIdentity.Failure.unavailable
            }
            var request = URLRequest(url: url)
            request.httpMethod = call.getString("method", "GET")
            request.allHTTPHeaderFields = call.getObject("headers") as? [String: String]
            if let binary = call.getString("binary") {
                guard let data = Data(base64Encoded: binary) else { throw ServerIdentity.Failure.invalid }
                request.httpBody = data
            } else {
                request.httpBody = call.getString("body")?.data(using: .utf8)
            }
            let maximum = min(self.limit, call.getInt("max") ?? self.limit)
            guard let revision = call.getString("revision"),
                  let session = try IdentitySession.selected(url, limit: maximum, revision: revision, progress: { bytes in
                self.notifyListeners("transfer", data: ["id": id, "bytes": bytes])
            }) else { throw ServerIdentity.Failure.unavailable }
            let task = session.start(request, upload: self.uploads.removeValue(forKey: id),
                                     download: call.getBool("download") ?? false) { data, response, problem in
                self.queue.async {
                    guard self.tasks.removeValue(forKey: id) != nil else { call.reject("Cancelled", "cancelled"); return }
                    guard let response, problem == nil else { call.reject("Request failed", problem ?? "network"); return }
                    self.buffers[id] = data
                    let headers = response.allHeaderFields as? [String: String] ?? [:]
                    self.reply(call, id: id, fields: ["status": response.statusCode, "headers": headers as JSObject])
                }
            }
            self.tasks[id] = task
            task.resume()
        }
    }

    private func reply(_ call: CAPPluginCall, id: String, fields: JSObject = [:]) {
        guard let data = buffers.removeValue(forKey: id) else { call.reject("Cancelled", "cancelled"); return }
        let piece = data.prefix(3 * 1024 * 1024)
        if piece.count < data.count { buffers[id] = data.dropFirst(piece.count) }
        var result = fields
        result["body"] = piece.base64EncodedString()
        result["more"] = piece.count < data.count
        call.resolve(result)
    }

    @objc func read(_ call: CAPPluginCall) {
        queue.async { self.reply(call, id: call.getString("id") ?? "") }
    }

    @objc func cancel(_ call: CAPPluginCall) {
        queue.async {
            let id = call.getString("id") ?? ""
            self.tasks.removeValue(forKey: id)?.cancel()
            self.uploads.removeValue(forKey: id)
            self.buffers.removeValue(forKey: id)
            call.resolve()
        }
    }
}
