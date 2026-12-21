import Foundation

@main
struct RoomOwnedWorkspaceDeliveryTest {
    static func main() throws {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let request = "6F1E0A8C-2A1F-4F11-9A5B-0A9D6D0B7C11"
        func message(_ json: String) throws -> SourceState.Thread.Message {
            try decoder.decode(SourceState.Thread.Message.self,
                               from: Data(json.replacingOccurrences(of: "$REQUEST", with: request).utf8))
        }

        // The server accepts a send with a queued echo. It confirms acceptance only,
        // so the pending local receipt must stay in place.
        let queued = try message("""
        {"id":"im_q","role":"user","text":"Check the build","createdAt":"2026-12-20T00:00:00Z","queued":true,"executionState":"waiting-agent","outgoingClientId":"$REQUEST"}
        """)
        precondition(queued.queued == true && queued.executionState == "waiting-agent" && queued.replyRetryRunId == nil)
        precondition(!queued.confirmsAgentReceipt(request))
        precondition(queued.echoesPendingAgentMessage(request))
        precondition(RoomOwnedWorkspaceState(queued: queued.queued, executionState: queued.executionState) == .waitingAgent)

        // A rejected or unverified acceptance still keeps queued: true in account_im_events.
        let failed = try message("""
        {"id":"im_q","role":"user","text":"Check the build","createdAt":"2026-12-20T00:00:00Z","queued":true,"executionState":"failed","outgoingClientId":"$REQUEST"}
        """)
        precondition(!failed.confirmsAgentReceipt(request))
        precondition(failed.echoesPendingAgentMessage(request))
        precondition(RoomOwnedWorkspaceState(queued: failed.queued, executionState: failed.executionState) == .failed)

        let unchecked = try message("""
        {"id":"im_q","role":"user","text":"Check the build","createdAt":"2026-12-20T00:00:00Z","queued":true,"executionState":"needs-check","outgoingClientId":"$REQUEST"}
        """)
        precondition(!unchecked.confirmsAgentReceipt(request))
        precondition(RoomOwnedWorkspaceState(queued: unchecked.queued, executionState: unchecked.executionState) == .needsCheck)

        // Once the source commits the row, the receipt resolves even if the run failed.
        let committedFailed = try message("""
        {"id":"im_q","role":"user","text":"Check the build","createdAt":"2026-12-20T00:00:00Z","executionState":"failed","replyRetryRunId":"run_retry","outgoingClientId":"$REQUEST"}
        """)
        precondition(committedFailed.queued == nil)
        precondition(committedFailed.confirmsAgentReceipt(request))
        precondition(!committedFailed.echoesPendingAgentMessage(request))
        precondition(committedFailed.replyRetryRunId == "run_retry")
        precondition(RoomOwnedWorkspaceState(queued: committedFailed.queued, executionState: committedFailed.executionState) == .failed)

        let committed = try message("""
        {"id":"im_done","role":"user","text":"Check the build","createdAt":"2026-12-20T00:00:00Z","outgoingClientId":"$REQUEST"}
        """)
        precondition(committed.confirmsAgentReceipt(request) && !committed.echoesPendingAgentMessage(request))
        precondition(RoomOwnedWorkspaceState(queued: committed.queued, executionState: committed.executionState) == nil)

        let other = try message("""
        {"id":"im_other","role":"user","text":"Another device","createdAt":"2026-12-20T00:00:00Z","queued":true,"outgoingClientId":"OTHER"}
        """)
        precondition(!other.confirmsAgentReceipt(request) && !other.echoesPendingAgentMessage(request))

        let assistant = try message("""
        {"id":"im_a","role":"assistant","text":"Done","createdAt":"2026-12-20T00:00:00Z","outgoingClientId":"$REQUEST"}
        """)
        precondition(!assistant.confirmsAgentReceipt(request) && !assistant.echoesPendingAgentMessage(request))

        // Persisted local history from before these fields existed still decodes.
        let legacy = try decoder.decode(RoomMessage.self, from: Data(#"{"id":"m1","text":"Hi","sender":"You","isMine":true,"isAgent":false,"textAttachments":[],"friendReactions":[],"sharedRequestWithdrawn":false}"#.utf8))
        precondition(legacy.queued == nil && legacy.executionState == nil && legacy.replyRetryRunId == nil)
        precondition(legacy.ownedWorkspaceStatus == nil && !legacy.hidesForPendingAgentReceipt(request))

        let queuedRow = RoomMessage(id: "im_q", text: "Check the build", sender: "You", isMine: true, time: nil,
                                    outgoingClientID: request, queued: true, executionState: "waiting-agent")
        precondition(queuedRow.hidesForPendingAgentReceipt(request))
        precondition(!queuedRow.hidesForPendingAgentReceipt("OTHER"))
        precondition(queuedRow.ownedWorkspaceStatus == RoomOwnedWorkspaceState.waitingAgent.label)

        let committedRow = RoomMessage(id: "im_done", text: "Check the build", sender: "You", isMine: true, time: nil,
                                       outgoingClientID: request)
        precondition(!committedRow.hidesForPendingAgentReceipt(request))
        precondition(committedRow.ownedWorkspaceStatus == nil)

        let queuedOnlyRow = RoomMessage(id: "im_q2", text: "Queued", sender: "You", isMine: true, time: nil,
                                        outgoingClientID: "OTHER", queued: true)
        precondition(queuedOnlyRow.ownedWorkspaceStatus == RoomOwnedWorkspaceState.queued.label)

        let otherRow = RoomMessage(id: "im_other", text: "Queued", sender: "Friend", isMine: false, time: nil,
                                   outgoingClientID: request, queued: true, executionState: "waiting-agent")
        precondition(!otherRow.hidesForPendingAgentReceipt(request))
        precondition(otherRow.ownedWorkspaceStatus == nil)

        let failedRow = RoomMessage(id: "im_f", text: "Check the build", sender: "You", isMine: true, time: nil,
                                    queued: false, executionState: "failed", replyRetryRunId: "run_retry")
        precondition(failedRow.ownedWorkspaceStatus == RoomOwnedWorkspaceState.failed.label)
        let encoded = try JSONEncoder().encode(failedRow)
        let decoded = try JSONDecoder().decode(RoomMessage.self, from: encoded)
        precondition(decoded.queued == false && decoded.executionState == "failed" && decoded.replyRetryRunId == "run_retry")

        precondition(RoomOwnedWorkspaceState(queued: true, executionState: nil) == .queued)
        precondition(RoomOwnedWorkspaceState(queued: true, executionState: "unknown") == .queued)
        precondition(RoomOwnedWorkspaceState(queued: false, executionState: "waiting-login") == .waitingLogin)
        precondition(RoomOwnedWorkspaceState(queued: nil, executionState: nil) == nil)

        let threadEcho = try decoder.decode(SourceState.Thread.self, from: Data("""
        {"id":"scout","agentId":"pile-in-scout","title":"Scout","messages":[
          {"id":"im_q","role":"user","text":"Check the build","createdAt":"2026-12-20T00:00:00Z","queued":true,"executionState":"waiting-agent","outgoingClientId":"$REQUEST"}
        ]}
        """.utf8))
        let echoState = RoomOwnedWorkspaceState(queued: threadEcho.messages?.first?.queued,
                                                 executionState: threadEcho.messages?.first?.executionState)
        precondition(echoState == .waitingAgent)

        // Terminal delivery states decide whether Retry can create a fresh request
        // or must give way to checking the source and removing the local copy.
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "delivered", messageId: "source-message") == .delivered)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "delivered") == .checkOnSource)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "delivered", messageId: "") == .checkOnSource)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "queued") == .accepted)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "delivering") == .accepted)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "unavailable") == .retryWithNewRequest)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "canceled") == .retryWithNewRequest)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "unknown") == .checkOnSource)
        precondition(RoomOwnedDeliveryDisposition(deliveryState: "future-state") == .checkOnSource)

        var sendState = RoomOwnedSendState()
        sendState.apply(RoomOwnedDeliveryDisposition(deliveryState: "queued"))
        precondition(sendState.accepted && !sendState.terminal)
        sendState.apply(RoomOwnedDeliveryDisposition(deliveryState: "unknown"))
        precondition(!sendState.accepted && sendState.terminal)
        sendState.apply(RoomOwnedDeliveryDisposition(deliveryState: "queued"))
        precondition(sendState.accepted && !sendState.terminal)
        sendState.apply(RoomOwnedDeliveryDisposition(deliveryState: "unavailable"))
        precondition(!sendState.accepted && !sendState.terminal)

        let reply = RoomMessage(id: "assistant", text: "OK", sender: "A", isMine: false, time: nil,
                                attributedQuoteSource: "A · OK")
        let restored = try decoder.decode(RoomMessage.self, from: JSONEncoder().encode(reply))
        precondition(restored.text == "OK" && restored.attributedQuoteSource == "A · OK")
        let mine = RoomMessage(id: "user", text: "OK", sender: "You", isMine: true, time: nil)
        precondition(mine.quotedReply("Yes") == "> OK\n\nYes")
        precondition(restored.quotedReply("Yes") == "> A · OK\n\nYes")
        print("RoomOwnedWorkspaceDeliveryTest passed")
    }
}
