// Fixed Accessibility actions on one existing window. No global keyboard,
// mouse, clipboard, application launch or model-provided code.
import AppKit
import ApplicationServices

struct Step: Decodable {
    let action: String
    let role: String
    let name: String?
    let text: String?
}
struct Command: Decodable {
    let bundleId: String
    let window: String
    let steps: [Step]
    let verifyFill: Bool?
}
func stop(_ code: String) -> Never {
    print(code)
    exit(1)
}
func attribute(_ item: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(item, name as CFString, &value) == .success else { return nil }
    return value
}
func string(_ item: AXUIElement, _ name: String) -> String {
    return attribute(item, name) as? String ?? ""
}
func label(_ item: AXUIElement) -> String {
    let title = string(item, "AXTitle")
    return title.isEmpty ? string(item, "AXDescription") : title
}
guard AXIsProcessTrusted() else { stop("permission") }
guard let request = try? JSONDecoder().decode(Command.self, from: FileHandle.standardInput.readDataToEndOfFile()) else { stop("invalid") }
let apps = NSRunningApplication.runningApplications(withBundleIdentifier: request.bundleId)
guard apps.count == 1, let app = apps.first else { stop("application") }
let root = AXUIElementCreateApplication(app.processIdentifier)
func selectedWindow() -> AXUIElement {
    guard !app.isTerminated, let windows = attribute(root, "AXWindows") as? [AXUIElement] else { stop("window") }
    let matches = windows.filter { string($0, "AXTitle") == request.window }
    guard matches.count == 1, let window = matches.first else { stop("window") }
    return window
}
let target = selectedWindow()
func elements() -> [AXUIElement] {
    guard CFEqual(target, selectedWindow()) else { stop("changed") }
    var items = [AXUIElement]()
    var pending = [target]
    while let item = pending.popLast() {
        if string(item, "AXSubrole") == "AXSecureTextField" { continue }
        items.append(item)
        if items.count > 4000 { stop("too_large") }
        if let children = attribute(item, "AXChildren") as? [AXUIElement] {
            pending.append(contentsOf: children.reversed())
        }
    }
    return items
}
var observations = [[String:String]]()
var fillChecks = [Bool]()
for step in request.steps {
    let matches = elements().filter { string($0, "AXRole") == step.role && (step.name == nil || label($0) == step.name) }
    guard matches.count == 1, let item = matches.first else { stop("element") }
    guard CFEqual(target, selectedWindow()), let parent = attribute(item, "AXWindow"), CFEqual(parent, target) else { stop("changed") }
    switch step.action {
    case "click":
        guard AXUIElementPerformAction(item, "AXPress" as CFString) == .success else { stop("press") }
    case "fill":
        guard let text = step.text, ["AXTextArea", "AXTextField"].contains(step.role),
              AXUIElementSetAttributeValue(item, "AXValue" as CFString, text as CFString) == .success else { stop("fill") }
        if request.verifyFill == true {
            guard CFEqual(target, selectedWindow()), let current = attribute(item, "AXWindow"), CFEqual(current, target) else { stop("changed") }
            // Never disclose pre-existing or transformed text without an explicit read.
            guard let value = attribute(item, "AXValue") as? String, value.utf8.elementsEqual(text.utf8) else {
                stop("mismatch")
            }
            fillChecks.append(true)
        }
    case "read":
        guard let value = attribute(item, "AXValue") else { stop("read") }
        observations.append(["role":step.role, "value":String(String(describing: value).prefix(4000))])
    default: stop("invalid")
    }
}
var result: [String: Any] = ["completedSteps": request.steps.count, "observations": observations]
if !fillChecks.isEmpty { result["fillChecks"] = fillChecks }
let data = try JSONSerialization.data(withJSONObject: result)
FileHandle.standardOutput.write(data)
