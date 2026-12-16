import AppKit
import PDFKit
import UniformTypeIdentifiers

struct NoteExport {
    let title: String
    let text: String
    let rows: [[String]]

    func document() -> NSAttributedString {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = 3
        style.tabStops = (1...8).map { NSTextTab(textAlignment: .left, location: CGFloat($0 * 100)) }
        return NSAttributedString(string: text, attributes: [
            .font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.black, .paragraphStyle: style
        ])
    }

    func data(_ kind: String) throws -> Data {
        switch kind {
        case "docx":
            let content = document()
            return try content.data(from: NSRange(location: 0, length: content.length),
                                    documentAttributes: [.documentType: NSAttributedString.DocumentType.officeOpenXML,
                                                         .paperSize: NSSize(width: 595.28, height: 841.89)])
        case "xlsx": return try workbook()
        case "pdf", "print": return try pdf()
        default: throw NoteError("Unknown export format.")
        }
    }

    private func pdf() throws -> Data {
        let output = NSMutableData()
        var page = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
        guard let sink = CGDataConsumer(data: output), let ctx = CGContext(consumer: sink, mediaBox: &page, nil)
        else { throw NoteError("Could not create PDF.") }
        let content = document()
        let setter = CTFramesetterCreateWithAttributedString(content)
        let path = CGPath(rect: page.insetBy(dx: 48, dy: 62), transform: nil)
        var offset = 0, number = 1
        repeat {
            ctx.beginPDFPage(nil)
            ctx.textMatrix = .identity
            let frame = CTFramesetterCreateFrame(setter, CFRange(location: offset, length: 0), path, nil)
            CTFrameDraw(frame, ctx)
            let count = CTFrameGetVisibleStringRange(frame).length
            for (label, y) in [(String(title.prefix(75)), page.height - 39), ("Page \(number)", CGFloat(30))] {
                let line = CTLineCreateWithAttributedString(NSAttributedString(string: label, attributes: [
                    .font: NSFont.systemFont(ofSize: 9), .foregroundColor: NSColor.darkGray]))
                ctx.textPosition = CGPoint(x: 48, y: y)
                CTLineDraw(line, ctx)
            }
            ctx.endPDFPage()
            guard count > 0 || content.length == 0 else { throw NoteError("PDF pagination failed.") }
            offset += count
            number += 1
        } while offset < content.length
        ctx.closePDF()
        return output as Data
    }

    @MainActor
    func present(_ kind: String, window: NSWindow, reply: @escaping (Any?, String?) -> Void) {
        do {
            let bytes = try data(kind)
            if kind == "print" {
                let info = NSPrintInfo.shared.copy() as! NSPrintInfo
                info.paperSize = NSSize(width: 595.28, height: 841.89)
                guard let document = PDFDocument(data: bytes),
                      let job = document.printOperation(for: info, scalingMode: .pageScaleToFit, autoRotate: true)
                else { throw NoteError("Could not open print preview.") }
                job.printPanel.options.insert(.showsPreview)
                job.jobTitle = title
                reply(job.run(), nil)
                return
            }
            let panel = NSSavePanel()
            panel.title = "Export " + kind.uppercased()
            panel.nameFieldStringValue = (title as NSString).deletingPathExtension + "." + kind
            if let type = UTType(filenameExtension: kind) { panel.allowedContentTypes = [type] }
            panel.isExtensionHidden = false
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let url = panel.url else { reply(false, nil); return }
                do {
                    guard url.pathExtension.lowercased() == kind else { throw NoteError("Check the output extension.") }
                    try bytes.write(to: url, options: .withoutOverwriting)
                    reply(true, nil)
                } catch { reply(nil, error.localizedDescription) }
            }
        } catch { reply(nil, error.localizedDescription) }
    }

    private func workbook() throws -> Data {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: folder) }
        func put(_ file: String, _ xml: String) throws {
            let url = folder.appendingPathComponent(file)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(xml.utf8).write(to: url)
        }
        let office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        let main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        let rel = "http://schemas.openxmlformats.org/package/2006/relationships"
        let mime = "application/vnd.openxmlformats-officedocument.spreadsheetml"
        try put("[Content_Types].xml", """
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="\(mime).sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="\(mime).worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="\(mime).styles+xml"/></Types>
        """)
        try put("_rels/.rels", """
        <Relationships xmlns="\(rel)"><Relationship Id="rId1" Type="\(office)/officeDocument" Target="xl/workbook.xml"/></Relationships>
        """)
        try put("xl/workbook.xml", """
        <workbook xmlns="\(main)" xmlns:r="\(office)"><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/></sheets></workbook>
        """)
        try put("xl/_rels/workbook.xml.rels", """
        <Relationships xmlns="\(rel)"><Relationship Id="rId1" Type="\(office)/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="\(office)/styles" Target="styles.xml"/></Relationships>
        """)
        try put("xl/styles.xml", """
        <styleSheet xmlns="\(main)"><fonts count="1"><font><sz val="10"/><name val="Segoe UI"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf xfId="0" numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf xfId="0" numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>
        """)
        guard rows.count <= 1048576, rows.allSatisfy({ $0.count <= 16384 }) else { throw NoteError("Table exceeds Excel limits.") }
        let centered = Set((rows.first ?? []).indices.filter { ["code","date","id"].contains(rows[0][$0].lowercased()) })
        var sheet = """
        <worksheet xmlns="\(main)"><sheetViews><sheetView workbookViewId="0" zoomScale="80" showGridLines="1"/></sheetViews><sheetFormatPr defaultColWidth="28" defaultRowHeight="18"/><sheetData>
        """
        for row in rows {
            sheet += "<row>"
            for (index, value) in row.enumerated() {
                guard value.utf16.count <= 32767, !value.unicodeScalars.contains(where: { ($0.value < 32 && ![9,10,13].contains($0.value)) || $0.value >= 65534 && $0.value <= 65535 })
                else { throw NoteError("Cell contains unsupported characters or exceeds 32,767 characters.") }
                let escaped = value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
                sheet += #"<c t="inlineStr" s="\#(centered.contains(index) ? 1 : 0)"><is><t xml:space="preserve">\#(escaped)</t></is></c>"#
            }
            sheet += "</row>"
        }
        try put("xl/worksheets/sheet1.xml", sheet + "</sheetData></worksheet>")
        let zip = Process()
        zip.executableURL = URL(fileURLWithPath: "/usr/bin/zip")
        zip.currentDirectoryURL = folder
        zip.arguments = ["-q", "-r", "note.zip", "[Content_Types].xml", "_rels", "xl"]
        try zip.run()
        zip.waitUntilExit()
        guard zip.terminationStatus == 0 else { throw NoteError("Could not package Excel file.") }
        return try Data(contentsOf: folder.appendingPathComponent("note.zip"))
    }
}
