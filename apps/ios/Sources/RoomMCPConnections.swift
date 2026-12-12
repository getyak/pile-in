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

        // The Mac's built-in catalog currently supplies Chinese copy to every client.
        var displayName: String { id == "exa" ? "Exa" : name }

        var detail: String {
            switch id {
            case "deepwiki": String(localized: "Public repo docs")
            case "exa": String(localized: "Web search")
            case "notion": String(localized: "Pages and databases")
            case "linear": String(localized: "Issues and projects")
            case "gitlab": String(localized: "Projects and merge requests")
            case "sentry": String(localized: "Errors and issues")
            case "supabase": String(localized: "Projects and databases")
            case "github": String(localized: "Repos and pull requests")
            default: description
            }
        }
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
    let presetId: String?
    let errorCode: String?
    let retryable: Bool?

    var isActive: Bool { ["waiting", "callback_received", "exchanging"].contains(state) }

    var browserURL: URL? {
        guard let url = authorizationUrl, url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return nil }
        return url
    }

    var failureMessage: String {
        if state == "expired" { return String(localized: "Authorization expired. Start again.") }
        if errorCode == "access_denied" { return String(localized: "Access denied. Check the account and permissions in your browser.") }
        if retryable == false { return String(localized: "This service does not accept the requested permissions or sign-in method.") }
        return message ?? String(localized: "Authorization failed. Try again.")
    }
}

struct RoomMCPConnectionsView: View {
    let store: RoomStore
    let workspace: RoomSource

    private struct Failure {
        let presetID: String?
        let message: String
    }

    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var catalog: RoomMCPCatalog?
    @State private var flow: RoomMCPOAuthFlow?
    @State private var flowPresetID: String?
    @State private var pendingPreset: RoomMCPCatalog.Preset?
    @State private var token = ""
    @State private var failure: Failure?
    @State private var busyPresetID: String?
    @State private var cancelling = false
    @State private var refreshing = false

    var body: some View {
        List {
            if let failure, failure.presetID == nil {
                failureLabel(failure.message)
                if flow?.isActive != true {
                    Button("Try again") { Task { await reload() } }
                }
            }
            if let flow, flowPresetID == nil {
                if flow.isActive {
                    Section("Browser authorization") { authorizationStatus(flow) }
                } else if flow.state == "cancelled" {
                    Text("Authorization cancelled").foregroundStyle(.secondary)
                }
            }
            if let catalog {
                let connected = catalog.presets.filter(\.isConnected)
                let available = catalog.presets.filter { !$0.isConnected }
                if !connected.isEmpty {
                    Section("Connected") {
                        serviceRows(connected, catalog: catalog)
                    }
                }
                if !available.isEmpty {
                    Section("Available services") {
                        serviceRows(available, catalog: catalog)
                    }
                }
                if catalog.presets.isEmpty {
                    ContentUnavailableView("No services available", systemImage: "square.grid.2x2")
                } else {
                    Text("Manage Agent and chat access on \(workspace.name).")
                        .font(.footnote)
                        .foregroundStyle(RoomTheme.secondaryText)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                }
            } else if failure == nil {
                ProgressView("Loading services…")
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(RoomTheme.page)
        .navigationTitle("MCP connections")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("room-mcp-catalog")
        .task(id: workspace.id) { await reload() }
        .refreshable {
            guard busyPresetID == nil, !cancelling, pollingID == nil else { return }
            await reload()
        }
        .task(id: pollingID) {
            guard let pollingID else { return }
            await poll(pollingID)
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

    private func serviceRows(_ presets: [RoomMCPCatalog.Preset], catalog: RoomMCPCatalog) -> some View {
        ForEach(presets) { preset in
            let active = flowPresetID == preset.id && flow?.isActive == true
            let needsHTTPS = !preset.isConnected && preset.auth != "none" && !catalog.browserAuthorization
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 12) {
                    MCPServiceIcon(id: preset.id)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(preset.displayName).font(.body.weight(.semibold))
                        Text(preset.detail).font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityElement(children: .combine)
                    if !typeSize.isAccessibilitySize && !active && !needsHTTPS {
                        Spacer(minLength: 0)
                        action(for: preset)
                    }
                }
                if let flow, active {
                    authorizationStatus(flow)
                } else if needsHTTPS {
                    Label("This connection requires HTTPS on your Mac.", systemImage: "lock")
                        .font(.footnote).foregroundStyle(RoomTheme.secondaryText)
                } else if typeSize.isAccessibilitySize {
                    action(for: preset)
                }
                if let failure, failure.presetID == preset.id {
                    failureLabel(failure.message)
                } else if flowPresetID == preset.id && flow?.state == "cancelled" {
                    Text("Authorization cancelled").font(.footnote).foregroundStyle(RoomTheme.secondaryText)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .listRowInsets(EdgeInsets(top: 13, leading: 16, bottom: 13, trailing: 16))
            .listRowBackground(RoomTheme.surface)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("room-mcp-preset-" + preset.id)
        }
    }

    @ViewBuilder
    private func action(for preset: RoomMCPCatalog.Preset) -> some View {
        if preset.isConnected {
            Image(systemName: "checkmark.circle.fill")
                .font(.title3)
                .foregroundStyle(RoomTheme.online)
                .accessibilityLabel("Connected")
        } else if busyPresetID == preset.id {
            ProgressView().accessibilityLabel("Connecting…")
        } else {
            let title: LocalizedStringKey = preset.authorization != nil ? "Reconnect" : "Connect"
            Button {
                if preset.auth == "token" { pendingPreset = preset }
                else if preset.auth == "oauth" { Task { await authorize(preset) } }
                else { Task { await connect(preset) } }
            } label: {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 13)
                    .padding(.vertical, 7)
                    .background(RoomTheme.avatarSurface, in: Capsule())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(RoomTheme.accent)
            .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: true)
            .disabled(busyPresetID != nil || flow?.isActive == true || refreshing)
            .accessibilityLabel(Text("\(Text(title)) \(preset.displayName)"))
            .accessibilityHint(preset.auth == "oauth" ? Text("Authorize in browser") : Text(""))
            .accessibilityIdentifier("room-mcp-connect-" + preset.id)
        }
    }

    private func authorizationStatus(_ current: RoomMCPOAuthFlow) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if failure != nil {
                Button("Check authorization again") { failure = nil }
            } else if current.state == "waiting" {
                Label("Complete authorization in your browser, then return to Pile In.", systemImage: "safari")
                    .foregroundStyle(RoomTheme.secondaryText)
            } else {
                ProgressView("Verifying the connection…")
            }
            if current.state == "waiting" {
                let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 16))
                layout {
                    if let url = current.browserURL {
                        Button("Open browser again") { openURL(url) }
                    }
                    Button("Cancel authorization", role: .cancel) { Task { await cancel(current) } }
                        .disabled(cancelling)
                        .accessibilityIdentifier("room-mcp-cancel")
                }
            }
        }
        .font(.subheadline)
        .buttonStyle(.borderless)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-mcp-authorization")
    }

    private func failureLabel(_ message: String) -> some View {
        Label(message, systemImage: "exclamationmark.circle.fill")
            .font(.footnote)
            .foregroundStyle(RoomTheme.danger)
            .accessibilityIdentifier("room-mcp-error")
    }

    private var showingToken: Binding<Bool> {
        Binding(get: { pendingPreset != nil }, set: { if !$0 { clearToken() } })
    }

    private var pollingID: String? {
        guard scenePhase == .active, flow?.isActive == true, failure == nil, !cancelling else { return nil }
        return flow?.id
    }

    private func clearToken() {
        pendingPreset = nil
        token = ""
    }

    private func reload() async {
        guard !refreshing else { return }
        refreshing = true
        defer { refreshing = false }
        do {
            let value = try await store.mcpRequest(RoomMCPCatalog.self, workspace.id, "mcp")
            catalog = value
            let previousPreset = value.flow?.id == flow?.id ? flowPresetID : nil
            let presetID = value.flow?.presetId ?? previousPreset
            flowPresetID = value.flow == nil ? nil : value.presets.first { $0.id == presetID }?.id
            flow = value.flow
            failure = nil
        } catch { report(error, presetID: nil) }
    }

    private func report(_ error: Error, presetID: String?) {
        guard !Task.isCancelled, !(error is CancellationError), (error as? URLError)?.code != .cancelled else { return }
        failure = Failure(presetID: presetID, message: error.localizedDescription)
    }

    private func connect(_ preset: RoomMCPCatalog.Preset, token: String? = nil) async {
        guard busyPresetID == nil, flow?.isActive != true else { return }
        busyPresetID = preset.id
        flow = nil
        flowPresetID = nil
        failure = nil
        defer { busyPresetID = nil }
        do {
            catalog = try await store.connectMCPPreset(workspace.id, presetID: preset.id, token: token)
        } catch { report(error, presetID: preset.id) }
    }

    private func authorize(_ preset: RoomMCPCatalog.Preset) async {
        guard busyPresetID == nil, flow?.isActive != true else { return }
        busyPresetID = preset.id
        flow = nil
        flowPresetID = nil
        failure = nil
        defer { busyPresetID = nil }
        do {
            let started = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, "mcp/oauth", body: ["presetId": preset.id])
            flowPresetID = preset.id
            flow = started
            if let url = started.browserURL { openURL(url) }
        } catch {
            if let transportError = error as? URLError, [.timedOut, .networkConnectionLost].contains(transportError.code) {
                await reload()
                if flow?.isActive == true {
                    flowPresetID = flow?.presetId ?? preset.id
                    return
                }
            }
            report(error, presetID: preset.id)
        }
    }

    private func poll(_ id: String) async {
        let path = "mcp/oauth/" + id
        do {
            while !Task.isCancelled, flow?.id == id {
                var result = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, path)
                guard flow?.id == id, !Task.isCancelled else { return }
                if result.state == "callback_received" {
                    flow = result
                    result = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, path + "/complete", body: [:])
                    guard flow?.id == id, !Task.isCancelled else { return }
                }
                if result.state == "ready" {
                    await reload()
                    return
                }
                flow = result
                if !result.isActive {
                    if result.state != "cancelled" { failure = Failure(presetID: flowPresetID, message: result.failureMessage) }
                    return
                }
                try await Task.sleep(for: .seconds(2))
            }
        } catch { report(error, presetID: flowPresetID) }
    }

    private func cancel(_ current: RoomMCPOAuthFlow) async {
        guard !cancelling else { return }
        cancelling = true
        defer { cancelling = false }
        do {
            flow = try await store.mcpRequest(RoomMCPOAuthFlow.self, workspace.id, "mcp/oauth/" + current.id + "/cancel", body: [:])
            failure = nil
        } catch { report(error, presetID: flowPresetID) }
    }
}

private struct MCPServiceIcon: View {
    let id: String

    private var style: (symbol: String, color: Color) {
        switch id {
        case "deepwiki": ("book.fill", .blue)
        case "exa": ("globe", .cyan)
        case "notion": ("doc.text.fill", .black)
        case "linear": ("circle.lefthalf.filled", .indigo)
        case "gitlab": ("arrow.triangle.branch", .orange)
        case "sentry": ("waveform.path.ecg", .purple)
        case "supabase": ("bolt.fill", .mint)
        case "github": ("chevron.left.forwardslash.chevron.right", Color(white: 0.21))
        default: ("puzzlepiece.extension.fill", .teal)
        }
    }

    var body: some View {
        Image(systemName: style.symbol)
            .font(.system(size: 19, weight: .medium))
            .foregroundStyle(.white)
            .frame(width: 40, height: 40)
            .background(style.color.gradient, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            .accessibilityHidden(true)
    }
}
