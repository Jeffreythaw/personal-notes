import Foundation
import CryptoKit

/// Only native code supplies absolute file locations. Drafts always reopen detached.
struct Recovery {
    let directory: URL
    private var session: URL { directory.appendingPathComponent("session.json") }
    private let files = FileManager.default

    private func write(_ value: Any, to url: URL) throws {
        try files.createDirectory(at: directory, withIntermediateDirectories: true,
                                  attributes: [.posixPermissions: 0o700])
        try JSONSerialization.data(withJSONObject: value).write(to: url, options: .atomic)
    }

    func snapshot(_ state: [String: Any], resolve: (String) throws -> URL) throws {
        var saved = state
        var tabs = state["tabs"] as? [[String: Any]] ?? []
        for i in tabs.indices {
            tabs[i].removeValue(forKey: "location")
            if let path = tabs[i]["path"] as? String {
                tabs[i]["location"] = try? resolve(path).path
            }
        }
        saved["tabs"] = tabs
        try write(saved, to: session)
    }

    func restore(open: (URL) throws -> [String: String]) throws -> [String: Any]? {
        guard files.fileExists(atPath: session.path) else { return nil }
        guard var state = try JSONSerialization.jsonObject(with: Data(contentsOf: session)) as? [String: Any],
              var tabs = state["tabs"] as? [[String: Any]] else { throw NoteError("Unreadable recovery session.") }
        for i in tabs.indices {
            guard let path = tabs[i]["location"] as? String else { continue }
            let url = URL(fileURLWithPath: path)
            guard url.resolvingSymlinksInPath().path == path else { continue }
            tabs[i]["document"] = try? open(url)
        }
        state["tabs"] = tabs
        return state
    }

    func discard() throws {
        if files.fileExists(atPath: session.path) { try files.removeItem(at: session) }
    }

    private func archive(_ url: URL) -> URL {
        let key = SHA256.hash(data: Data(url.path.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory.appendingPathComponent(key + ".json")
    }

    func relocate(_ source: URL, to destination: URL) throws {
        let old = archive(source), new = archive(destination)
        if files.fileExists(atPath: new.path) {
            throw NoteError("That filename has previous versions. Choose another name.")
        }
        if files.fileExists(atPath: old.path) { try files.moveItem(at: old, to: new) }
    }

    func versions(_ url: URL) throws -> [[String: Any]] {
        let file = archive(url)
        guard files.fileExists(atPath: file.path) else { return [] }
        guard let entries = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [[String: Any]]
        else { throw NoteError("Unreadable version history.") }
        return entries
    }

    func record(_ url: URL, text: String) throws {
        var entries = try versions(url)
        entries.insert(["time": Date().timeIntervalSince1970 * 1000, "text": text], at: 0)
        var bytes = 0
        let kept = entries.prefix(20).prefix { item in
            bytes += (item["text"] as? String)?.utf8.count ?? 0
            return bytes <= max(8 * 1024 * 1024, text.utf8.count)
        }
        try write(Array(kept), to: archive(url))
    }
}
