import AppKit
import PDFKit
import UniformTypeIdentifiers
import WebKit

struct NoteError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

enum TextEncoding: String, CaseIterable {
    case utf8
    case utf8BOM = "utf8-bom"
    case utf16LE = "utf16-le"
    case utf16BE = "utf16-be"

    var title: String {
        switch self {
        case .utf8: "UTF-8"
        case .utf8BOM: "UTF-8 with BOM"
        case .utf16LE: "UTF-16 Little Endian"
        case .utf16BE: "UTF-16 Big Endian"
        }
    }

    var encoding: String.Encoding {
        switch self {
        case .utf8, .utf8BOM: .utf8
        case .utf16LE: .utf16LittleEndian
        case .utf16BE: .utf16BigEndian
        }
    }

    var bom: [UInt8] {
        switch self {
        case .utf8: []
        case .utf8BOM: [0xEF, 0xBB, 0xBF]
        case .utf16LE: [0xFF, 0xFE]
        case .utf16BE: [0xFE, 0xFF]
        }
    }

    func encode(_ text: String) throws -> Data {
        guard let data = text.data(using: encoding) else { throw NoteError("Could not encode the text.") }
        return Data(bom) + data
    }
}

@MainActor
private final class SaveOptions: NSObject {
    private weak var panel: NSSavePanel?
    let formats = NSPopUpButton(frame: .zero, pullsDown: false)
    let encodings = NSPopUpButton(frame: .zero, pullsDown: false)
    private let extensions: [String]
    private let labels = [
        "md": "Markdown", "txt": "Plain Text", "csv": "CSV", "tsv": "Tab-separated Text",
        "json": "JSON", "html": "HTML Source", "py": "Python", "js": "JavaScript",
        "ts": "TypeScript", "cs": "C#", "cpp": "C++", "swift": "Swift", "sh": "Shell Script"
    ]

    init(panel: NSSavePanel, encoding: TextEncoding) {
        self.panel = panel
        let common = ["md", "txt", "csv", "tsv", "json", "html", "py", "js", "ts", "cs", "cpp", "swift"]
        extensions = common + NotebookStore.textExtensions.subtracting(common).sorted()
        super.init()
        formats.addItem(withTitle: "From filename (default .md)")
        for ext in extensions {
            formats.addItem(withTitle: "\(labels[ext] ?? ext.uppercased()) (.\(ext))")
        }
        formats.target = self
        formats.action = #selector(changeFormat)
        encodings.addItems(withTitles: TextEncoding.allCases.map(\.title))
        encodings.selectItem(withTitle: encoding.title)
        // Keep a stable accessory size while the remote save panel updates its layout.
        let accessory = NSView(frame: NSRect(x: 0, y: 0, width: 375, height: 72))
        for (title, control, y) in [("File format:", formats, 39), ("Text encoding:", encodings, 7)] {
            let label = NSTextField(labelWithString: title)
            label.alignment = .right
            label.frame = NSRect(x: 0, y: y + 4, width: 110, height: 20)
            control.frame = NSRect(x: 116, y: y, width: 250, height: 26)
            accessory.addSubview(label)
            accessory.addSubview(control)
        }
        panel.accessoryView = accessory
        panel.isExtensionHidden = false
        panel.canSelectHiddenExtension = false
    }

    var encoding: TextEncoding { TextEncoding.allCases[encodings.indexOfSelectedItem] }

    func filename(_ name: String) -> String {
        let index = formats.indexOfSelectedItem
        guard index > 0 else { return name }
        let ext = extensions[index - 1]
        let old = (name as NSString).pathExtension.lowercased()
        if old == ext { return name }
        let stem = NotebookStore.textExtensions.contains(old) ? (name as NSString).deletingPathExtension : name
        return stem + "." + ext
    }

    @objc func changeFormat() {
        guard let panel else { return }
        panel.nameFieldStringValue = filename(panel.nameFieldStringValue)
    }
}

final class NotebookStore {
    private let files = FileManager.default
    private let defaults = UserDefaults.standard
    private let key = "NotebookFolder"
    private(set) var root: URL? {
        didSet { if root != oldValue { onRootChange?(root) } }
    }
    var onRootChange: ((URL?) -> Void)?
    private var openedFiles: [String: URL] = [:]
    fileprivate static let textExtensions: Set<String> = [
        "md", "markdown", "txt", "text", "log", "csv", "tsv", "json", "jsonl", "yaml", "yml",
        "toml", "ini", "conf", "cfg", "xml", "html", "htm", "css", "js", "jsx", "mjs", "ts", "tsx",
        "py", "sql", "sh", "bash", "zsh", "ps1", "c", "h", "cpp", "hpp", "cs", "java", "swift",
        "rs", "go", "rb", "php", "kt", "vue", "svelte", "scss", "less", "r", "lua", "rst"
    ]


    init(restoreLastNotebook: Bool) {
        persistentSidebar = restoreLastNotebook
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
        var folders: [String] = []
        let paths = try Self.notePaths(in: root) { folders.append($0) }
        return ["name": root.lastPathComponent, "files": paths, "folders": folders.sorted(), "sidebar": metadata(root)]
    }

    private var temporarySidebar: [String: [String: [String]]] = [:]
    private let persistentSidebar: Bool

    private func metadata(_ root: URL) -> [String: [String]] {
        if !persistentSidebar { return temporarySidebar[root.path] ?? [:] }
        return defaults.dictionary(forKey: "sidebar:" + root.path) as? [String: [String]] ?? [:]
    }

    func manage(_ operation: String, path: String, target: String, expected: String?) throws {
        guard let root else { throw NoteError("Open a notebook first.") }
        guard ["folder", "move", "copy", "trash", "pin", "recent", "forgetRecent"].contains(operation) else {
            throw NoteError("Unsupported operation.")
        }
        if operation == "folder" {
            try files.createDirectory(at: noteURL(target), withIntermediateDirectories: false)
            return
        }
        var info = metadata(root)
        if operation == "forgetRecent" {
            info["recent"] = (info["recent"] ?? []).filter { $0 != path }
        } else {
            try manageFile(operation, path: path, target: target, expected: expected, info: &info)
        }
        if persistentSidebar { defaults.set(info, forKey: "sidebar:" + root.path) }
        else { temporarySidebar[root.path] = info }
    }

    private func manageFile(_ operation: String, path: String, target: String,
                            expected: String?, info: inout [String: [String]]) throws {
        let source = try noteURL(path)
        guard Self.textExtensions.contains(source.pathExtension.lowercased()),
              try source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
            throw NoteError("Select a notebook text file.")
        }
        if operation == "pin" {
            var pins = info["pins"] ?? []
            if pins.contains(path) { pins.removeAll { $0 == path } } else { pins.append(path) }
            info["pins"] = pins
        } else if operation == "recent" {
            info["recent"] = [path] + Array((info["recent"] ?? []).filter { $0 != path }.prefix(9))
        } else {
            if let expected, try !read(path).utf8.elementsEqual(expected.utf8) {
                throw NoteError("File changed on disk. Reload it or use Save As first.")
            }
            if operation == "trash" {
                try files.trashItem(at: source, resultingItemURL: nil)
            } else {
                let destination = try noteURL(target)
                guard Self.textExtensions.contains(destination.pathExtension.lowercased()),
                      !files.fileExists(atPath: destination.path) else {
                    throw NoteError("Choose an unused name with a supported text extension.")
                }
                if operation == "copy" {
                    try files.copyItem(at: source, to: destination)
                    return
                }
                try files.moveItem(at: source, to: destination)
                do { try recovery.relocate(source, to: destination) }
                catch {
                    try files.moveItem(at: destination, to: source)
                    throw error
                }
            }
            for key in ["pins", "recent"] {
                info[key] = (info[key] ?? []).compactMap { $0 == path ? (operation == "trash" ? nil : target) : $0 }
            }
        }
    }

    private static func notePaths(in root: URL, folder: (String) -> Void = { _ in }) throws -> [String] {
        let files = FileManager.default
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey, .isDirectoryKey, .isPackageKey]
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
            if values?.isDirectory == true, values?.isPackage != true {
                let resolved = url.resolvingSymlinksInPath().path
                if resolved.hasPrefix(prefix) { folder(String(resolved.dropFirst(prefix.count))) }
            }
            if values?.isRegularFile == true, Self.textExtensions.contains(url.pathExtension.lowercased()) {
                let resolved = url.resolvingSymlinksInPath().path
                if resolved.hasPrefix(prefix) { results.append(String(resolved.dropFirst(prefix.count))) }
            }
        }
        return results.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }

    private func noteURL(_ path: String, in folder: URL? = nil) throws -> URL {
        guard var url = folder ?? root else { throw NoteError("Open a notebook folder first.") }
        let components = path.components(separatedBy: "/")
        guard components.allSatisfy({
            !$0.isEmpty && !$0.hasPrefix(".") && !$0.contains("\\") && !$0.contains(":")
                && !$0.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains)
        }) else {
            throw NoteError("This filename is not supported.")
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

    var recovery: Recovery!
    func documentURL(_ path: String) throws -> URL {
        if let url = openedFiles[path] { return url }
        return try noteURL(path)
    }

    private func documentKey(_ url: URL, folder: URL?) throws -> String {
        if let folder {
            let prefix = folder.path == "/" ? "/" : folder.path + "/"
            if url.path.hasPrefix(prefix) {
                let relative = String(url.path.dropFirst(prefix.count))
                if let verified = try? noteURL(relative, in: folder), verified.path == url.path {
                    return relative
                }
            }
        }
        let key = "file:" + url.path
        openedFiles[key] = url
        return key
    }

    func openFile(_ location: URL) throws -> [String: String] {
        let url = location.resolvingSymlinksInPath()
        let text = try Self.readFile(url).text
        let path = try documentKey(url, folder: root)
        return ["path": path, "text": text]
    }

    func read(_ path: String) throws -> String { try Self.readFile(documentURL(path)).text }

    private static func readFile(_ url: URL) throws -> (text: String, format: TextEncoding) {
        let files = FileManager.default
        guard try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .isDirectoryKey, .isPackageKey]).isRegularFile == true,
              (try? files.destinationOfSymbolicLink(atPath: url.path)) == nil,
              url.path == url.resolvingSymlinksInPath().path else {
            throw NoteError("This file is unavailable or its location has changed.")
        }
        if let type = UTType(filenameExtension: url.pathExtension),
           [.pdf, .image, .audiovisualContent, .archive, .spreadsheet, .presentation, .rtf].contains(where: { type.conforms(to: $0) }) {
            throw NoteError("WE Notes opens text and source files. This file needs a document or media viewer.")
        }
        let data = try Data(contentsOf: url)
        let format = TextEncoding.allCases.first { !$0.bom.isEmpty && data.starts(with: $0.bom) } ?? .utf8
        guard let text = String(data: data.dropFirst(format.bom.count), encoding: format.encoding),
              !text.unicodeScalars.contains(where: {
                  $0.value < 32 && ![9, 10, 12, 13].contains($0.value)
              }) else {
            throw NoteError("This file is not UTF-8 or UTF-16 text.")
        }
        return (text, format)
    }

    func save(_ path: String, expected: String, text: String, format: TextEncoding? = nil) throws {
        let url = try documentURL(path)
        let current = try Self.readFile(url)
        guard current.text.utf8.elementsEqual(expected.utf8) else {
            throw NoteError("The file changed on disk: \(url.lastPathComponent). Use Save As to keep both versions.")
        }
        let data = try (format ?? current.format).encode(text)
        if !text.utf8.elementsEqual(current.text.utf8) {
            try recovery.record(url, text: current.text)
            guard try Self.readFile(url).text.utf8.elementsEqual(expected.utf8) else {
                throw NoteError("File changed while saving. Use Save As.")
            }
        }
        try data.write(to: url, options: .atomic)
    }

    func saveNew(_ destination: URL, text: String, format: TextEncoding = .utf8, remember: Bool = true) throws -> [String: Any] {
        let parent = destination.deletingLastPathComponent().resolvingSymlinksInPath()
        let basename = destination.lastPathComponent
        let filename = destination.pathExtension.isEmpty && !basename.hasPrefix(".") ? basename + ".md" : basename
        let url = parent.appendingPathComponent(filename)
        guard !files.fileExists(atPath: url.path) else { throw NoteError("A file already exists at that path. Choose a new name.") }
        if let type = UTType(filenameExtension: url.pathExtension),
           [.pdf, .image, .audiovisualContent, .archive, .spreadsheet, .presentation, .rtf].contains(where: { type.conforms(to: $0) }) {
            throw NoteError("Choose a filename for a text or source file.")
        }
        let folder = root ?? parent
        var folders: [String] = []
        var paths = try Self.notePaths(in: folder) { folders.append($0) }
        try format.encode(text).write(to: url, options: .withoutOverwriting)
        let path = try documentKey(url, folder: folder)
        if !path.hasPrefix("file:"), Self.textExtensions.contains(url.pathExtension.lowercased()) {
            paths.append(path)
            paths.sort { $0.localizedStandardCompare($1) == .orderedAscending }
        }
        if root == nil {
            root = folder
            if remember { defaults.set(folder.path, forKey: key) }
        }
        return ["path": path, "notebook": ["name": folder.lastPathComponent, "files": paths, "folders": folders.sorted(), "sidebar": metadata(folder)]]
    }

    /// Creates an empty Markdown note inside the notebook, adding any missing folders.
    /// Used when a wiki link points to a note that does not exist yet.
    func createNote(_ path: String, text: String) throws {
        guard root != nil else { throw NoteError("Open a notebook first.") }
        guard path.lowercased().hasSuffix(".md") else { throw NoteError("Linked notes must be Markdown files.") }
        let url = try noteURL(path)
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard !files.fileExists(atPath: url.path) else { throw NoteError("A note already exists at \(path).") }
        try Data(text.utf8).write(to: url, options: .withoutOverwriting)
    }

    static let imageTypes = [
        "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif",
        "webp": "image/webp", "heic": "image/heic", "bmp": "image/bmp", "tif": "image/tiff", "tiff": "image/tiff",
    ]
    static let imageLimit = 20_000_000

    /// A notebook image as a `data:` URL, so the preview can show it without loosening the page's CSP.
    func imageDataURL(_ path: String) throws -> String {
        let url = try noteURL(path)
        guard let mime = Self.imageTypes[url.pathExtension.lowercased()] else { throw NoteError("Not a supported image.") }
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true, url.path == url.resolvingSymlinksInPath().path else {
            throw NoteError("Image not found: \(path)")
        }
        guard (values.fileSize ?? 0) <= Self.imageLimit else { throw NoteError("Images over 20 MB are not shown.") }
        return "data:\(mime);base64," + (try Data(contentsOf: url)).base64EncodedString()
    }

    /// Saves pasted or dropped image bytes under `attachments/` and returns the new notebook path.
    func saveImage(_ base64: String, type: String) throws -> String {
        guard root != nil else { throw NoteError("Open a notebook first.") }
        let ext = ["image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
                   "image/heic": "heic", "image/bmp": "bmp", "image/tiff": "tiff"][type.lowercased()]
        guard let ext, let data = Data(base64Encoded: base64), !data.isEmpty, data.count <= Self.imageLimit,
              NSImage(data: data) != nil else {
            throw NoteError("Only PNG, JPEG, GIF, WebP, HEIC, BMP or TIFF images up to 20 MB can be added.")
        }
        let stamp = DateFormatter()
        stamp.locale = Locale(identifier: "en_US_POSIX")
        stamp.dateFormat = "yyyyMMdd-HHmmss"
        let base = "Pasted image " + stamp.string(from: Date())
        for attempt in 1...100 {
            let path = "attachments/" + base + (attempt == 1 ? "" : " \(attempt)") + "." + ext
            let url = try noteURL(path)
            if files.fileExists(atPath: url.path) { continue }
            try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url, options: .withoutOverwriting)
            return path
        }
        throw NoteError("Could not choose a name for the image.")
    }

    /// Every line that contains `[[` in the notebook's Markdown notes, for backlinks.
    /// Safe to call off the main thread.
    static func wikiLinkLines(in root: URL) throws -> [[String: Any]] {
        var lines: [[String: Any]] = []
        for path in try notePaths(in: root) where ["md", "markdown", "mkd", "mdx"].contains((path as NSString).pathExtension.lowercased()) {
            autoreleasepool {
                guard let text = try? readFile(root.appendingPathComponent(path, isDirectory: false)).text,
                      text.contains("[[") else { return }
                for (index, line) in text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).enumerated()
                    where line.contains("[[") {
                    lines.append(["path": path, "line": index + 1, "text": String(line.prefix(2000))])
                }
            }
        }
        return lines
    }

    /// Searches file contents. Safe to call off the main thread: it only touches
    /// the given folder and stops early once `isCancelled` returns true.
    static func search(_ query: String, in root: URL, isCancelled: () -> Bool) throws -> [[String: String]] {
        guard !query.isEmpty else { return [] }
        var hits: [[String: String]] = []
        for path in try notePaths(in: root) {
            if isCancelled() { return [] }
            let snippet: String? = autoreleasepool {
                guard let text = try? readFile(root.appendingPathComponent(path, isDirectory: false)).text,
                      let line = text.split(whereSeparator: \.isNewline).first(where: {
                          $0.range(of: query, options: .caseInsensitive) != nil
                      }) else { return nil }
                return String(line.trimmingCharacters(in: .whitespaces).prefix(110))
            }
            guard let snippet else { continue }
            hits.append(["path": path, "snippet": snippet])
            if hits.count == 100 { break }
        }
        return hits
    }
}

/// Watches a folder tree with FSEvents and calls `onChange` on the main queue,
/// at most a few times per second, whenever anything inside it changes.
final class FolderWatcher {
    private var stream: FSEventStreamRef?
    private var path: String?
    private let onChange: () -> Void

    init(onChange: @escaping () -> Void) { self.onChange = onChange }

    func watch(_ folder: URL?) {
        guard folder?.path != path else { return }
        stop()
        guard let folder else { return }
        var context = FSEventStreamContext(
            version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil, copyDescription: nil
        )
        let callback: FSEventStreamCallback = { _, info, _, _, _, _ in
            guard let info else { return }
            Unmanaged<FolderWatcher>.fromOpaque(info).takeUnretainedValue().onChange()
        }
        guard let stream = FSEventStreamCreate(
            nil, callback, &context, [folder.path] as CFArray,
            FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.25,
            FSEventStreamCreateFlags(kFSEventStreamCreateFlagNoDefer | kFSEventStreamCreateFlagWatchRoot)
        ) else { return }
        FSEventStreamSetDispatchQueue(stream, .main)
        guard FSEventStreamStart(stream) else {
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
            return
        }
        self.stream = stream
        path = folder.path
    }

    func stop() {
        if let stream {
            FSEventStreamStop(stream)
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
        }
        stream = nil
        path = nil
    }

    deinit { stop() }
}

/// Lets a newer search request cancel an older one that is still running.
final class SearchGeneration: @unchecked Sendable {
    private let lock = NSLock()
    private var current = 0

    func next() -> Int {
        lock.lock(); defer { lock.unlock() }
        current += 1
        return current
    }

    func isCurrent(_ value: Int) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return current == value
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
final class NotesApp: NSObject, NSApplicationDelegate, NSWindowDelegate, NSOpenSavePanelDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var pdfWindows: [URL: NSWindow] = [:]
    private var web: WKWebView!
    private let entry = URL(string: "notes-app://editor/index.html")!
    private var chatTask: Task<Void, Never>?
    private let smokeTest = CommandLine.arguments.contains("--smoke-test")
    private var smokeFolder: URL?
    private var smokeSaveRequests = 0
    private var smokeOpenRequests = 0
    private var store: NotebookStore!
    private var minimapMenuItem: NSMenuItem?
    private var ready = false
    private var quitting = false
    private var discardOnQuit = false
    private lazy var watcher = FolderWatcher { [weak self] in
        MainActor.assumeIsolated { self?.notifyDiskChanged() }
    }
    private let searchGeneration = SearchGeneration()
    private let searchQueue = DispatchQueue(label: "WENotes.search", qos: .userInitiated)

    func applicationDidFinishLaunching(_ notification: Notification) {
        if smokeTest {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("WENotes-Smoke-\(UUID())", isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
                smokeFolder = directory
                let notebook = directory.appendingPathComponent("Notebook", isDirectory: true)
                try FileManager.default.createDirectory(at: notebook.appendingPathComponent("Work"), withIntermediateDirectories: true)
                try "# Sample\n\nalpha alpha\n".write(to: notebook.appendingPathComponent("Sample.md"), atomically: true, encoding: .utf8)
                try "# CRLF\r\n\r\nMyanmar\r\n".write(to: notebook.appendingPathComponent("Windows.md"), atomically: true, encoding: .utf8)
                try (Data([0xEF, 0xBB, 0xBF]) + Data("{\"enabled\":true}\r\n".utf8)).write(to: directory.appendingPathComponent("Settings.json"))
                try "item,amount\nA,2\n".write(to: directory.appendingPathComponent("Table.csv"), atomically: true, encoding: .utf8)
                try "%PDF-1.4".write(to: directory.appendingPathComponent("File.pdf"), atomically: true, encoding: .utf8)
                try NoteExport(title: "PDF preview", text: "Sample page", rows: []).data("pdf")
                    .write(to: directory.appendingPathComponent("Preview.pdf"))
                let python = "print('hello')\r\n".data(using: .utf16LittleEndian)!
                try (Data([0xFF, 0xFE]) + python).write(to: directory.appendingPathComponent("Demo.py"))
            } catch { finishSmoke(error.localizedDescription) }
        }
        store = NotebookStore(restoreLastNotebook: !smokeTest)
        let base = smokeFolder ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        store.recovery = Recovery(directory: base.appendingPathComponent("WE Notes/Recovery"))
        store.onRootChange = { [weak self] folder in
            MainActor.assumeIsolated { self?.watcher.watch(folder) }
        }
        watcher.watch(store.root)
        configureMenu()
        let config = WKWebViewConfiguration()
        if smokeTest {
            if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }
            config.userContentController.addUserScript(WKUserScript(
                source: """
                window.testDiagnostics = [];
                // A locked display can stop WebKit frame delivery. Keep real frames
                // when available and run each pending smoke callback at most once.
                (() => {
                    const request = window.requestAnimationFrame.bind(window);
                    const cancel = window.cancelAnimationFrame.bind(window);
                    const pending = new Map();
                    window.cancelAnimationFrame = id => {
                        clearTimeout(pending.get(id));
                        pending.delete(id);
                        cancel(id);
                    };
                    window.requestAnimationFrame = callback => {
                        const run = time => {
                            if (!pending.has(id)) return;
                            window.cancelAnimationFrame(id);
                            callback(time);
                        };
                        const id = request(run);
                        pending.set(id, setTimeout(() => run(performance.now()), 50));
                        return id;
                    };
                })();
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
        func menu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            let submenu = NSMenu(title: title)
            item.submenu = submenu
            bar.addItem(item)
            return submenu
        }
        func command(_ menu: NSMenu, _ title: String, _ name: String, _ key: String = "", modifiers: NSEvent.ModifierFlags = .command) {
            let item = NSMenuItem(title: title, action: #selector(runEditorCommand(_:)), keyEquivalent: key)
            item.target = self
            item.representedObject = name
            item.keyEquivalentModifierMask = modifiers
            menu.addItem(item)
        }

        func submenu(_ parent: NSMenu, _ title: String) -> NSMenu {
            let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let child = NSMenu(title: title)
            item.submenu = child
            parent.addItem(item)
            return child
        }

        let applicationMenu = menu("WE Notes")
        applicationMenu.addItem(withTitle: "About WE Notes", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        applicationMenu.addItem(.separator())
        applicationMenu.addItem(withTitle: "Hide WE Notes", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        applicationMenu.addItem(withTitle: "Quit WE Notes", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = menu("File")
        command(file, "New Note", "new", "n")
        command(file, "Open Files…", "openFiles", "o")
        command(file, "Open Notebook Folder…", "openNotebook", "o", modifiers: [.command, .shift])
        file.addItem(.separator())
        command(file, "Version History…", "history", "")
        command(file, "Save", "save", "s")
        command(file, "Save As…", "saveAs", "s", modifiers: [.command, .shift])
        command(file, "Save All", "saveAll", "s", modifiers: [.command, .option])
        let encodings = submenu(file, "Save with Encoding")
        for encoding in TextEncoding.allCases {
            command(encodings, encoding.title, "encoding-\(encoding.rawValue)")
        }
        file.addItem(.separator())
        let exports = submenu(file, "Export")
        command(exports, "PDF…", "pdf")
        command(exports, "Word (.docx)…", "docx")
        command(exports, "Excel (.xlsx)…", "xlsx")
        command(file, "Print Preview…", "print", "p", modifiers: [.command, .option])
        file.addItem(.separator())
        command(file, "Close Tab", "close", "w")
        command(file, "Reload File from Disk…", "reload")

        let edit = menu("Edit")
        command(edit, "Undo", "undo", "z")
        command(edit, "Redo", "redo", "z", modifiers: [.command, .shift])
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(.separator())
        command(edit, "Duplicate Line", "duplicateLine")
        command(edit, "Move Line Up", "moveLineUp")
        command(edit, "Move Line Down", "moveLineDown")
        command(edit, "Toggle Comment", "toggleComment", "/")
        edit.addItem(.separator())
        command(edit, "Wrap Paragraph at 80 Columns", "wrapParagraph")
        let convert = submenu(edit, "Convert Case")
        command(convert, "Uppercase", "uppercase")
        command(convert, "Lowercase", "lowercase")
        command(convert, "Title Case", "titlecase")

        let selection = menu("Selection")
        selection.addItem(withTitle: "Select All", action: #selector(NSResponder.selectAll(_:)), keyEquivalent: "a")
        command(selection, "Select Line", "selectLine", "l")
        command(selection, "Add Next Match", "selectNext", "d")
        command(selection, "Select All Matches", "selectMatches", "l", modifiers: [.command, .shift])

        let find = menu("Find")
        command(find, "Find and Replace…", "find", "f")
        command(find, "Find Next", "findNext")
        command(find, "Find Previous", "findPrevious")
        command(find, "Find in Notebook…", "findFiles", "f", modifiers: [.command, .shift])

        command(find, "Replace in Notebook…", "batch")
        let viewMenu = menu("View")
        command(viewMenu, "Editor Settings…", "settings", ",")
        command(viewMenu, "Toggle Split Editor", "split")
        command(viewMenu, "Compare Open Tabs…", "compare")
        command(viewMenu, "Fold All", "fold")
        command(viewMenu, "Unfold All", "unfold")
        viewMenu.addItem(.separator())
        command(viewMenu, "Toggle Notebook Sidebar", "sidebar", "\\")
        command(viewMenu, "Toggle Preview", "preview", "v", modifiers: [.command, .shift])
        command(viewMenu, "Show Minimap", "minimap")
        minimapMenuItem = viewMenu.items.last
        command(viewMenu, "Choose Syntax…", "syntax")
        command(viewMenu, "Show Backlinks…", "backlinks", "b", modifiers: [.command, .shift])
        command(viewMenu, "Toggle Word Wrap", "wrap")
        command(viewMenu, "Go to Heading…", "outline")
        viewMenu.addItem(.separator())
        command(viewMenu, "Bigger Text", "zoomIn", "+")
        // ⌘= is the same key without Shift.
        command(viewMenu, "Bigger Text", "zoomIn", "=")
        viewMenu.items.last?.isHidden = true
        viewMenu.items.last?.allowsKeyEquivalentWhenHidden = true
        command(viewMenu, "Smaller Text", "zoomOut", "-")
        command(viewMenu, "Actual Text Size", "zoomReset", "0")
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        viewMenu.items.last?.keyEquivalentModifierMask = [.command, .control]

        let go = menu("Go")
        command(go, "Quick Open…", "quickOpen", "p")
        command(go, "Go to Line…", "goToLine", "g")
        command(go, "Previous Tab", "previousTab", "[", modifiers: [.command, .shift])
        command(go, "Next Tab", "nextTab", "]", modifiers: [.command, .shift])

        let tools = menu("Tools")
        command(tools, "AI Assistant", "assistant", "a", modifiers: [.command, .option])
        command(tools, "Explain with Local AI", "explainCode")
        command(tools, "Command Palette…", "palette", "p", modifiers: [.command, .shift])
        let notebook = menu("Notebook")
        command(notebook, "Open Folder…", "openNotebook")
        command(notebook, "Refresh Files", "refresh")

        let windowMenu = menu("Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        let help = menu("Help")
        let guide = help.addItem(withTitle: "WE Notes Guide", action: #selector(openGuide), keyEquivalent: "")
        guide.target = self
        NSApp.mainMenu = bar
        NSApp.windowsMenu = windowMenu
        NSApp.helpMenu = help
    }

    @objc private func runEditorCommand(_ item: NSMenuItem) {
        guard ready, window.attachedSheet == nil, let command = item.representedObject as? String else { return }
        Task { @MainActor in
            _ = try? await web.callAsyncJavaScript(
                "window.runMenuCommand(command)", arguments: ["command": command], in: nil, contentWorld: .page
            )
        }
    }

    @objc private func openGuide() {
        NSWorkspace.shared.open(URL(string: "https://github.com/Jeffreythaw/personal-notes#readme")!)
    }

    /// Asks the editor to compare open tabs and the file list with what is on disk.
    private func notifyDiskChanged() {
        guard ready else { return }
        web.evaluateJavaScript("window.diskChanged?.()", completionHandler: nil)
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        notifyDiskChanged()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard sender === window else { return true }
        NSApp.terminate(nil)
        return false
    }

    func windowWillClose(_ notification: Notification) {
        guard let closed = notification.object as? NSWindow,
              let url = pdfWindows.first(where: { $0.value === closed })?.key else { return }
        pdfWindows.removeValue(forKey: url)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard ready, !discardOnQuit else { return .terminateNow }
        guard !quitting else { return .terminateLater }
        quitting = true
        Task { @MainActor in
            let value = try? await web.callAsyncJavaScript("return await window.flushNotes()", arguments: [:], in: nil, contentWorld: .page)
            quitting = false
            if value as? Bool == true {
                NSApp.reply(toApplicationShouldTerminate: true)
            } else {
                NSApp.reply(toApplicationShouldTerminate: false)
                confirmDiscardAndQuit()
            }
        }
        return .terminateLater
    }

    /// Shown when some notes could not be saved: an untitled note, or a file that changed on disk.
    /// The default button keeps the app open so the user can save or copy their edits first.
    private func confirmDiscardAndQuit() {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "Some changes are not saved"
        alert.informativeText = "Save untitled notes with ⌘S, or use Save As for a file that changed on disk. Keep Drafts reopens edits as separate tabs next time. Quit Without Saving clears this session."
        alert.addButton(withTitle: "Keep Editing")
        alert.addButton(withTitle: "Keep Drafts & Quit")
        let quit = alert.addButton(withTitle: "Quit Without Saving")
        quit.hasDestructiveAction = true
        alert.beginSheetModal(for: window) { response in
            if response == .alertSecondButtonReturn {
                Task { @MainActor in
                    do {
                        _ = try await self.web.callAsyncJavaScript("await window.keepDrafts()", arguments: [:], in: nil, contentWorld: .page)
                        self.discardOnQuit = true
                        NSApp.terminate(nil)
                    } catch { NSApp.presentError(error) }
                }
                return
            }
            guard response == .alertThirdButtonReturn else { return }
            do { try self.store.recovery.discard() }
            catch { NSApp.presentError(error); return }
            self.discardOnQuit = true
            NSApp.terminate(nil)
        }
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
        if action == "openFiles" {
            openFiles(reply)
            return
        }
        if smokeTest, action == "testPDFPreview" {
            let preview = pdfWindows.values.first
            let pageCount = (preview?.contentView as? PDFView)?.document?.pageCount ?? 0
            preview?.close()
            reply(pageCount > 0 && pdfWindows.isEmpty, nil)
            return
        }
        if smokeTest, action == "testMinimapMenuTitle" {
            reply(minimapMenuItem?.title, nil)
            return
        }
        if smokeTest, action == "testMenu", let name = body["name"] as? String {
            func find(in menu: NSMenu) -> NSMenuItem? {
                for item in menu.items {
                    if item.representedObject as? String == name { return item }
                    if let child = item.submenu, let item = find(in: child) { return item }
                }
                return nil
            }
            let item = NSApp.mainMenu.flatMap { find(in: $0) }
            if let item, let action = item.action {
                reply(NSApp.sendAction(action, to: item.target, from: item), nil)
            } else {
                reply(nil, "Missing menu action: \(name)")
            }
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
            panel.message = "Choose a notebook folder, a text file, or a PDF to preview."
            panel.delegate = self
            panel.prompt = "Open"
            panel.canChooseDirectories = true
            panel.canChooseFiles = true
            panel.canCreateDirectories = true
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let picked = panel.url else { reply(NSNull(), nil); return }
                do {
                    if Self.isPDF(picked) {
                        try self.openPDF(picked)
                        reply(NSNull(), nil)
                    } else {
                        reply(try self.openNotebook(picked), nil)
                    }
                }
                catch { reply(nil, error.localizedDescription) }
            }
            return
        }
        if action == "export", let kind = body["kind"] as? String,
           let title = body["title"] as? String, let text = body["text"] as? String {
            let note = NoteExport(title: title, text: text, rows: body["rows"] as? [[String]] ?? [])
            if smokeTest {
                do { reply(try !note.data(kind).isEmpty, nil) }
                catch { reply(nil, error.localizedDescription) }
            } else { note.present(kind, window: window, reply: reply) }
            return
        }
        func requestedEncoding() throws -> TextEncoding? {
            guard let value = body["encoding"] else { return nil }
            guard let name = value as? String, let encoding = TextEncoding(rawValue: name) else {
                throw NoteError("Unsupported text encoding.")
            }
            return encoding
        }
        if action == "saveNew", let name = body["name"] as? String, let text = body["text"] as? String {
            do { saveNewNote(name: name, text: text, format: try requestedEncoding() ?? .utf8, reply: reply) }
            catch { reply(nil, error.localizedDescription) }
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
            case "appearance":
                let key = "editorAppearance"
                if !smokeTest, let options = body["options"] as? [String: String] {
                    UserDefaults.standard.set(options, forKey: key)
                }
                reply(smokeTest ? [:] : UserDefaults.standard.dictionary(forKey: key) ?? [:], nil)
            case "manage":
                try store.manage(string("operation"), path: string("path"), target: string("target"), expected: body["expected"] as? String)
                reply(NSNull(), nil)
            case "snapshot":
                guard !discardOnQuit, let state = body["state"] as? [String: Any] else { reply(NSNull(), nil); return }
                try store.recovery.snapshot(state, resolve: store.documentURL)
                reply(NSNull(), nil)
            case "restore":
                if let state = try store.recovery.restore(open: store.openFile) { reply(state, nil) }
                else { reply(NSNull(), nil) }
            case "history":
                reply(try store.recovery.versions(store.documentURL(string("path"))), nil)
            case "startup", "list":
                if action == "startup" { ready = true }
                if let list = try store.list() { reply(list, nil) }
                else { reply(NSNull(), nil) }
            case "minimapState":
                guard let visible = body["visible"] as? Bool else { throw NoteError("Missing minimap visibility.") }
                minimapMenuItem?.title = visible ? "Hide Minimap" : "Show Minimap"
                reply(NSNull(), nil)
            case "geminiKey":
                if smokeTest { reply(false, nil); return }
                Gemini.configure(window, reply: reply)
            case "googleLogin":
                if smokeTest { reply(true, nil); return }
                Task { @MainActor in
                    do { reply(try await GoogleLogin.manage(), nil) }
                    catch { reply(nil, error.localizedDescription) }
                }
            case "geminiModels":
                let google = body["provider"] as? String == "google"
                if smokeTest { reply(["gemini-test"], nil); return }
                Task { @MainActor in
                    do { reply(try await Gemini.models(google: google), nil) }
                    catch { reply(nil, error.localizedDescription) }
                }
            case "models":
                if smokeTest && !CommandLine.arguments.contains("--live-chat") { reply(["test-local"], nil); return }
                Task { @MainActor in
                    do { reply(try await LocalAI().models(), nil) }
                    catch { reply(nil, error.localizedDescription) }
                }
            case "stopChat":
                chatTask?.cancel()
                reply(NSNull(), nil)
            case "chat":
                let model = try string("model"), source = try string("source"), question = try string("question")
                let google = body["provider"] as? String == "google"
                let cloud = google || body["provider"] as? String == "gemini"
                let id = try string("id")
                let history = body["history"] as? [[String:String]] ?? []
                chatTask?.cancel()
                chatTask = Task { @MainActor [self] in
                    do {
                        let emit: @MainActor (String) async throws -> Void = { [weak self] text in
                            try Task.checkCancellation()
                            _ = try await self?.web.callAsyncJavaScript("window.chatChunk(id, text)",
                                arguments: ["id": id, "text": text], in: nil, contentWorld: .page)
                        }
                        if cloud && self.smokeTest {
                            guard history.isEmpty else { throw NoteError("Local history leaked") }
                            try await emit(Gemini.chunk(#"data: {"candidates":[{"content":{"parts":[{"text":"Gemini test"}]},"finishReason":"STOP"}]}"#))
                        } else if cloud {
                            try await Gemini.chat(google: google, model: model, source: source, question: question, history: history, emit: emit)
                        } else if self.smokeTest && !CommandLine.arguments.contains("--live-chat") {
                            try await Task.sleep(nanoseconds: 150_000_000)
                            try await emit("Local ")
                            try await emit("reply")
                        } else {
                            try await LocalAI().chat(model: model, source: source, question: question, history: history, emit: emit)
                        }
                        reply(NSNull(), nil)
                    } catch { reply(nil, Task.isCancelled ? "Stopped" : error.localizedDescription) }
                }
            case "explainCode":
                let source = try string("source")
                let syntax = String(try string("syntax").prefix(100))
                guard let firstLine = body["firstLine"] as? Int, (1...Int(Int32.max)).contains(firstLine) else {
                    throw NoteError("Invalid starting line.")
                }
                if smokeTest && !CommandLine.arguments.contains("--smoke-local-ai") {
                    let example: String
                    switch syntax {
                    case "Python":
                        example = "scan_and_index က index ပြန်ဆောက်ပြီး sync ပေးရင် detect_and_sync ကို ခေါ်ပါတယ်။"
                    case "C#":
                        example = "Total က prices ထဲက 0 ထက်ကြီးတဲ့ တန်ဖိုးတွေကိုပဲ စုပေါင်းပါတယ်။"
                    case "C++":
                        example = "values ထဲက ကိန်းတွေကို total ထဲ ပေါင်းပြီး std::cout နဲ့ ထုတ်ပြပါတယ်။"
                    case "Swift":
                        example = "ဘာလုပ်တာလဲ\nArithmeticSuggestionTests က အင်္ဂလိပ်နဲ့ မြန်မာဂဏန်း တွက်ချက်မှုတွေကို စစ်တဲ့ headless test ဖြစ်ပါတယ်။\n\nဘယ်လိုအလုပ်လုပ်တာလဲ\nစာကြောင်း 6 · check က PASS/FAIL မှတ်ပြီး မအောင်မြင်ရင် fails ကို တက်စေပါတယ်။\n\nစာကြောင်း 12 · ၁၂+၇ လို မြန်မာဂဏန်းတွေ အပါအဝင် မှန်ကန်တဲ့ ညီမျှခြင်းတွေကို စစ်ပါတယ်။\n\nစာကြောင်း 16 · reject incomplete က မပြည့်သေးတဲ့ input ကို ArithmeticSuggestion မပေးအောင် ငြင်းပါတယ်။\n\nစာကြောင်း 18 · fails ရှိရင် exit(1) လုပ်ပြီး မရှိရင် passed လို့ ပရင့်ပါတယ်။"
                    default:
                        example = "double က value ကို 2 နဲ့ မြှောက်ထားတဲ့ ရလဒ်ကို ပြန်ပေးပါတယ်။"
                    }
                    reply(["text": example, "model": LocalAI.model], nil)
                    return
                }
                Task { @MainActor in
                    do {
                        let text = try await LocalAI().explain(source, syntax: syntax, firstLine: firstLine)
                        reply(["text": text, "model": LocalAI.model], nil)
                    }
                    catch { reply(nil, error.localizedDescription) }
                }
            case "read":
                reply(try store.read(string("path")), nil)
            case "save":
                try store.save(string("path"), expected: string("expected"), text: string("text"), format: requestedEncoding())
                reply(NSNull(), nil)
            case "search":
                let query = try string("query")
                guard let root = store.root else { reply([], nil); return }
                let generation = searchGeneration
                let ticket = generation.next()
                searchQueue.async {
                    let result = Result { try NotebookStore.search(query, in: root) { !generation.isCurrent(ticket) } }
                    DispatchQueue.main.async {
                        switch result {
                        case .success(let hits): reply(hits, nil)
                        case .failure(let error): reply(nil, error.localizedDescription)
                        }
                    }
                }
            case "createNote":
                try store.createNote(string("path"), text: string("text"))
                reply(NSNull(), nil)
            case "image":
                reply(try store.imageDataURL(string("path")), nil)
            case "saveImage":
                reply(try store.saveImage(string("data"), type: string("type")), nil)
            case "wikiLinks":
                guard let root = store.root else { reply([], nil); return }
                searchQueue.async {
                    let result = Result { try NotebookStore.wikiLinkLines(in: root) }
                    DispatchQueue.main.async {
                        switch result {
                        case .success(let lines): reply(lines, nil)
                        case .failure(let error): reply(nil, error.localizedDescription)
                        }
                    }
                }
            default:
                throw NoteError("Unknown request.")
            }
        } catch { reply(nil, error.localizedDescription) }
    }

    private static func isPDF(_ url: URL) -> Bool {
        url.pathExtension.lowercased() == "pdf"
    }

    func panel(_ sender: Any, shouldEnable url: URL) -> Bool {
        guard let properties = try? url.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey]) else { return false }
        if properties.isDirectory == true { return properties.isPackage != true }
        return Self.isPDF(url) || NotebookStore.textExtensions.contains(url.pathExtension.lowercased())
    }

    private func openPDF(_ location: URL) throws {
        let url = location.resolvingSymlinksInPath()
        if let existing = pdfWindows[url] {
            existing.makeKeyAndOrderFront(nil)
            return
        }
        guard let document = PDFDocument(url: url), document.pageCount > 0 else {
            throw NoteError("This PDF could not be opened.")
        }
        let preview = PDFView()
        preview.document = document
        preview.autoScales = true
        let pdfWindow = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 800, height: 700),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false
        )
        pdfWindow.title = url.lastPathComponent
        pdfWindow.isReleasedWhenClosed = false
        pdfWindow.delegate = self
        pdfWindow.contentView = preview
        pdfWindows[url] = pdfWindow
        pdfWindow.center()
        pdfWindow.makeKeyAndOrderFront(nil)
    }

    private func openFiles(_ reply: @escaping (Any?, String?) -> Void) {
        func load(_ urls: [URL]) {
            var documents: [[String: String]] = []
            var errors: [String] = []
            for url in urls {
                do {
                    if Self.isPDF(url) { try openPDF(url) }
                    else { documents.append(try store.openFile(url)) }
                }
                catch { errors.append("\(url.lastPathComponent): \(error.localizedDescription)") }
            }
            reply(["documents": documents, "errors": errors], nil)
        }
        if let smokeFolder {
            smokeOpenRequests += 1
            let names = smokeOpenRequests == 1 ? ["Settings.json", "Table.csv", "Preview.pdf", "File.pdf"] : ["Demo.py"]
            load(names.map { smokeFolder.appendingPathComponent($0) })
            return
        }
        let panel = NSOpenPanel()
        panel.title = "Open Files"
        panel.delegate = self
        panel.directoryURL = store.root
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.beginSheetModal(for: window) { response in
            load(response == .OK ? panel.urls : [])
        }
    }

    /// Opens a folder as the notebook; for a file, opens its folder and names the file to show.
    private func openNotebook(_ picked: URL) throws -> [String: Any] {
        let isFolder = (try? picked.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
        var info = try store.choose(isFolder ? picked : picked.deletingLastPathComponent())
        if !isFolder, let files = info["files"] as? [String] {
            let name = picked.resolvingSymlinksInPath().lastPathComponent
            if files.contains(name) { info["open"] = name }
        }
        return info
    }

    private func saveNewNote(name: String, text: String, format: TextEncoding, reply: @escaping (Any?, String?) -> Void) {
        if let smokeFolder {
            if text.hasPrefix("smoke-image-draft") {
                let target = smokeFolder.appendingPathComponent("Notebook/Drafts/Image draft.md")
                try? FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                do { reply(try store.saveNew(target, text: text, format: format, remember: false), nil) }
                catch { reply(nil, error.localizedDescription) }
                return
            }
            smokeSaveRequests += 1
            let filename: String
            switch smokeSaveRequests {
            case 1: reply(NSNull(), nil); return
            case 2: filename = "First note.md"
            case 3: filename = "Work/New note.md"
            case 4: filename = "Copied.py"
            default: filename = "Outside \(smokeSaveRequests).md"
            }
            do { reply(try store.saveNew(smokeFolder.appendingPathComponent("Notebook").appendingPathComponent(filename), text: text, format: format, remember: false), nil) }
            catch { reply(nil, error.localizedDescription) }
            return
        }

        let panel = NSSavePanel()
        panel.title = "Save As"
        panel.nameFieldStringValue = name
        panel.directoryURL = store.root
        panel.canCreateDirectories = true
        let options = SaveOptions(panel: panel, encoding: format)
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let destination = panel.url else { reply(NSNull(), nil); return }
            let filename = options.filename(destination.lastPathComponent)
            let target = destination.deletingLastPathComponent().appendingPathComponent(filename)
            do { reply(try self.store.saveNew(target, text: text, format: options.encoding), nil) }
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
                let panel = NSSavePanel()
                panel.nameFieldStringValue = "Report.v2.md"
                let options = SaveOptions(panel: panel, encoding: .utf16LE)
                guard options.encoding == .utf16LE, options.filename("Custom.xyz") == "Custom.xyz" else {
                    throw NoteError("Save As defaults changed.")
                }
                options.formats.selectItem(withTitle: "CSV (.csv)")
                options.changeFormat()
                options.encodings.selectItem(withTitle: "UTF-8 with BOM")
                guard panel.nameFieldStringValue == "Report.v2.csv", options.filename("Report.v2.csv") == "Report.v2.csv",
                      options.filename("Report.v2") == "Report.v2.csv", let testFolder = smokeFolder else {
                    throw NoteError("Save As extension selection failed.")
                }
                let sample = "name,value\r\nမြန်မာ,1\r\n"
                let target = testFolder.appendingPathComponent(panel.nameFieldStringValue)
                let testStore = NotebookStore(restoreLastNotebook: false)
                _ = try testStore.saveNew(target, text: sample, format: options.encoding, remember: false)
                guard try Data(contentsOf: target) == Data([0xEF, 0xBB, 0xBF]) + Data(sample.utf8) else {
                    throw NoteError("Save As encoding failed.")
                }
                let export = NoteExport(title: "Sample.csv", text: String(repeating: sample, count: 65),
                                        rows: [["Code","Text"],["001","မြန်မာ"],["=1+1","A & B"]])
                let pdf = try export.data("print")
                guard let pages = CGPDFDocument(CGDataProvider(data: pdf as CFData)!), pages.numberOfPages > 1,
                      try export.data("docx").starts(with: [80, 75]),
                      try export.data("xlsx").starts(with: [80, 75]) else {
                    throw NoteError("Document export failed.")
                }
                print("Multi-page PDF, Word and Excel export passed")
                panel.accessoryView = nil
                print("Save As format, filename and Burmese UTF-8 BOM test passed")
                if CommandLine.arguments.contains("--formats-only") {
                    if let smokeFolder { try? FileManager.default.removeItem(at: smokeFolder) }
                    exit(0)
                }
                _ = try await web.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
                guard try store.read("Sample.md") == "# Sample\n\nမြန်မာ မြန်မာ\n",
                      try store.read("Windows.md") == "# CRLF\r\n\r\nMyanmar\r\n",
                      try store.read("Work/New note.md") == "Nested draft",
                      try store.read("First note.md") == "# Start here" else {
                    throw NoteError("Unexpected Markdown file contents.")
                }
                if let smokeFolder {
                    let json = try Data(contentsOf: smokeFolder.appendingPathComponent("Settings.json"))
                    let python = try Data(contentsOf: smokeFolder.appendingPathComponent("Demo.py"))
                    guard json == Data([0xEF, 0xBB, 0xBF]) + Data("{\"enabled\":false}\r\n".utf8),
                          python == Data([0xFF, 0xFE]) + "print('updated')\r\n".data(using: .utf16LittleEndian)!,
                          try store.read("Copied.py") == "print('updated')\r\n",
                          try Data(contentsOf: smokeFolder.appendingPathComponent("Notebook/Copied.py")) ==
                              TextEncoding.utf16BE.encode("print('updated')\r\n") else {
                        throw NoteError("Text format, encoding or Save As changed unexpectedly.")
                    }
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
        print("Smoke test passed: wiki links, backlinks, link autocomplete, rename link updates, pasted images and image preview, relative links after a move, assistant streaming and stop, split, comparison, appearance, notebook replacement and conflict, notebook management, Save As formats and encoding, draft recovery, session restore, version history, Burmese Python, JavaScript, C# and C++ explanations, Python Paste Preview, Burmese hook walkthrough, JSON tree, code preview, live IDE syntax and syntax picker, minimap navigation, pinned tab bar, contact and syntax colors, paragraph wrap, case conversion, export encoding, native menus, file opening, encodings, Save As, compact layout, sidebar and preview toggles, write before saving, cancel first save, multi-cursor, Burmese text, preview, shortcuts, autosave, folder notes, search, disk watching, and conflict protection")
        exit(0)
    }
}

@main
struct WENotesMain {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = NotesApp()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
