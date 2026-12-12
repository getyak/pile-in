import SwiftUI

struct RoomMCPCatalog: Decodable, Sendable {
    struct Preset: Decodable, Identifiable, Sendable {
        let id: String
        let name: String
        let description: String
        let auth: String
        let connectionId: String?
        let authorization: String?

        var isConnected: Bool { connectionId != nil && authorization == nil }
    }

    let presets: [Preset]
    let browserAuthorization: Bool
    let flow: RoomMCPOAuthFlow?
}

struct RoomMCPOAuthFlow: Decodable, Sendable {
    let id: String
    let state: String
    let authorizationUrl: URL?
    let message: String?

    var isActive: Bool { ["waiting", "callback_received", "exchanging"].contains(state) }
}

struct RoomMCPConnectionsView: View {
    let store: RoomStore
    let workspace: RoomSource

    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @State private var catalog: RoomMCPCatalog?
    @State private var flow: RoomMCPOAuthFlow?
    @State private var authorizationURL: URL?
    @State private var pendingPreset: RoomMCPCatalog.Preset?
    @State private var token = ""
    @State private var error: String?
    @State private var busy = false
    @State private var pollAttempt = 0

    var body: some View {
        List {
            if let error {
                Text(error)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("room-mcp-error")
            }
            if let flow, flow.isActive {
                Section("Browser authorization") {
                    if error != nil {
                        Button("Check authorization again") {
                            error = nil
                            pollAttempt += 1
                        }
                    }
                    if flow.state == "waiting" {
                        Text("Complete authorization in your browser, then return to Pile In.")
                        if let authorizationURL {
                            Button("Open browser again") { openURL(authorizationURL) }
                        }
                        Button("Cancel authorization", role: .cancel) { Task { await cancel(flow) } }
                            .disabled(busy)
                            .accessibilityIdentifier("room-mcp-cancel")
                    } else {
                        ProgressView("Verifying the connection…")
                    }
                }
                .accessibilityIdentifier("room-mcp-authorization")
            }
            if let catalog {
                Section {
                    ForEach(catalog.presets) { preset in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(preset.name).font(.headline)
                            Text(preset.description).font(.subheadline).foregroundStyle(.secondary)
                            action(for: preset, browserAuthorization: catalog.browserAuthorization)
                        }
                        .accessibilityElement(children: .contain)
                        .accessibilityIdentifier("room-mcp-preset-" + preset.id)
                    }
                } footer: {
                    Text("Connections are saved in this Mac workspace. Agent and chat access is managed on the Mac.")
                }
            } else if error == nil {
                ProgressView()
            } else {
                Button("Retry") { Task { await reload() } }
            }
        }
        .navigationTitle("MCP connections")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("room-mcp-catalog")
        .task(id: workspace.id) { await reload() }
        .refreshable { await reload() }
        .task(id: shouldPoll ? pollAttempt : -1) {
            guard shouldPoll else { return }
            await poll()
        }
        .alert("Access token", isPresented: showingToken) {
            SecureField("Access token", text: $token)
                .accessibilityIdentifier("room-mcp-token")
            Button("Cancel", role: .cancel) { clearToken() }
            Button("Connect") {
                guard let preset = pendingPreset else { return }
                let credential = token.trimmingCharacters(in: .whitespacesAndNewlines)
                clearToken()
                Task { await connect(preset, token: credential) }
            }
            .disabled(token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } message: {
            Text("Enter the service’s access token to connect it to this Mac workspace.")
        }
    }

    @ViewBuilder
    private func action(for preset: RoomMCPCatalog.Preset, browserAuthorization: Bool) -> some View {
        if preset.isConnected {
            Label("Connected", systemImage: "checkmark.circle")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else if preset.auth == "oauth" && !browserAuthorization {
            Text("Browser authorization requires a paired Mac with HTTPS.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        } else {
            Button {
                if preset.auth == "token" { pendingPreset = preset }
                else if preset.auth == "oauth" { Task { await authorize(preset) } }
                else { Task { await connect(preset) } }
            } label: {
                if preset.authorization != nil { Text("Authorize again") }
                else if preset.auth == "oauth" { Text("Authorize in browser") }
                else { Text("Connect") }
            }
            .buttonStyle(.bordered)
            .disabled(busy || flow?.isActive == true)
            .accessibilityIdentifier("room-mcp-connect-" + preset.id)
        }
    }

    private var showingToken: Binding<Bool> {
        Binding(get: { pendingPreset != nil }, set: { if !$0 { clearToken() } })
    }

    private var shouldPoll: Bool { scenePhase == .active && flow?.isActive == true }

    private func clearToken() {
        pendingPreset = nil
        token = ""
    }

    private func reload() async {
        do {
            let value = try await store.mcpRequest(RoomMCPCatalog.self, workspace.id, "mcp")
            catalog = value
            if let existing = value.flow {
                flow = existing
                authorizationURL = safeBrowserURL(existing.authorizationUrl)
            }
            error = nil
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }

    private func connect(_ preset: RoomMCPCatalog.Preset, token: String? = nil) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        var input = ["presetId": preset.id]
        if let token { input["token"] = token }
        do { catalog = try await store.mcpRequest(RoomMCPCatalog.self, workspace.id, "mcp/connect", body: input) }
        catch is CancellationError {} catch { self.error = error.localizedDescription }
    }

    private func authorize(_ preset: RoomMCPCatalog.Preset) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let started = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, "mcp/oauth", body: ["presetId": preset.id])
            flow = started
            if let link = safeBrowserURL(started.authorizationUrl) {
                authorizationURL = link
                openURL(link)
            }
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }

    private func safeBrowserURL(_ url: URL?) -> URL? {
        guard let url, url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return nil }
        return url
    }

    private func poll() async {
        do {
            while let current = flow, current.isActive {
                let path = "mcp/oauth/" + current.id
                var result = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, path)
                if result.state == "callback_received" {
                    flow = result
                    result = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, path + "/complete", body: [:])
                }
                guard flow?.id == current.id, !Task.isCancelled else { return }
                if result.state == "ready" { await reload() }
                if !result.isActive && result.state != "ready" { error = result.message }
                flow = result
                if result.isActive { try await Task.sleep(for: .seconds(2)) }
            }
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }

    private func cancel(_ current: RoomMCPOAuthFlow) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            flow = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, "mcp/oauth/" + current.id + "/cancel", body: [:])
            authorizationURL = nil
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
}
