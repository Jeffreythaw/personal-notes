import AppKit
import CryptoKit
import Network
import Security

@MainActor enum GoogleLogin {
    private struct Desktop: Codable {
        let client_id, client_secret, project_id: String
    }
    private struct Config: Decodable { let installed: Desktop }
    private struct Account: Codable { let client: Desktop; let refresh: String }
    private struct Token: Decodable { let access_token: String; let refresh_token: String? }
    private static let item: [String:Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "local.personalnotes.google.oauth",
        kSecAttrAccount as String: "WE Notes"
    ]
    private static var signingIn = false
    private static func account() throws -> Account? {
        var query = item
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw NoteError("Unlock Keychain and try again.") }
        return try JSONDecoder().decode(Account.self, from: data)
    }

    static func manage() async throws -> Bool {
        guard !signingIn else { throw NoteError("Google sign-in already in progress.") }
        signingIn = true
        defer { signingIn = false }
        let old = try account()
        let alert = NSAlert()
        alert.messageText = "Google Account · Gemini"
        alert.informativeText = old == nil
            ? "Select your Google Cloud Desktop OAuth client JSON, then sign in through your browser. Credentials stay in Keychain. Gemini usage may incur charges."
            : "Signed in for project \(old!.client.project_id). Sign Out removes the saved login from this Mac."
        alert.addButton(withTitle: old == nil ? "Choose JSON & Sign In" : "Switch Account")
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: old == nil ? "Setup Guide" : "Sign Out")
        switch alert.runModal() {
        case .alertThirdButtonReturn:
            if old == nil {
                NSWorkspace.shared.open(URL(string:"https://ai.google.dev/gemini-api/docs/oauth")!)
                return false
            }
            guard SecItemDelete(item as CFDictionary) == errSecSuccess else { throw NoteError("Keychain sign-out failed.") }
            return true
        case .alertFirstButtonReturn: break
        default: return false
        }
        let client: Desktop
        if let old { client = old.client }
        else {
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.json]
            guard panel.runModal() == .OK, let url = panel.url else { return false }
            guard let config = try? JSONDecoder().decode(Config.self, from: Data(contentsOf: url)),
                  config.installed.client_id.hasSuffix(".apps.googleusercontent.com"),
                  config.installed.project_id.range(of: "^[a-z0-9-]+$", options: .regularExpression) != nil
            else { throw NoteError("Choose a Google Cloud Desktop app OAuth client JSON.") }
            client = config.installed
        }
        let flow = BrowserLogin()
        let code = try await flow.authorize(client.client_id)
        let token = try await exchange(client, ["grant_type":"authorization_code","code":code,
            "redirect_uri":flow.redirect,"code_verifier":flow.verifier])
        guard let refresh = token.refresh_token, !refresh.isEmpty else { throw NoteError("Offline access missing. Sign in again.") }
        let data = try JSONEncoder().encode(Account(client: client, refresh: refresh))
        var entry = item
        entry[kSecValueData as String] = data
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = old == nil ? SecItemAdd(entry as CFDictionary, nil)
            : SecItemUpdate(item as CFDictionary, [kSecValueData as String:data] as CFDictionary)
        guard status == errSecSuccess else { throw NoteError("Could not save Google login in Keychain.") }
        NSApp.activate(ignoringOtherApps: true)
        return true
    }

    static func credentials() async throws -> (String,String) {
        guard let saved = try account() else { throw NoteError("Click Google Login to sign in.") }
        let token = try await exchange(saved.client, ["grant_type":"refresh_token","refresh_token":saved.refresh])
        guard try account()?.refresh == saved.refresh else { throw NoteError("Google account changed.") }
        return (token.access_token, saved.client.project_id)
    }

    private static func exchange(_ client: Desktop, _ fields: [String:String]) async throws -> Token {
        var form = URLComponents()
        form.queryItems = fields.map { URLQueryItem(name:$0.key,value:$0.value) } + [
            URLQueryItem(name:"client_id",value:client.client_id), URLQueryItem(name:"client_secret",value:client.client_secret)]
        var req = URLRequest(url: URL(string:"https://oauth2.googleapis.com/token")!, timeoutInterval: 30)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField:"Content-Type")
        req.httpBody = Data((form.percentEncodedQuery ?? "").replacingOccurrences(of:"+",with:"%2B").utf8)
        let session = URLSession(configuration:.ephemeral, delegate:LocalAI(), delegateQueue:nil)
        defer { session.invalidateAndCancel() }
        let (data,response) = try await session.data(for:req)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw NoteError("Google authorization failed. Check your OAuth project and sign in again.") }
        return try JSONDecoder().decode(Token.self, from:data)
    }
}

@MainActor private final class BrowserLogin {
    let verifier = UUID().uuidString + UUID().uuidString
    private let state = UUID().uuidString
    private(set) var redirect = ""
    private var pending: CheckedContinuation<String,Error>?
    private var listener: NWListener?
    private func finish(_ result: Result<String,Error>) {
        listener?.cancel()
        listener = nil
        pending?.resume(with:result)
        pending = nil
    }
    func authorize(_ client: String) async throws -> String {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        let server = try NWListener(using:params)
        listener = server
        return try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            server.stateUpdateHandler = { [weak self] status in
                DispatchQueue.main.async {
                    guard let self, self.pending != nil else { return }
                    if case .failed = status { self.finish(.failure(NoteError("Cannot open Google login callback."))); return }
                    guard case .ready = status, let port = server.port, self.redirect.isEmpty else { return }
                    self.redirect = "http://127.0.0.1:\(port)/"
                    let challenge = Data(SHA256.hash(data:Data(self.verifier.utf8))).base64EncodedString()
                        .replacingOccurrences(of:"+",with:"-").replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"")
                    var url = URLComponents(string:"https://accounts.google.com/o/oauth2/v2/auth")!
                    url.queryItems = ["client_id":client,"redirect_uri":self.redirect,"response_type":"code",
                        "scope":"https://www.googleapis.com/auth/cloud-platform","access_type":"offline",
                        "prompt":"select_account consent","state":self.state,"code_challenge":challenge,
                        "code_challenge_method":"S256"].map { URLQueryItem(name:$0.key,value:$0.value) }
                    if !NSWorkspace.shared.open(url.url!) { self.finish(.failure(NoteError("Cannot open browser."))) }
                }
            }
            server.newConnectionHandler = { [weak self] connection in
                connection.start(queue:.main)
                DispatchQueue.main.asyncAfter(deadline:.now()+10) { connection.cancel() }
                DispatchQueue.main.async { self?.receive(connection, Data()) }
            }
            server.start(queue:.main)
            DispatchQueue.main.asyncAfter(deadline:.now()+180) { [weak self] in
                self?.finish(.failure(NoteError("Google login timed out. Try again.")))
            }
        }
    }
    private func receive(_ connection: NWConnection, _ buffer: Data) {
        connection.receive(minimumIncompleteLength:1, maximumLength:8192) { [weak self] data,_,done,error in
            DispatchQueue.main.async {
                guard let self, self.pending != nil, let data, error == nil else { connection.cancel(); return }
                let bytes = buffer + data
                let request = String(decoding:bytes,as:UTF8.self)
                guard request.contains("\r\n\r\n") else {
                    if !done && bytes.count < 16384 { self.receive(connection,bytes) } else { connection.cancel() }
                    return
                }
                let parts = request.split(separator:" ")
                guard parts.count >= 3, parts[0] == "GET", parts[1].hasPrefix("/?"),
                      let items = URLComponents(string:String(parts[1]))?.queryItems,
                      items.first(where:{$0.name == "state"})?.value == self.state else { connection.cancel(); return }
                let code = items.first(where:{$0.name == "code"})?.value
                let response = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to WE Notes to check sign-in."
                connection.send(content:Data(response.utf8),completion:.contentProcessed { _ in connection.cancel() })
                if let code, !code.isEmpty { self.finish(.success(code)) }
                else { self.finish(.failure(NoteError("Google sign-in cancelled."))) }
            }
        }
    }
}
