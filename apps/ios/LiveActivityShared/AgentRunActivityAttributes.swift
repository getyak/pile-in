import Foundation
#if os(iOS)
import ActivityKit
#endif

enum AgentRunPhase: String, CaseIterable, Codable, Hashable, Sendable {
    case queued, running, verifying, stopping, completed, failed, blocked, cancelled, unknown
    case waitingForInput = "waiting_for_input"

    var isTerminal: Bool {
        switch self {
        case .completed, .failed, .blocked, .cancelled: true
        default: false
        }
    }

    var title: LocalizedStringResource {
        switch self {
        case .queued: "Queued"
        case .running: "Running"
        case .waitingForInput: "Waiting for input"
        case .verifying: "Verifying"
        case .stopping: "Stopping"
        case .completed: "Completed"
        case .failed: "Failed"
        case .blocked: "Blocked"
        case .cancelled: "Cancelled"
        case .unknown: "Run status uncertain"
        }
    }

    var symbol: String {
        switch self {
        case .queued: "clock"
        case .running: "waveform"
        case .waitingForInput: "bubble.left"
        case .verifying: "checkmark.shield"
        case .stopping: "stop.circle"
        case .completed: "checkmark.circle"
        case .failed: "exclamationmark.circle"
        case .blocked: "hand.raised.circle"
        case .cancelled: "xmark.circle"
        case .unknown: "questionmark.circle"
        }
    }
}

struct AgentRunActivityPresentation {
    let title: LocalizedStringResource
    let symbol: String

    init(phase: AgentRunPhase, isStale: Bool) {
        if isStale {
            title = "Waiting for a status update"
            symbol = "clock.badge.exclamationmark"
        } else {
            title = phase.title
            symbol = phase.symbol
        }
    }
}

#if os(iOS)
struct AgentRunActivityAttributes: ActivityAttributes, Sendable {
    struct ContentState: Codable, Hashable, Sendable {
        let phase: AgentRunPhase
    }

    let routeID: UUID

    var url: URL? {
        URL(string: "agentstudio://run-activity/" + routeID.uuidString.lowercased())
    }

    static func routeID(for url: URL) -> UUID? {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "agentstudio", parts.host == "run-activity",
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.query == nil, parts.fragment == nil, parts.path.first == "/" else { return nil }
        return UUID(uuidString: String(parts.path.dropFirst()))
    }
}
#endif

enum SentRequestPhase: String, Codable, CaseIterable, Sendable {
    case pending, approved, denied, withdrawn, expired

    var symbol: String {
        switch self {
        case .pending: "clock"
        case .approved: "checkmark.circle.fill"
        case .denied: "hand.raised.fill"
        case .withdrawn: "arrow.uturn.backward"
        case .expired: "clock.badge.xmark"
        }
    }

    var title: LocalizedStringResource {
        switch self {
        case .pending: "Awaiting approval"
        case .approved: "Request approved"
        case .denied: "Access denied"
        case .withdrawn: "Request withdrawn"
        case .expired: "Request expired"
        }
    }
}

#if os(iOS)
struct SentRequestAttributes: ActivityAttributes, Sendable {
    struct ContentState: Codable, Hashable, Sendable {
        let phase: SentRequestPhase
    }
    // No account, person, Agent or message data on the Lock Screen.
    let submitted: Date
    static let url = URL(string: "agentstudio://sent-requests")!
}
#endif
