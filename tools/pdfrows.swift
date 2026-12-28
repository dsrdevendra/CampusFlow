// Dumps every text run in a PDF with its position, as TSV:
//     page <TAB> y <TAB> x0 <TAB> x1 <TAB> text
// Positions are PDF points, y measured from the bottom of the page.
// The importer rebuilds the table from these, because the plain text of a
// spreadsheet-exported PDF comes out in the wrong order.
//
//     swiftc -O tools/pdfrows.swift -o tools/.bin/pdfrows
//     tools/.bin/pdfrows file.pdf > rows.tsv

import Foundation
import PDFKit

let args = CommandLine.arguments
guard args.count > 1, let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
    FileHandle.standardError.write("pdfrows: cannot open \(args.count > 1 ? args[1] : "(no file)")\n".data(using: .utf8)!)
    exit(1)
}

struct Run { var x0: Double; var x1: Double; var y: Double; var text: String }

var out = ""
for index in 0..<doc.pageCount {
    guard let page = doc.page(at: index) else { continue }
    let whole = (page.string ?? "") as NSString
    var runs: [Run] = []

    for i in 0..<page.numberOfCharacters {
        let b = page.characterBounds(at: i)
        if b.width <= 0 && b.height <= 0 { continue }
        let ch = whole.substring(with: NSRange(location: i, length: 1))
        if ch == "\n" || ch == "\r" { continue }

        // Same run when the baseline matches and the glyph follows on closely.
        if var last = runs.last, abs(last.y - b.midY) < 2.0, b.minX - last.x1 < 2.5, b.minX >= last.x0 {
            last.text += ch
            last.x1 = max(last.x1, b.maxX)
            runs[runs.count - 1] = last
        } else {
            runs.append(Run(x0: b.minX, x1: b.maxX, y: b.midY, text: ch))
        }
    }

    for r in runs {
        let text = r.text.trimmingCharacters(in: .whitespaces)
        if text.isEmpty { continue }
        out += "\(index + 1)\t\(String(format: "%.1f", r.y))\t\(String(format: "%.1f", r.x0))\t\(String(format: "%.1f", r.x1))\t\(text)\n"
    }
}
FileHandle.standardOutput.write(out.data(using: .utf8)!)
