import Foundation

/// A GitHub-flavoured table: a header row, the alignment row that follows it, and the body rows.
struct RoomAgentMarkdownTable: Equatable {
    enum ColumnAlignment: Equatable { case leading, center, trailing }

    let header: [AttributedString]
    let alignments: [ColumnAlignment]
    let rows: [[AttributedString]]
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
        let lineMarkers = lineCommentMarkers(for: language).map(Array.init)
        let blockMarker: [Character] = ["/", "*"]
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

        func flush() {
            guard !buffer.isEmpty else { return }
            tokens.append(.init(kind: .plain, text: buffer))
            buffer = ""
        }

        func append(_ kind: RoomAgentCodeToken.Kind, _ text: String) {
            if kind == .plain {
                buffer.append(contentsOf: text)
            } else {
                flush()
                tokens.append(.init(kind: kind, text: text))
            }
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

            if let marker = lineMarkers.first(where: { rest.starts(with: $0) }) {
                var end = index + marker.count
                while end < characters.count, !characters[end].isNewline { end += 1 }
                append(.comment, String(characters[index..<end]))
                index = end
                continue
            }

            if blockComments, rest.starts(with: blockMarker) {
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
                    if current.isNewline { break }
                    end += 1
                }
                let stop = min(end, characters.count)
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

struct RoomAgentMarkdownBlock: Equatable {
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

    // Foundation preserves inline attributes, nesting and fence hints from the same parse.
    // Table cells arrive in source order with sparse row and column indices.
    private struct TableBuilder {
        let identity: Int
        let isQuote: Bool
        let listItem: ListItem?
        let alignments: [RoomAgentMarkdownTable.ColumnAlignment]
        var cells: [[AttributedString]]

        init(identity: Int, columns: [PresentationIntent.TableColumn], isQuote: Bool, listItem: ListItem?) {
            self.identity = identity
            self.isQuote = isQuote
            self.listItem = listItem
            alignments = columns.map {
                switch $0.alignment {
                case .left: .leading
                case .center: .center
                case .right: .trailing
                @unknown default: .leading
                }
            }
            cells = [Array(repeating: AttributedString(), count: columns.count)]
        }

        mutating func append(_ text: AttributedString, row: Int, column: Int) {
            while cells.count <= row {
                cells.append(Array(repeating: AttributedString(), count: alignments.count))
            }
            cells[row][column].append(text)
        }

        var block: RoomAgentMarkdownBlock {
            let table = RoomAgentMarkdownTable(header: cells[0], alignments: alignments, rows: Array(cells.dropFirst()))
            return .init(style: .table, text: AttributedString(), isQuote: isQuote, listItem: listItem, table: table)
        }
    }

    static func parse(_ source: String) -> [Self]? {
        let mayContainBlocks = source.contains { $0.isNewline || "#>-+*`~".contains($0) }
            || source.drop(while: { $0 == " " }).first?.isNumber == true
            || source.hasPrefix("    ") || source.hasPrefix("\t")
        guard mayContainBlocks,
              let document = try? AttributedString(markdown: source, options: .init(interpretedSyntax: .full)) else {
            return nil
        }

        var blocks: [Self] = []
        var seenListItems: Set<Int> = []
        var table: TableBuilder?
        for (intent, range) in document.runs[\.presentationIntent] {
            guard let components = intent?.components, let kind = components.first?.kind else { return nil }

            let text = AttributedString(document[range])
            let isQuote = components.dropFirst().contains { $0.kind == .blockQuote }
            func listItem() -> ListItem? {
                guard let index = components.firstIndex(where: {
                    if case .listItem = $0.kind { return true }
                    return false
                }), case .listItem(let ordinal) = components[index].kind else { return nil }
                let lists = components.dropFirst(index + 1).filter {
                    $0.kind == .orderedList || $0.kind == .unorderedList
                }
                return .init(marker: lists.first?.kind == .orderedList ? "\(ordinal)." : "•",
                             depth: max(0, lists.count - 1),
                             showsMarker: seenListItems.insert(components[index].identity).inserted)
            }

            if case .tableCell(let column) = kind, components.count >= 3,
               case .table(let columns) = components[2].kind, columns.indices.contains(column) {
                let row: Int
                switch components[1].kind {
                case .tableHeaderRow: row = 0
                case .tableRow(let index): row = index
                default: return nil
                }
                if table?.identity != components[2].identity {
                    if let table { blocks.append(table.block) }
                    table = TableBuilder(identity: components[2].identity, columns: columns,
                                         isQuote: isQuote, listItem: listItem())
                }
                table?.append(text, row: row, column: column)
                continue
            }
            if let pending = table {
                blocks.append(pending.block)
                table = nil
            }

            let style: Style
            var language: String?
            switch kind {
            case .paragraph: style = .paragraph
            case .header(let level): style = .heading(level: level)
            case .codeBlock(let info):
                style = .code
                language = info?.split(whereSeparator: \.isWhitespace).first.map(String.init)
            case .thematicBreak: style = .divider
            default: return nil
            }
            blocks.append(.init(style: style, text: text, isQuote: isQuote, listItem: listItem(), language: language))
        }
        if let table { blocks.append(table.block) }

        // Keep paragraph-only messages on the whitespace-preserving inline path.
        guard blocks.contains(where: { $0.style != .divider }) else { return nil }
        return blocks.contains { $0.style != .paragraph || $0.isQuote || $0.listItem != nil } ? blocks : nil
    }
}
