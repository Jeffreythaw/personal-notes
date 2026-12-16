import AppKit
import UniformTypeIdentifiers
import WebKit

struct NoteError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

final class NotebookStore {
    private let files = FileManager.default
    private let defaults = UserDefaults.standard
    private let key = "NotebookFolder"
    private(set) var root: URL?

    init(restoreLastNotebook: Bool) {
        if restoreLastNotebook, let path = defaults.string(forKey: key), files.fileExists(atPath: path) {
            root = URL(fileURLWithPath: path, isDirectory: true).resolvingSymlinksInPath()
        }
    }

    func choose(_ folder: URL, remember: Bool = true) throws -> [String: Any] {
        let candidate = folder.resolvingSymlinksInPath()
        let info = try listing(candidate)
        root = candidate
        if remember { defaults.set(candidate.path, forKey: key) }
        return info
    }

    func list() throws -> [String: Any]? {
        try root.map(listing)
    }

    private func listing(_ root: URL) throws -> [String: Any] {
        ["name": root.lastPathComponent, "files": try notePaths(in: root)]
    }

    private func notePaths(in root: URL) throws -> [String] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey]
        guard try root.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true,
              files.isReadableFile(atPath: root.path),
              let entries = files.enumerator(at: root, includingPropertiesForKeys: Array(keys), options: [.skipsHiddenFiles, .skipsPackageDescendants]) else {
            throw NoteError("The notebook folder is unavailable.")
        }
        let rootPath = root.resolvingSymlinksInPath().path
        let prefix = rootPath == "/" ? "/" : rootPath + "/"
        var results: [String] = []
        for case let url as URL in entries {
            let values = try? url.resourceValues(forKeys: keys)
            if values?.isSymbolicLink == true {
                entries.skipDescendants()
                continue
            }
            if values?.isRegularFile == true, url.pathExtension.lowercased() == "md" {
                let resolved = url.resolvingSymlinksInPath().path
                if resolved.hasPrefix(prefix) { results.append(String(resolved.dropFirst(prefix.count))) }
            }
        }
        return results.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }

    private func noteURL(_ path: String, in folder: URL? = nil) throws -> URL {
        guard var url = folder ?? root else { throw NoteError("Open a notebook folder first.") }
        let components = path.components(separatedBy: "/")
        guard path.lowercased().hasSuffix(".md"), components.allSatisfy({
            !$0.isEmpty && !$0.hasPrefix(".") && !$0.contains("\\") && !$0.contains(":")
                && !$0.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains)
        }) else {
            throw NoteError("Use a note name or a folder path such as Work/Meeting notes.md.")
        }
        for (index, part) in components.enumerated() {
            let isFolder = index < components.count - 1
            url.appendPathComponent(part, isDirectory: isFolder)
            if (try? files.destinationOfSymbolicLink(atPath: url.path)) != nil {
                throw NoteError("Notes cannot be opened through symbolic links.")
            }
        }
        return url
    }

    func read(_ path: String) throws -> String { try readFile(noteURL(path)) }

    private func readFile(_ url: URL) throws -> String {
        guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
            throw NoteError("This note is not a regular file.")
        }
        let data = try Data(contentsOf: url)
        guard let text = String(data: data, encoding: .utf8) else {
            throw NoteError("This note is not UTF-8 Markdown.")
        }
        return text
    }

    func save(_ path: String, expected: String, text: String) throws {
        let url = try noteURL(path)
        let current = try readFile(url)
        guard current.utf8.elementsEqual(expected.utf8) else {
            throw NoteError("The file changed on disk: \(path). Copy your edits into a new note to preserve both versions.")
        }
        try Data(text.utf8).write(to: url, options: .atomic)
    }

    func saveNew(_ destination: URL, text: String, remember: Bool = true) throws -> [String: Any] {
        let parent = destination.deletingLastPathComponent().resolvingSymlinksInPath()
        let folder = root ?? parent
        let prefix = folder.path == "/" ? "/" : folder.path + "/"
        let parentPath = parent.path
        guard parentPath == folder.path || parentPath.hasPrefix(prefix) else {
            throw NoteError("Choose a location in the current notebook folder.")
        }
        let basename = destination.lastPathComponent
        let filename = destination.pathExtension.lowercased() == "md" ? basename : basename + ".md"
        let relativeFolder = parentPath == folder.path ? "" : String(parentPath.dropFirst(prefix.count)) + "/"
        let path = relativeFolder + filename
        let url = try noteURL(path, in: folder)
        guard !files.fileExists(atPath: url.path) else { throw NoteError("A note already exists at that path.") }
        var paths = try notePaths(in: folder)
        try Data(text.utf8).write(to: url, options: .withoutOverwriting)
        paths.append(path)
        paths.sort { $0.localizedStandardCompare($1) == .orderedAscending }
        if root == nil {
            root = folder
            if remember { defaults.set(folder.path, forKey: key) }
        }
        return ["path": path, "notebook": ["name": folder.lastPathComponent, "files": paths]]
    }

    func search(_ query: String) throws -> [[String: String]] {
        guard let root, !query.isEmpty else { return [] }
        var hits: [[String: String]] = []
        for path in try notePaths(in: root) {
            guard let text = try? read(path), let line = text.split(whereSeparator: \.isNewline).first(where: {
                $0.range(of: query, options: .caseInsensitive) != nil
            }) else { continue }
            hits.append(["path": path, "snippet": String(line.trimmingCharacters(in: .whitespaces).prefix(110))])
            if hits.count == 100 { break }
        }
        return hits
    }
}

final class EditorResources: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let request = task.request
        guard let url = request.url, url.host == "editor", request.httpMethod == "GET" else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let allowed = [
            "/index.html": "text/html",
            "/style.css": "text/css",
            "/editor.js": "text/javascript",
        ]
        guard let mime = allowed[url.path],
              let file = Bundle.main.resourceURL?.appendingPathComponent("web").appendingPathComponent(url.lastPathComponent),
              let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: "utf-8"))
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

@MainActor
final class NotesApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var web: WKWebView!
    private let entry = URL(string: "notes-app://editor/index.html")!
    private let smokeTest = CommandLine.arguments.contains("--smoke-test")
    private var smokeFolder: URL?
    private var smokeSaveRequests = 0
    private var store: NotebookStore!
    private var ready = false
    private var quitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        if smokeTest {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("WENotes-Smoke-\(UUID())", isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
                smokeFolder = directory
                try FileManager.default.createDirectory(at: directory.appendingPathComponent("Work"), withIntermediateDirectories: false)
                try "# Sample\n\nalpha alpha\n".write(to: directory.appendingPathComponent("Sample.md"), atomically: true, encoding: .utf8)
                try "# CRLF\r\n\r\nMyanmar\r\n".write(to: directory.appendingPathComponent("Windows.md"), atomically: true, encoding: .utf8)
            } catch { finishSmoke(error.localizedDescription) }
        }
        store = NotebookStore(restoreLastNotebook: !smokeTest)
        configureMenu()
        let config = WKWebViewConfiguration()
        if smokeTest {
            config.userContentController.addUserScript(WKUserScript(
                source: """
                window.testDiagnostics = [];
                window.addEventListener('error', e => window.testDiagnostics.push(e.message || e.target?.src || e.target?.href), true);
                window.addEventListener('securitypolicyviolation', e => window.testDiagnostics.push(e.violatedDirective + ' ' + e.blockedURI));
                """, injectionTime: .atDocumentStart, forMainFrameOnly: true
            ))
        }
        config.setURLSchemeHandler(EditorResources(), forURLScheme: "notes-app")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "notes")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1160, height: 760),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false
        )
        window.title = "WE Notes"
        window.minSize = NSSize(width: 760, height: 440)
        window.contentView = web
        window.delegate = self
        window.center()
        window.makeKeyAndOrderFront(nil)
        if !smokeTest { NSApp.activate(ignoringOtherApps: true) }
        web.load(URLRequest(url: entry))
    }

    private func configureMenu() {
        let bar = NSMenu()
        let applicationItem = NSMenuItem()
        let applicationMenu = NSMenu()
        applicationMenu.addItem(withTitle: "Quit WE Notes", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        applicationItem.submenu = applicationMenu
        bar.addItem(applicationItem)
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSResponder.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        bar.addItem(editItem)
        NSApp.mainMenu = bar
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard ready else { return .terminateNow }
        guard !quitting else { return .terminateLater }
        quitting = true
        Task { @MainActor in
            let value = try? await web.callAsyncJavaScript("return await window.flushNotes()", arguments: [:], in: nil, contentWorld: .page)
            quitting = false
            if value as? Bool == true {
                NSApp.reply(toApplicationShouldTerminate: true)
            } else {
                NSApp.reply(toApplicationShouldTerminate: false)
                let alert = NSAlert()
                alert.messageText = "WE Notes is still open"
                alert.informativeText = "Save any untitled notes or close their tabs before quitting."
                alert.beginSheetModal(for: self.window, completionHandler: nil)
            }
        }
        return .terminateLater
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url == entry, !ready {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated, ["https", "http"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
        }
    }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler reply: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == entry,
              let body = message.body as? [String: Any], let action = body["action"] as? String else {
            reply(nil, "Invalid request.")
            return
        }
        if action == "choose" {
            if let smokeFolder {
                do { reply(try store.choose(smokeFolder, remember: false), nil) }
                catch { reply(nil, error.localizedDescription) }
                return
            }
            let panel = NSOpenPanel()
            panel.title = "Open Notebook Folder"
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.canCreateDirectories = true
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let folder = panel.url else { reply(NSNull(), nil); return }
                do { reply(try self.store.choose(folder), nil) }
                catch { reply(nil, error.localizedDescription) }
            }
            return
        }
        if action == "saveNew", let name = body["name"] as? String, let text = body["text"] as? String {
            saveNewNote(name: name, text: text, reply: reply)
            return
        }
        if action == "discardDraft", let name = body["name"] as? String {
            if smokeTest { reply(false, nil); return }
            let alert = NSAlert()
            alert.messageText = "Discard changes to \(name)?"
            alert.informativeText = "This note has not been saved."
            alert.addButton(withTitle: "Cancel")
            alert.addButton(withTitle: "Discard")
            alert.beginSheetModal(for: window) { response in
                reply(response == .alertSecondButtonReturn, nil)
            }
            return
        }
        do {
            func string(_ key: String) throws -> String {
                guard let value = body[key] as? String else { throw NoteError("Missing \(key).") }
                return value
            }
            switch action {
            case "startup", "list":
                if action == "startup" { ready = true }
                if let list = try store.list() { reply(list, nil) }
                else { reply(NSNull(), nil) }
            case "read":
                reply(try store.read(string("path")), nil)
            case "save":
                try store.save(string("path"), expected: string("expected"), text: string("text"))
                reply(NSNull(), nil)
            case "search":
                reply(try store.search(string("query")), nil)
            default:
                throw NoteError("Unknown request.")
            }
        } catch { reply(nil, error.localizedDescription) }
    }

    private func saveNewNote(name: String, text: String, reply: @escaping (Any?, String?) -> Void) {
        if let smokeFolder {
            smokeSaveRequests += 1
            let filename: String
            switch smokeSaveRequests {
            case 1: reply(NSNull(), nil); return
            case 2: filename = "First note.md"
            default: filename = "Work/New note.md"
            }
            do { reply(try store.saveNew(smokeFolder.appendingPathComponent(filename), text: text, remember: false), nil) }
            catch { reply(nil, error.localizedDescription) }
            return
        }

        let panel = NSSavePanel()
        panel.title = "Save Note"
        panel.nameFieldStringValue = name + ".md"
        panel.directoryURL = store.root
        panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let destination = panel.url else { reply(NSNull(), nil); return }
            do { reply(try self.store.saveNew(destination, text: text), nil) }
            catch { reply(nil, error.localizedDescription) }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if smokeTest { runSmoke() }
    }

    private func runSmoke() {
        guard let test = Bundle.main.url(forResource: "smoke", withExtension: "js"),
              let script = try? String(contentsOf: test, encoding: .utf8) else {
            finishSmoke("Missing smoke test.")
        }
        Task { @MainActor in
            do {
                _ = try await web.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
                guard try store.read("Sample.md") == "# Sample\n\nမြန်မာ မြန်မာ\n",
                      try store.read("Windows.md") == "# CRLF\r\n\r\nMyanmar\r\n",
                      try store.read("Work/New note.md") == "Nested draft",
                      try store.read("First note.md") == "# Start here" else {
                    throw NoteError("Unexpected Markdown file contents.")
                }
                finishSmoke(nil)
            } catch { finishSmoke(String(describing: error)) }
        }
    }

    private func finishSmoke(_ error: String?) -> Never {
        if let smokeFolder { try? FileManager.default.removeItem(at: smokeFolder) }
        if let error {
            FileHandle.standardError.write(Data("Smoke test failed: \(error)\n".utf8))
            exit(1)
        }
        print("Smoke test passed: compact layout, sidebar and preview toggles, write before saving, cancel first save, multi-cursor, Burmese text, preview, shortcuts, autosave, folder notes, search, and conflict protection")
        exit(0)
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = NotesApp()
    app.setActivationPolicy(.regular)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
