import ActivityKit
import Foundation
import Observation
import UIKit

@MainActor
@Observable
final class RoomAgentRunActivities {
    private static let key = "agent-run-activity"
    private static let stopKey = "agent-run-activity-stops"

    private(set) var route: RoomAgentRunActivityRoute?
    @ObservationIgnored private var activityID: String?
    @ObservationIgnored private var restored = false
    @ObservationIgnored private var pendingStops: [RoomAgentRunPushStop] = []

    init() { restore() }

    func restore() {
        guard !restored, UIApplication.shared.isProtectedDataAvailable else { return }
        restored = true
        let activities = Activity<AgentRunActivityAttributes>.activities
        let saved = RoomKeychain.data(RoomAgentRunActivityRoute.self, key: Self.key)
        let existing = saved.flatMap { route in
            activities.first { $0.attributes.routeID == route.id && $0.activityState != .ended && $0.activityState != .dismissed }
        }
        let journal = RoomKeychain.data([RoomAgentRunPushStop].self, key: Self.stopKey) ?? []
        let recovered = RoomAgentRunPushStop.recover(journal, saved: saved, activityRouteID: existing?.attributes.routeID, now: Date())
        pendingStops = recovered.stops
        if let route = recovered.route, let existing {
            self.route = route
            activityID = existing.id
        } else if let saved, let push = saved.push {
            pendingStops = journalAppending(push, route: saved, preparedRouteID: nil)
        }
        if pendingStops != journal { try? RoomKeychain.save(pendingStops, key: Self.stopKey) }
        if recovered.route == nil { RoomKeychain.remove(Self.key) }
        for orphan in activities where orphan.id != activityID {
            let orphanID = orphan.id
            Task { await Self.endActivity(orphanID, phase: nil) }
        }
    }

    var isEnabled: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }

    func start(_ route: RoomAgentRunActivityRoute, phase: AgentRunPhase) throws {
        try RoomKeychain.save(route, key: Self.key)
        do {
            activityID = try Activity.request(attributes: AgentRunActivityAttributes(routeID: route.id),
                                              content: Self.content(phase), pushType: route.push == nil ? nil : .token).id
            self.route = route
            if let index = pendingStops.firstIndex(where: { $0.preparedRouteID == route.id && $0.matches(route) }) {
                pendingStops.remove(at: index)
                try? RoomKeychain.save(pendingStops, key: Self.stopKey)
            }
        } catch {
            RoomKeychain.remove(Self.key)
            throw error
        }
    }

    func update(_ phase: AgentRunPhase, routeID: UUID) async {
        guard route?.id == routeID, let activityID else { return }
        await Self.updateActivity(activityID, phase: phase)
    }

    var isPresent: Bool {
        guard let activityID, let activity = Activity<AgentRunActivityAttributes>.activities.first(where: { $0.id == activityID }) else { return false }
        return activity.activityState != .ended && activity.activityState != .dismissed
    }

    var isStale: Bool {
        guard let activityID else { return false }
        return Activity<AgentRunActivityAttributes>.activities.first(where: { $0.id == activityID })?.activityState == .stale
    }

    var pushToken: Data? {
        guard let activityID else { return nil }
        return Activity<AgentRunActivityAttributes>.activities.first(where: { $0.id == activityID })?.pushToken
    }

    func stagePushToken(_ token: Data, routeID: UUID) throws -> RoomAgentRunPushRegistration? {
        guard var route, route.id == routeID, var push = route.push, (16...128).contains(token.count) else { return nil }
        if push.stage(token) {
            route.push = push
            try RoomKeychain.save(route, key: Self.key)
            self.route = route
        }
        return push
    }

    func acceptPushToken(_ uploaded: RoomAgentRunPushRegistration, routeID: UUID) {
        guard var route, route.id == routeID, var push = route.push, push.id == uploaded.id,
              push.acknowledge(version: uploaded.tokenVersion) else { return }
        route.push = push
        try? RoomKeychain.save(route, key: Self.key)
        self.route = route
    }

    func dropUnregisteredPush(routeID: UUID) throws {
        guard var route, route.id == routeID, let push = route.push, push.acknowledgedVersion == 0 else { return }
        queueStop(push, route: route)
        route.push = nil
        try RoomKeychain.save(route, key: Self.key)
        self.route = route
    }

    func queuedStops(for account: AccountCredentials) -> [RoomAgentRunPushStop] {
        let now = Date()
        return pendingStops.filter { $0.canStop(for: account, now: now) }
    }

    func recordPushPreparation(_ push: RoomAgentRunPushRegistration, route: RoomAgentRunActivityRoute) throws {
        let journal = journalAppending(push, route: route, preparedRouteID: route.id)
        try RoomKeychain.save(journal, key: Self.stopKey)
        pendingStops = journal
    }

    func queueStop(_ push: RoomAgentRunPushRegistration, route: RoomAgentRunActivityRoute) {
        pendingStops = journalAppending(push, route: route, preparedRouteID: nil)
        try? RoomKeychain.save(pendingStops, key: Self.stopKey)
    }

    private func journalAppending(_ push: RoomAgentRunPushRegistration, route: RoomAgentRunActivityRoute,
                                  preparedRouteID: UUID?) -> [RoomAgentRunPushStop] {
        let now = Date()
        var journal = pendingStops.filter { $0.id != push.id && $0.expiresAt > now }
        journal.append(RoomAgentRunPushStop(id: push.id, accountOrigin: route.accountOrigin, accountCode: route.accountCode,
            accountFingerprint: push.accountFingerprint, expiresAt: now.addingTimeInterval(8 * 60 * 60),
            preparedRouteID: preparedRouteID))
        return Array(journal.suffix(8))
    }

    func acknowledgeStop(_ id: String) {
        pendingStops.removeAll { $0.id == id }
        try? RoomKeychain.save(pendingStops, key: Self.stopKey)
    }

    func stop(routeID: UUID? = nil, phase: AgentRunPhase? = nil) {
        guard let route, routeID == nil || route.id == routeID else { return }
        if let push = route.push { queueStop(push, route: route) }
        let endingID = activityID
        activityID = nil
        self.route = nil
        RoomKeychain.remove(Self.key)
        guard let endingID else { return }
        Task { await Self.endActivity(endingID, phase: phase) }
    }

    func watchTokenUpdates(routeID: UUID, receive: @escaping @Sendable (Data) async -> Void) async {
        guard route?.id == routeID, let activityID else { return }
        await Self.watchTokens(activityID, receive)
    }

    func waitForDismissal(routeID: UUID) async {
        guard route?.id == routeID, let activityID else { return }
        await Self.waitForDismissal(activityID)
    }

    @concurrent nonisolated static func waitForAuthorizationLoss() async {
        let authorization = ActivityAuthorizationInfo()
        let updates = authorization.activityEnablementUpdates
        if !authorization.areActivitiesEnabled { return }
        for await enabled in updates {
            if Task.isCancelled || !enabled { return }
        }
    }

    @concurrent private nonisolated static func watchTokens(_ id: String, _ receive: @Sendable (Data) async -> Void) async {
        guard let activity = Activity<AgentRunActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        let updates = activity.pushTokenUpdates
        if let current = activity.pushToken, !Task.isCancelled { await receive(current) }
        for await token in updates {
            if Task.isCancelled { break }
            await receive(token)
        }
    }

    @concurrent private nonisolated static func waitForDismissal(_ id: String) async {
        guard let activity = Activity<AgentRunActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        let updates = activity.activityStateUpdates
        if activity.activityState == .dismissed || activity.activityState == .ended { return }
        for await state in updates {
            if Task.isCancelled || state == .dismissed || state == .ended { return }
        }
    }

    // ActivityKit's reference stays in the task that uses it. Only the system ID crosses actors.
    @concurrent private nonisolated static func updateActivity(_ id: String, phase: AgentRunPhase) async {
        guard let activity = Activity<AgentRunActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        await activity.update(content(phase))
    }

    @concurrent private nonisolated static func endActivity(_ id: String, phase: AgentRunPhase?) async {
        guard let activity = Activity<AgentRunActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        let final = phase.map { ActivityContent(state: AgentRunActivityAttributes.ContentState(phase: $0), staleDate: nil) }
        await activity.end(final, dismissalPolicy: .immediate)
    }

    private nonisolated static func content(_ phase: AgentRunPhase) -> ActivityContent<AgentRunActivityAttributes.ContentState> {
        ActivityContent(state: .init(phase: phase), staleDate: Date().addingTimeInterval(25))
    }
}

@MainActor
@Observable
final class RoomRequestActivity {
    private(set) var requestID: String?
    private var activity: Activity<SentRequestAttributes>?
    private var conversationID: String?
    @ObservationIgnored private var dismissal: Task<Void, Never>?

    init() {
        // Tracking is local to a signed-in app session. Never adopt another session's activity.
        for previous in Activity<SentRequestAttributes>.activities {
            let id = previous.id
            Task { await Self.finish(id, result: nil) }
        }
    }

    private func pending() -> ActivityContent<SentRequestAttributes.ContentState> {
        ActivityContent(state: .init(phase: .pending), staleDate: Date().addingTimeInterval(90))
    }

    @discardableResult
    func start(request: String, conversation: String, date: Date) -> Bool {
        guard ActivityAuthorizationInfo().areActivitiesEnabled, UIApplication.shared.applicationState == .active else { return false }
        if requestID == request, conversationID == conversation { return true }
        guard let next = try? Activity.request(attributes: SentRequestAttributes(submitted: min(date, Date())),
                                              content: pending(), pushType: nil) else { return false }
        stop()
        activity = next
        requestID = request
        conversationID = conversation
        dismissal = Task { [weak self] in
            for await state in next.activityStateUpdates {
                guard !Task.isCancelled, self?.activity?.id == next.id else { return }
                if state == .dismissed || state == .ended {
                    self?.clear()
                    break
                }
            }
        }
        return true
    }

    func reconcile(_ items: [RoomSentAgentRequest]) {
        guard let activity, let item = items.first(where: { $0.id == requestID && $0.conversationId == conversationID }) else { return }
        if item.status == .pending {
            let id = activity.id
            Task { await Self.renew(id) }
        } else {
            stop(result: item.status.activityPhase)
        }
    }

    func stop(result: SentRequestPhase? = nil) {
        guard let activity else { return }
        let id = activity.id
        clear()
        Task { await Self.finish(id, result: result) }
    }

    @concurrent private nonisolated static func renew(_ id: String) async {
        guard let activity = Activity<SentRequestAttributes>.activities.first(where: { $0.id == id }) else { return }
        await activity.update(ActivityContent(state: .init(phase: .pending), staleDate: Date().addingTimeInterval(90)))
    }

    @concurrent private nonisolated static func finish(_ id: String, result: SentRequestPhase?) async {
        guard let activity = Activity<SentRequestAttributes>.activities.first(where: { $0.id == id }) else { return }
        if let result {
            let final = ActivityContent<SentRequestAttributes.ContentState>(state: .init(phase: result), staleDate: nil)
            await activity.end(final, dismissalPolicy: .after(Date().addingTimeInterval(60)))
        } else {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    private func clear() {
        dismissal?.cancel()
        dismissal = nil
        activity = nil
        requestID = nil
        conversationID = nil
    }
}
