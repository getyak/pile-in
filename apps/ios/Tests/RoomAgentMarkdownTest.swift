import Foundation

@main
struct RoomAgentMarkdownTest {
    static func main() {
        let markdown = """
        # Release **notes**

        A regular paragraph with [a link](https://example.com).

        1. First
           - Nested
           - Also nested

           A second paragraph for the first item.
        2. Second

        > Watch this

        ```sh
          git status
          git log
        ```

        ---
        """
        guard let blocks = RoomAgentMarkdownBlock.parse(markdown) else { preconditionFailure("Expected structured Markdown") }
        precondition(blocks.count == 10)
        precondition(blocks[0].style == .heading(level: 1))
        precondition(String(blocks[0].text.characters) == "Release notes")
        precondition(blocks[0].text.runs.contains { $0.inlinePresentationIntent?.contains(.stronglyEmphasized) == true })
        precondition(blocks[1].text.runs.contains { $0.link?.host == "example.com" })
        precondition(blocks[2].listItem == .init(marker: "1.", depth: 0, showsMarker: true))
        precondition(blocks[3].listItem == .init(marker: "•", depth: 1, showsMarker: true))
        precondition(blocks[4].listItem == .init(marker: "•", depth: 1, showsMarker: true))
        precondition(blocks[5].listItem == .init(marker: "1.", depth: 0, showsMarker: false))
        precondition(blocks[6].listItem == .init(marker: "2.", depth: 0, showsMarker: true))
        precondition(blocks[7].isQuote)
        precondition(blocks[8].style == .code)
        precondition(String(blocks[8].text.characters) == "  git status\n  git log\n")
        precondition(blocks[9].style == .divider)
        precondition(RoomAgentMarkdownBlock.parse("Hello **world**.\nStill inline.") == nil)
        precondition(RoomAgentMarkdownBlock.parse("Use a - separator.") == nil)
        precondition(RoomAgentMarkdownBlock.parse("---") == nil)
        precondition(RoomAgentMarkdownBlock.parse("  1. First")?.first?.listItem?.marker == "1.")
        // Tables render as a grid instead of falling back to pipe text.
        let table = RoomAgentMarkdownBlock.parse("| A | B |\n|---|---:\n| c | d |")
        precondition(table?.count == 1)
        precondition(table?[0].style == .table)
        precondition(table?[0].table?.header.map { String($0.characters) } == ["A", "B"])
        precondition(table?[0].table?.alignments == [.leading, .trailing])
        precondition(table?[0].table?.rows.map { $0.map { String($0.characters) } } == [["c", "d"]])

        // Prose around a table keeps rendering, and a ragged row is padded to the header width.
        let mixed = RoomAgentMarkdownBlock.parse("Before\n\n| A | B |\n|:-:|---|\n| c | d |\n| e |\n\nAfter")
        precondition(mixed?.count == 3)
        precondition(mixed?[0].style == .paragraph)
        precondition(mixed?[1].table?.alignments == [.center, .leading])
        precondition(mixed?[1].table?.rows.last?.map { String($0.characters) } == ["e", ""])
        precondition(mixed?[2].style == .paragraph)

        // A pipe inside a fenced block stays code, and an escaped pipe stays one cell.
        let fenced = RoomAgentMarkdownBlock.parse("```\n| A | B |\n|---|---|\n```")
        precondition(fenced?.count == 1 && fenced?[0].style == .code)
        let escaped = RoomAgentMarkdownBlock.parse("| A | B |\n|---|---|\n| a \\| b | c |")
        precondition(escaped?[0].table?.rows.first?.map { String($0.characters) } == ["a | b", "c"])

        // A delimiter row that is not all dashes is not a table.
        precondition(RoomAgentMarkdownBlock.parse("| A | B |\n|---|-x-|\n| c | d |") == nil)
        precondition(RoomAgentMarkdownBlock.parse("| A | B |\n|---|---|\n| c | d |")?.first?.style == .table)
        // A table inside a block quote is still a table.
        let quotedTable = RoomAgentMarkdownBlock.parse("> | A | B |\n> |---|---|\n> | c | d |")
        precondition(quotedTable?.first?.style == .table)
        precondition(quotedTable?.first?.table?.header.map { String($0.characters) } == ["A", "B"])
        precondition(quotedTable?.first?.table?.rows.map { $0.map { String($0.characters) } } == [["c", "d"]])
        // A quoted line with pipes but no alignment row under it stays a quote.
        precondition(RoomAgentMarkdownBlock.parse("> | A | B |\n> plain text")?.first?.style != .table)
        precondition(RoomAgentMarkdownBlock.parse("````\n```\n````")?.first?.language == nil)
        let quoted = RoomAgentMarkdownBlock.parse("> ```py\n> x\n> ```\n\n```py\ny\n```")
        precondition(quoted?.count == 2)
        precondition(quoted?[0].language == "py" && quoted?[1].language == "py")
        precondition(RoomAgentMarkdownBlock.parse("````swift\nlet x = 1\n````")?.first?.language == "swift")
        let orderedCode = RoomAgentMarkdownBlock.parse("    plain\n\n```swift title\nlet x = 1\n```")
        precondition(orderedCode?.count == 2)
        precondition(orderedCode?[0].language == nil && orderedCode?[1].language == "swift")
        precondition(quotedTable?.first?.isQuote == true)

        let richTable = RoomAgentMarkdownBlock.parse("""
        [project]: https://example.com

        | Path | Notes |
        | ---- | ----: |
        | `C:\\tmp` | [Project][project] |
        | | **Important** |
        """)?.first?.table
        precondition(richTable.map { String($0.rows[0][0].characters) } == "C:\\tmp")
        precondition(richTable?.rows[0][1].runs.first?.link?.absoluteString == "https://example.com")
        precondition(richTable?.rows[1][0].characters.isEmpty == true)
        precondition(richTable?.rows[1][1].runs.first?.inlinePresentationIntent?.contains(.stronglyEmphasized) == true)

        // Code highlighting: concatenating the tokens must return the source exactly.
        func checkRoundTrip(_ source: String, _ language: String?) -> [RoomAgentCodeToken] {
            let tokens = RoomAgentCodeHighlighter.tokens(in: source, language: language)
            precondition(tokens.map(\.text).joined() == source, "round trip failed for \(language ?? "nil")")
            return tokens
        }

        let swiftTokens = checkRoundTrip("let x = 1 // note\nprint(\"hi\")", "swift")
        precondition(swiftTokens.contains(.init(kind: .keyword, text: "let")))
        precondition(swiftTokens.contains(.init(kind: .number, text: "1")))
        precondition(swiftTokens.contains(.init(kind: .comment, text: "// note")))
        precondition(swiftTokens.contains(.init(kind: .string, text: "\"hi\"")))

        // A comment marker inside a string stays part of the string.
        let urlTokens = checkRoundTrip("let u = \"https://example.com\"", "swift")
        precondition(urlTokens.contains(.init(kind: .string, text: "\"https://example.com\"")))
        precondition(!urlTokens.contains { $0.kind == .comment })

        // Escaped quotes do not end the string early.
        let escapedTokens = checkRoundTrip("let s = \"a\\\"b\"", "swift")
        precondition(escapedTokens.contains(.init(kind: .string, text: "\"a\\\"b\"")))

        precondition(checkRoundTrip("x = 1 # note", "python").contains(.init(kind: .comment, text: "# note")))
        precondition(checkRoundTrip("SELECT * FROM t -- note", "sql").contains(.init(kind: .comment, text: "-- note")))
        precondition(checkRoundTrip("/* a */ let b = 2", "swift").contains(.init(kind: .comment, text: "/* a */")))
        precondition(checkRoundTrip("let a = 0x1F", "swift").contains(.init(kind: .number, text: "0x1F")))
        precondition(checkRoundTrip("x = 1.", "swift").contains(.init(kind: .number, text: "1")))
        // Two dots are not one number.
        let dotted = checkRoundTrip("v = 1.2.3", "swift")
        precondition(dotted.contains(.init(kind: .number, text: "1.2")))
        precondition(!dotted.contains(.init(kind: .number, text: "1.2.3")))
        // HTML comments are not /* */ comments; CSS ones still are.
        precondition(!checkRoundTrip("<!-- a -->", "html").contains { $0.kind == .comment })
        precondition(checkRoundTrip("/* a */ b", "css").contains(.init(kind: .comment, text: "/* a */")))

        // Names: a name directly followed by `(` reads as a call, and a capitalised name that
        // is not a call reads as a type. Both must round-trip and keep their own kind.
        precondition(checkRoundTrip("URLSession", "swift").map(\.kind) == [.type])
        precondition(checkRoundTrip("print(x)", "swift").first == .init(kind: .call, text: "print"))
        precondition(checkRoundTrip("print (x)", "swift").first == .init(kind: .call, text: "print"))
        // The call rule wins over capitalisation, so Go and C# exports are calls, not types.
        precondition(checkRoundTrip("fmt.Println(x)", "go").contains(.init(kind: .call, text: "Println")))
        precondition(checkRoundTrip("Console.WriteLine(x)", "cs").contains(.init(kind: .call, text: "WriteLine")))
        // A constructor is a call too; the type colour needs a name with no parenthesis after it.
        precondition(checkRoundTrip("MyClass(x)", "py").first == .init(kind: .call, text: "MyClass"))
        precondition(checkRoundTrip("MyClass.x", "py").first == .init(kind: .type, text: "MyClass"))
        // A keyword stays a keyword even when it is followed by `(`.
        precondition(checkRoundTrip("if (x)", "swift").first == .init(kind: .keyword, text: "if"))
        // An all-caps name is a constant as often as it is a type, so it stays plain — unless it
        // is actually called, which settles it.
        precondition(checkRoundTrip("MAX_COUNT", "swift").map(\.kind) == [.plain])
        precondition(checkRoundTrip("A", "swift").map(\.kind) == [.plain])
        precondition(checkRoundTrip("MAX_COUNT(x)", "swift").first == .init(kind: .call, text: "MAX_COUNT"))
        // The probe only skips spaces, so a newline before the parenthesis is not a call.
        // (Adjacent plain spans merge, so this checks the kind rather than the token text.)
        precondition(!checkRoundTrip("print\n(x)", "swift").contains { $0.kind == .call })
        // Capitalised literals are not types: Python and Rust list theirs as keywords, and the
        // numeric value names take the number colour in the languages that colour names at all.
        precondition(checkRoundTrip("x = True", "py").contains(.init(kind: .keyword, text: "True")))
        precondition(checkRoundTrip("let v = Some(x)", "rs").contains(.init(kind: .keyword, text: "Some")))
        precondition(checkRoundTrip("NaN", "js").map(\.kind) == [.number])
        precondition(checkRoundTrip("Infinity", "js").map(\.kind) == [.number])
        precondition(checkRoundTrip("Double.NaN", "java").contains(.init(kind: .number, text: "NaN")))
        // A PHP variable is `$` plus a name, and `$` is not an identifier character, so the
        // name after it stays plain instead of reading as a type or a call. A method after `->`
        // is still a call, and `$$foo` is still a variable.
        let phpVariables = checkRoundTrip("$Foo $foo(1)", "php")
        precondition(!phpVariables.contains { $0.kind == .type || $0.kind == .call })
        precondition(checkRoundTrip("$Foo", "php").map(\.kind) == [.plain])
        precondition(checkRoundTrip("$$foo", "php").map(\.kind) == [.plain])
        let phpMethod = checkRoundTrip("$obj->method()", "php")
        precondition(phpMethod.first == .init(kind: .plain, text: "$obj->"))
        precondition(phpMethod.contains(.init(kind: .call, text: "method")))
        // In the ECMAScript family `$` is part of the name, so `$Foo` is one identifier and
        // stays plain instead of reading as a type, `a$b` is not split, and `$foo(1)` is a call
        // to `$foo` rather than to `foo`.
        for language in ["js", "javascript", "ts", "typescript", "jsx", "tsx"] {
            precondition(checkRoundTrip("$Foo", language).map(\.kind) == [.plain], "type in \(language)")
            // `a$Foo` is the case that shows the name is not split: before the fix `Foo` after the
            // `$` read as a type. (`a$b` proves nothing — both halves were plain either way.)
            precondition(checkRoundTrip("a$Foo", language).map(\.kind) == [.plain], "split name in \(language)")
            precondition(checkRoundTrip("$foo(1)", language).first == .init(kind: .call, text: "$foo"),
                         "call in \(language)")
            // A digit after `$` belongs to the name too, so `$1` is no longer a number.
            precondition(checkRoundTrip("$1", language).map(\.kind) == [.plain], "number in \(language)")
        }
        // Ruby prefixes globals with `$` and Python does not allow it in names at all, so there
        // it stays a separator and the name after it is classified as before: a capitalised Ruby
        // global still reads as a type (a known boundary), and a shell `$1` is still a number.
        precondition(checkRoundTrip("$stdout", "rb").map(\.kind) == [.plain])
        precondition(checkRoundTrip("$Foo", "rb").contains(.init(kind: .type, text: "Foo")))
        precondition(checkRoundTrip("$foo(1)", "py").contains(.init(kind: .call, text: "foo")))
        precondition(checkRoundTrip("$1", "sh").contains(.init(kind: .number, text: "1")))
        // Constructors read as calls in Swift too, and a numeric name keeps its colour when
        // something follows it.
        precondition(checkRoundTrip("Int(x)", "swift").first == .init(kind: .call, text: "Int"))
        precondition(checkRoundTrip("URLSession(x)", "swift").first == .init(kind: .call, text: "URLSession"))
        precondition(checkRoundTrip("NaN(x)", "js").first == .init(kind: .number, text: "NaN"))
        // The receiver in front of a Go or C# call keeps its own kind.
        precondition(checkRoundTrip("fmt.Println(x)", "go").first == .init(kind: .plain, text: "fmt."))
        precondition(checkRoundTrip("Console.WriteLine(x)", "cs").first == .init(kind: .type, text: "Console"))
        // Names inside strings and comments keep the string and comment kind.
        let quotedNames = checkRoundTrip("let s = \"URLSession\" // print(x)", "swift")
        precondition(!quotedNames.contains { $0.kind == .type || $0.kind == .call })
        // SQL is written with upper-case keywords, so those match too, while its names stay plain.
        let upperSql = checkRoundTrip("SELECT Name FROM Users", "sql")
        precondition(upperSql.contains(.init(kind: .keyword, text: "SELECT")))
        precondition(upperSql.contains(.init(kind: .keyword, text: "FROM")))
        precondition(!upperSql.contains { $0.kind == .type || $0.kind == .call })
        precondition(checkRoundTrip("select 1", "sql").contains(.init(kind: .keyword, text: "select")))
        // PHP, Dart and Scala colour names but have no keyword table, so nothing there is a keyword.
        for language in ["php", "dart", "scala"] {
            let tokens = checkRoundTrip("MyClass foo(x)", language)
            precondition(!tokens.contains { $0.kind == .keyword }, "keyword in \(language)")
            precondition(tokens.contains(.init(kind: .type, text: "MyClass")))
            precondition(tokens.contains(.init(kind: .call, text: "foo")))
        }
        // Languages without the convention keep every identifier plain, numeric names included.
        for language in ["sql", "sh", "bash", "html", "css", "json", "yaml", "brainfuck"] {
            let plainNames = checkRoundTrip("URLSession print(x) NaN", language)
            precondition(!plainNames.contains { $0.kind == .type || $0.kind == .call || $0.kind == .number },
                         "names coloured in \(language)")
        }

        // An unknown language still gets strings, numbers and comments, but no keywords.
        let unknown = checkRoundTrip("let x = 1 // note", "brainfuck")
        precondition(!unknown.contains { $0.kind == .keyword })
        precondition(unknown.contains(.init(kind: .comment, text: "// note")))

        // An unterminated string or block comment must not crash or drop characters.
        _ = checkRoundTrip("let s = \"unterminated", "swift")
        _ = checkRoundTrip("/* unterminated", "swift")

        print("Agent Markdown blocks, preserved inline formatting, and original-text fallback passed.")
    }
}
