import Foundation

/// A GitHub-flavoured table: a header row, the alignment row that follows it, and the body rows.
struct RoomAgentMarkdownTable: Equatable {
    enum ColumnAlignment: Equatable { case leading, center, trailing }

    let header: [String]
    let alignments: [ColumnAlignment]
    let rows: [[String]]

    /// Body rows padded or trimmed to the header width, so a ragged row cannot break the grid.
    func normalizedRow(_ cells: [String]) -> [String] {
        cells.count == header.count ? cells : (0..<header.count).map { cells.indices.contains($0) ? cells[$0] : "" }
    }
}

/// One highlighted span of a code block. The tokenizer stays free of SwiftUI so it can be
/// tested on the host; the view maps `kind` to colours.
struct RoomAgentCodeToken: Equatable {
    enum Kind: Equatable { case plain, keyword, string, number, comment, type, call }

    let kind: Kind
    let text: String
}

/// A deliberately small highlighter: comments, strings, numbers and per-language keywords.
/// It never reorders or drops characters, so concatenating the tokens returns the source.
enum RoomAgentCodeHighlighter {
    static func tokens(in source: String, language: String?) -> [RoomAgentCodeToken] {
        let keywords = keywordSet(for: language)
        let lineMarkers = lineCommentMarkers(for: language)
        let blockComments = supportsBlockComments(language)
        let namesAreMeaningful = supportsNameKinds(for: language)
        // `NaN` and `Infinity` are numeric values in every language here that has them, so they
        // take the number colour instead of reading as a capitalised type.
        let numericNames: Set<String> = ["NaN", "Infinity"]
        // SQL is conventionally written with upper-case keywords, so its lookup ignores case.
        let keywordsIgnoreCase = language?.lowercased() == "sql"
        // PHP variables start with `$`, which is not an identifier character, so the name after
        // it would otherwise be classified as a type or a call.
        let dollarStartsVariable = language?.lowercased() == "php"
        // In the ECMAScript family `$` is a legal identifier character, so `$foo` and `a$b` are
        // one name and have to be read as a whole; everywhere else it separates tokens.
        let dollarIsName = dollarIsIdentifierCharacter(for: language)
        let characters = Array(source)
        var tokens: [RoomAgentCodeToken] = []
        var buffer = ""
        var index = 0

        func append(_ kind: RoomAgentCodeToken.Kind, _ text: String) {
            guard !text.isEmpty else { return }
            if kind == .plain, let last = tokens.last, last.kind == .plain {
                tokens[tokens.count - 1] = .init(kind: .plain, text: last.text + text)
            } else {
                tokens.append(.init(kind: kind, text: text))
            }
        }
        func flush() {
            append(.plain, buffer)
            buffer = ""
        }
        func isNameStart(_ character: Character) -> Bool {
            character.isLetter || character == "_" || (dollarIsName && character == "$")
        }
        func isNameCharacter(_ character: Character) -> Bool {
            character.isLetter || character.isNumber || character == "_" || (dollarIsName && character == "$")
        }
        /// Names are only coloured where the convention is unambiguous. A name directly followed
        /// by `(` is a call, and that wins over the capitalisation rule: Go and C# export their
        /// functions with a capital letter, so `fmt.Println(` has to read as a call rather than
        /// as a type. A capitalised name that is not a call reads as a type; all-caps names stay
        /// plain, because a constant and a type look the same without a parser.
        func kind(of word: String, endingAt end: Int) -> RoomAgentCodeToken.Kind {
            if keywords.contains(keywordsIgnoreCase ? word.lowercased() : word) { return .keyword }
            guard namesAreMeaningful else { return .plain }
            if numericNames.contains(word) { return .number }
            var probe = end
            while probe < characters.count, characters[probe] == " " { probe += 1 }
            if probe < characters.count, characters[probe] == "(" { return .call }
            if let first = word.first, first.isUppercase,
               !word.allSatisfy({ $0.isUppercase || $0.isNumber || $0 == "_" }) {
                return .type
            }
            return .plain
        }

        while index < characters.count {
            let character = characters[index]
            let rest = characters[index...]

            if let marker = lineMarkers.first(where: { rest.starts(with: Array($0)) }) {
                var end = index + marker.count
                while end < characters.count, characters[end] != "\n" { end += 1 }
                flush()
                append(.comment, String(characters[index..<end]))
                index = end
                continue
            }

            if blockComments, rest.starts(with: Array("/*")) {
                var end = index + 2
                var closed = false
                while end < characters.count {
                    if characters[end] == "*", end + 1 < characters.count, characters[end + 1] == "/" {
                        end += 2
                        closed = true
                        break
                    }
                    end += 1
                }
                if !closed { end = characters.count }
                flush()
                append(.comment, String(characters[index..<end]))
                index = end
                continue
            }

            if character == "\"" || character == "'" || character == "`" {
                var end = index + 1
                while end < characters.count {
                    let current = characters[end]
                    if current == "\\" { end += 2; continue }
                    if current == character { end += 1; break }
                    if current == "\n" { break }
                    end += 1
                }
                let stop = min(end, characters.count)
                flush()
                append(.string, String(characters[index..<stop]))
                index = stop
                continue
            }

            if character.isNumber, index == 0 || !isNameCharacter(characters[index - 1]) {
                var end = index
                if character == "0", end + 1 < characters.count,
                   characters[end + 1] == "x" || characters[end + 1] == "X" {
                    end += 2
                    while end < characters.count, characters[end].isHexDigit { end += 1 }
                } else {
                    // One dot only: `1.2.3` is not a single number.
                    var seenDot = false
                    while end < characters.count {
                        let current = characters[end]
                        if current.isNumber { end += 1; continue }
                        if current == ".", !seenDot { seenDot = true; end += 1; continue }
                        break
                    }
                    while end > index, characters[end - 1] == "." { end -= 1 }
                }
                flush()
                append(.number, String(characters[index..<end]))
                index = end
                continue
            }

            if isNameStart(character) {
                var end = index
                while end < characters.count, isNameCharacter(characters[end]) { end += 1 }
                // `isNameStart` is meant to be a subset of `isNameCharacter`. If a later change
                // breaks that, the scan above cannot advance; without this the loop would spin
                // forever on the same character instead of just treating it as plain text.
                guard end > index else { buffer.append(character); index += 1; continue }
                let word = String(characters[index..<end])
                flush()
                let isVariable = dollarStartsVariable && index > 0 && characters[index - 1] == "$"
                append(isVariable ? .plain : kind(of: word, endingAt: end), word)
                index = end
                continue
            }

            buffer.append(character)
            index += 1
        }
        flush()
        return tokens
    }

    /// `$` belongs to the name in JavaScript and TypeScript only. Ruby and shell prefix globals
    /// with it and PHP prefixes variables, so there it stays outside the name.
    private static func dollarIsIdentifierCharacter(for language: String?) -> Bool {
        switch language?.lowercased() {
        case "js", "javascript", "ts", "typescript", "jsx", "tsx":
            return true
        default:
            return false
        }
    }

    private static func lineCommentMarkers(for language: String?) -> [String] {
        switch language?.lowercased() {
        case "py", "python", "rb", "ruby", "sh", "bash", "zsh", "shell", "yaml", "yml",
             "toml", "r", "perl", "pl", "make", "makefile", "dockerfile", "graphql":
            return ["#"]
        case "sql", "lua", "hs", "haskell":
            return ["--"]
        case "html", "xml", "svg", "markdown", "md":
            return []
        default:
            return ["//"]
        }
    }

    /// Languages where a capitalised name means a type and `name(` means a call. SQL, shell and
    /// markup keep plain identifiers: there an upper-case word is usually a keyword or a tag.
    private static func supportsNameKinds(for language: String?) -> Bool {
        switch language?.lowercased() {
        case "swift", "js", "javascript", "ts", "typescript", "jsx", "tsx", "py", "python",
             "go", "golang", "rs", "rust", "java", "kotlin", "kt", "c", "cpp", "c++", "h", "hpp",
             "objc", "objective-c", "cs", "csharp", "php", "dart", "scala", "rb", "ruby":
            return true
        default:
            return false
        }
    }

    /// `/* */` only. HTML, XML and SVG comment with `<!-- -->`, so they stay out.
    private static func supportsBlockComments(_ language: String?) -> Bool {
        switch language?.lowercased() {
        case "css", "scss", "less":
            return true
        case "swift", "js", "javascript", "ts", "typescript", "jsx", "tsx", "java", "kotlin", "kt",
             "c", "cpp", "c++", "h", "hpp", "objc", "objective-c", "cs", "csharp", "go", "golang",
             "rs", "rust", "php", "dart", "scala":
            return true
        default:
            return false
        }
    }

    private static func keywordSet(for language: String?) -> Set<String> {
        switch language?.lowercased() {
        case "swift":
            return ["let", "var", "func", "struct", "enum", "class", "protocol", "extension", "import",
                    "return", "if", "else", "guard", "switch", "case", "default", "for", "in", "while",
                    "repeat", "break", "continue", "throws", "throw", "try", "catch", "async", "await",
                    "private", "public", "internal", "static", "final", "nil", "true", "false", "self",
                    "init", "deinit", "where", "as", "is", "some", "any", "inout", "defer", "typealias"]
        case "js", "javascript", "ts", "typescript", "jsx", "tsx":
            return ["const", "let", "var", "function", "return", "if", "else", "for", "while", "do",
                    "switch", "case", "default", "break", "continue", "try", "catch", "finally", "throw",
                    "new", "class", "extends", "import", "export", "from", "async", "await", "typeof",
                    "instanceof", "null", "undefined", "true", "false", "this", "interface", "type", "enum"]
        case "py", "python":
            return ["def", "class", "return", "if", "elif", "else", "for", "while", "in", "not", "and",
                    "or", "import", "from", "as", "try", "except", "finally", "raise", "with", "lambda",
                    "yield", "pass", "break", "continue", "global", "nonlocal", "assert", "None", "True",
                    "False", "async", "await", "self"]
        case "go", "golang":
            return ["func", "package", "import", "return", "if", "else", "for", "range", "switch", "case",
                    "default", "break", "continue", "go", "defer", "chan", "select", "struct", "interface",
                    "map", "type", "var", "const", "nil", "true", "false", "error"]
        case "rs", "rust":
            return ["fn", "let", "mut", "const", "static", "struct", "enum", "impl", "trait", "use", "mod",
                    "pub", "crate", "super", "self", "Self", "return", "if", "else", "match", "for", "in",
                    "while", "loop", "break", "continue", "async", "await", "move", "ref", "where", "true",
                    "false", "Some", "None", "Ok", "Err"]
        case "java", "kotlin", "kt", "c", "cpp", "c++", "h", "hpp", "objc", "objective-c", "cs", "csharp":
            return ["void", "int", "long", "float", "double", "char", "bool", "boolean", "string", "String",
                    "class", "struct", "enum", "interface", "public", "private", "protected", "static",
                    "final", "const", "return", "if", "else", "for", "while", "do", "switch", "case",
                    "default", "break", "continue", "new", "try", "catch", "finally", "throw", "throws",
                    "import", "package", "namespace", "using", "template", "typename", "null", "true",
                    "false", "this", "super", "val", "var", "fun", "object", "override"]
        case "sh", "bash", "zsh", "shell":
            return ["if", "then", "else", "elif", "fi", "for", "while", "do", "done", "case", "esac",
                    "function", "return", "exit", "export", "local", "readonly", "set", "unset", "echo",
                    "cd", "source", "in"]
        case "sql":
            return ["select", "from", "where", "insert", "into", "values", "update", "set", "delete",
                    "create", "table", "index", "drop", "alter", "add", "join", "left", "right", "inner",
                    "outer", "on", "group", "by", "order", "having", "limit", "offset", "as", "and", "or",
                    "not", "null", "distinct", "union", "all", "case", "when", "then", "else", "end"]
        case "rb", "ruby":
            return ["def", "end", "class", "module", "if", "elsif", "else", "unless", "while", "until",
                    "for", "in", "do", "return", "yield", "begin", "rescue", "ensure", "raise", "require",
                    "attr_accessor", "attr_reader", "attr_writer", "nil", "true", "false", "self", "then",
                    "case", "when", "lambda", "proc"]
        default:
            return []
        }
    }
}

struct RoomAgentMarkdownBlock {
    enum Style: Equatable {
        case paragraph
        case heading(level: Int)
        case code
        case divider
        case table
    }

    struct ListItem: Equatable {
        let marker: String
        let depth: Int
        let showsMarker: Bool
    }

    let style: Style
    let text: AttributedString
    let isQuote: Bool
    let listItem: ListItem?
    var language: String? = nil
    var table: RoomAgentMarkdownTable? = nil

    private enum Segment {
        case text(String)
        case table(RoomAgentMarkdownTable)
    }

    /// Fence languages in source order, so the nth code block can show its language. A fence
    /// may use three or more backticks or tildes, and it closes only on a run of the same
    /// marker that is at least as long as the one that opened it.
    static func fenceLanguages(in source: String) -> [String] {
        var languages: [String] = []
        var openMarker: Character? = nil
        var openLength = 0
        for line in source.split(separator: "\n", omittingEmptySubsequences: false) {
            // A fenced block inside a quote still becomes a code block, so its quote markers
            // have to come off before the fence is recognised.
            var trimmed = line.trimmingCharacters(in: .whitespaces)
            while trimmed.hasPrefix(">") {
                trimmed = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces)
            }
            guard let marker = trimmed.first, marker == "`" || marker == "~" else { continue }
            let run = trimmed.prefix(while: { $0 == marker })
            guard run.count >= 3 else { continue }
            if let current = openMarker {
                if marker == current, run.count >= openLength { openMarker = nil }
                continue
            }
            openMarker = marker
            openLength = run.count
            languages.append(String(trimmed.dropFirst(run.count)).trimmingCharacters(in: .whitespaces))
        }
        return languages
    }

    /// Splits a reply into table regions and everything else, so a table can render as a grid
    /// while the prose around it keeps going through the block parser.
    static func parse(_ source: String) -> [Self]? {
        let segments = Self.segments(of: source)
        guard segments.contains(where: { if case .table = $0 { return true } else { return false } }) else {
            return parsePlain(source)
        }

        var blocks: [Self] = []
        for segment in segments {
            switch segment {
            case .table(let table):
                blocks.append(Self(style: .table, text: AttributedString(table.header.joined(separator: " ")),
                                  isQuote: false, listItem: nil, table: table))
            case .text(let text):
                guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
                if let parsed = parsePlain(text) {
                    blocks.append(contentsOf: parsed)
                } else {
                    // Prose next to a table still has to render, even when it has no block structure.
                    let inline = try? AttributedString(markdown: text,
                                                       options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
                    blocks.append(Self(style: .paragraph, text: inline ?? AttributedString(text),
                                       isQuote: false, listItem: nil))
                }
            }
        }
        return blocks.isEmpty ? nil : blocks
    }

    private static func segments(of source: String) -> [Segment] {
        let lines = source.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var segments: [Segment] = []
        var buffer: [String] = []
        var openMarker: Character? = nil
        var openLength = 0
        var index = 0

        func flush() {
            if !buffer.isEmpty {
                segments.append(.text(buffer.joined(separator: "\n")))
                buffer = []
            }
        }

        while index < lines.count {
            let line = lines[index]
            // A table inside a fenced block stays code, so track fences the same way fenceLanguages does.
            var trimmed = line.trimmingCharacters(in: .whitespaces)
            while trimmed.hasPrefix(">") {
                trimmed = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces)
            }
            if let marker = trimmed.first, marker == "`" || marker == "~" {
                let run = trimmed.prefix(while: { $0 == marker })
                if run.count >= 3 {
                    if let current = openMarker {
                        if marker == current, run.count >= openLength { openMarker = nil }
                    } else {
                        openMarker = marker
                        openLength = run.count
                    }
                    buffer.append(line)
                    index += 1
                    continue
                }
            }

            if openMarker == nil, index + 1 < lines.count,
               let header = tableCells(line), !header.isEmpty,
               let alignments = delimiterAlignments(lines[index + 1]), alignments.count == header.count {
                var rows: [[String]] = []
                var cursor = index + 2
                while cursor < lines.count, let cells = tableCells(lines[cursor]), !cells.isEmpty {
                    rows.append(cells)
                    cursor += 1
                }
                flush()
                segments.append(.table(.init(header: header, alignments: alignments, rows: rows)))
                index = cursor
                continue
            }

            buffer.append(line)
            index += 1
        }
        flush()
        return segments
    }

    /// A table can sit inside a block quote, so table rows are read with their quote markers
    /// removed.
    private static func unquoted(_ line: String) -> String {
        var trimmed = line.trimmingCharacters(in: .whitespaces)
        while trimmed.hasPrefix(">") {
            trimmed = String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces)
        }
        return trimmed
    }

    /// Cells of one table row, or nil when the line has no pipe. `\|` stays a literal pipe.
    private static func tableCells(_ line: String) -> [String]? {
        let trimmed = unquoted(line)
        guard trimmed.contains("|") else { return nil }
        var body = Substring(trimmed)
        if body.hasPrefix("|") { body = body.dropFirst() }
        if body.hasSuffix("|") { body = body.dropLast() }

        var cells: [String] = []
        var current = ""
        var escaped = false
        for character in body {
            if escaped {
                current.append(character)
                escaped = false
            } else if character == "\\" {
                escaped = true
            } else if character == "|" {
                cells.append(current.trimmingCharacters(in: .whitespaces))
                current = ""
            } else {
                current.append(character)
            }
        }
        if escaped { current.append("\\") }
        cells.append(current.trimmingCharacters(in: .whitespaces))
        return cells
    }

    /// The alignment row: dashes with optional colons, and nothing else.
    private static func delimiterAlignments(_ line: String) -> [RoomAgentMarkdownTable.ColumnAlignment]? {
        guard let cells = tableCells(line), !cells.isEmpty else { return nil }
        var alignments: [RoomAgentMarkdownTable.ColumnAlignment] = []
        for cell in cells {
            let value = cell.trimmingCharacters(in: .whitespaces)
            let leading = value.hasPrefix(":")
            let trailing = value.hasSuffix(":")
            var dashes = Substring(value)
            if leading { dashes = dashes.dropFirst() }
            if trailing { dashes = dashes.dropLast() }
            guard !dashes.isEmpty, dashes.allSatisfy({ $0 == "-" }) else { return nil }
            alignments.append(leading && trailing ? .center : (trailing ? .trailing : .leading))
        }
        return alignments
    }

    private static func parsePlain(_ source: String) -> [Self]? {
        let mayContainBlocks = source.contains(where: { $0.isNewline || "#>-+*`~".contains($0) })
            || source.drop(while: { $0 == " " }).first?.isNumber == true
            || source.hasPrefix("    ") || source.hasPrefix("\t")
        guard mayContainBlocks,
              let document = try? AttributedString(markdown: source, options: .init(interpretedSyntax: .full)) else {
            return nil
        }

        var blocks: [Self] = []
        var seenListItems: Set<Int> = []
        var codeIndex = 0
        let languages = Self.fenceLanguages(in: source)
        for (intent, range) in document.runs[\.presentationIntent] {
            guard let components = intent?.components, let kind = components.first?.kind else { return nil }

            let style: Style
            switch kind {
            case .paragraph: style = .paragraph
            case .header(let level): style = .heading(level: level)
            case .codeBlock: style = .code
            case .thematicBreak: style = .divider
            default:
                // Keep the original message for unsupported structures such as tables.
                return nil
            }

            let ancestorKinds = components.dropFirst().map(\.kind)
            var item: ListItem?
            if let index = components.firstIndex(where: {
                if case .listItem = $0.kind { return true }
                return false
            }), case .listItem(let ordinal) = components[index].kind {
                let context = components[components.index(after: index)...]
                let parentList = context.first {
                    $0.kind == .orderedList || $0.kind == .unorderedList
                }
                let depth = context.filter {
                    $0.kind == .orderedList || $0.kind == .unorderedList
                }.count
                item = .init(marker: parentList?.kind == .orderedList ? "\(ordinal)." : "•",
                             depth: max(0, depth - 1),
                             showsMarker: seenListItems.insert(components[index].identity).inserted)
            }

            var block = Self(style: style, text: AttributedString(document[range]),
                             isQuote: ancestorKinds.contains(.blockQuote), listItem: item)
            if style == .code {
                if codeIndex < languages.count, !languages[codeIndex].isEmpty {
                    block.language = languages[codeIndex]
                }
                codeIndex += 1
            }
            blocks.append(block)
        }

        // Preserve readable text when the reply contains only decorative separators.
        guard blocks.contains(where: { $0.style != .divider }) else { return nil }
        return blocks.contains { $0.style != .paragraph || $0.isQuote || $0.listItem != nil } ? blocks : nil
    }
}
