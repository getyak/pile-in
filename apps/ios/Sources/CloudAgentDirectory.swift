import SwiftUI

struct CloudReply: Decodable, Sendable {
    struct Agent: Decodable, Sendable, Identifiable { let id, name, model: String }
    struct Connection: Decodable, Sendable, Identifiable { let id, url, hint: String }
    struct Grant: Decodable, Sendable, Identifiable {
        let id, agentId, recipient: String
        let expiresAt: Int?
        let renewable, requested: Bool?
    }
    struct Turn: Decodable, Sendable {
        let client, question: String
        let answer: String?
    }
    let agents: [Agent]?
    let connections: [Connection]?
    let endpoints, models: [String]?
    let shares: [Grant]?
    let turns: [Turn]?
    let created: String?
}

struct CloudAgentDirectory: View {
    let store: RoomStore
    let actor: String
    @State private var directory: CloudReply?
    @State private var selected: CloudReply.Agent?
    @State private var creating = false
    @State private var connection = ""
    @State private var endpoint = "https://api.openai.com/v1"
    @State private var secret = ""
    @State private var models: [String] = []
    @State private var model = ""
    @State private var name = ""
    @State private var instructions = ""
    @State private var recipient = ""
    @State private var duration = "7d"
    @State private var turns: [CloudReply.Turn] = []
    @State private var draft = ""
    @State private var error = ""
    @State private var busy = false
    @State private var sharing = false
    @State private var deleting = false

    var body: some View {
        Form {
            if let agent = selected {
                Section {
                    Button("All Cloud Agents") { selected = nil; sharing = false; draft = ""; turns = []; error = "" }
                    Button(sharing ? "Chat" : "Share Agent") { sharing.toggle() }
                } header: { Text(agent.model) }
                if sharing { shares(agent) } else { chat(agent) }
            } else if creating {
                creation
            } else {
                Button { creating = true } label: { Label("Create Agent", systemImage: "plus") }
                    .accessibilityIdentifier("cloud-create")
                ForEach(directory?.agents ?? []) { agent in
                    Button { open(agent) } label: {
                        VStack(alignment: .leading) { Text(agent.name); Text(agent.model).font(.caption).foregroundStyle(.secondary) }
                    }
                }
            }
            if busy { ProgressView() }
            if !error.isEmpty { Text(error).foregroundStyle(.red) }
        }
        .disabled(busy)
        .navigationTitle(selected?.name ?? String(localized: "Cloud Agents"))
        .task { await load() }
        .task(id: turns.last?.answer == nil ? turns.last?.client : nil) {
            guard let agent = selected else { return }
            while !Task.isCancelled, turns.last != nil, turns.last?.answer == nil {
                do {
                    try await Task.sleep(for: .seconds(2))
                    let result = try await store.cloudAction("chat", actor: actor, fields: ["agentId": agent.id])
                    if selected?.id == agent.id { turns = result.turns ?? [] }
                } catch { if !Task.isCancelled { self.error = error.localizedDescription }; return }
            }
        }
    }

    private var credentials: [String: String] {
        connection.isEmpty ? ["apiKey": secret, "baseUrl": endpoint] : ["connectionId": connection]
    }

    @ViewBuilder private var creation: some View {
        Section {
            Picker("Connection", selection: $connection) {
                Text("New API key").tag("")
                ForEach(directory?.connections ?? []) { item in Text(item.url + " · ••••" + item.hint).tag(item.id) }
            }.onChange(of: connection) { secret = ""; models = []; model = "" }
            if connection.isEmpty {
                Picker("Base URL", selection: $endpoint) {
                    ForEach(directory?.endpoints ?? [endpoint], id: \.self) { Text($0).tag($0) }
                }.onChange(of: endpoint) { secret = "" }
                SecureField("API Key", text: $secret).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onChange(of: secret) { models = []; model = "" }
            }
            Button("Load models") { request("models", credentials) { result in
                models = result.models ?? []
                model = models.first { $0.hasPrefix("gpt-") } ?? models.first ?? ""
            } }.disabled(connection.isEmpty && secret.isEmpty)
        } footer: { Text("Your Pile In server stores the key encrypted and sends messages to the provider.") }
        if !models.isEmpty {
            Section {
                Picker("Model", selection: $model) { ForEach(models, id: \.self) { Text($0).tag($0) } }
                TextField("Agent name", text: $name)
                TextField("Instructions (optional)", text: $instructions, axis: .vertical)
                Button("Create and chat") {
                    var fields = credentials
                    fields["name"] = name.isEmpty ? String(model.prefix(80)) : name
                    fields["instructions"] = instructions
                    fields["model"] = model
                    fields["clientId"] = UUID().uuidString
                    request("create", fields) { result in
                        directory = result
                        selected = result.agents?.first { $0.id == result.created }
                        creating = false; secret = ""; name = ""; instructions = ""; models = []
                    }
                }
            }
        }
        Button("Cancel") { creating = false; secret = ""; models = []; error = "" }
    }

    @ViewBuilder private func chat(_ agent: CloudReply.Agent) -> some View {
        ForEach(turns, id: \.client) { turn in
            Text(turn.question).foregroundStyle(.tint)
            if let answer = turn.answer {
                if answer.isEmpty { Text("Reply failed").foregroundStyle(.red) }
                else { Text(answer).textSelection(.enabled) }
            } else { ProgressView() }
        }
        HStack {
            TextField("Message", text: $draft, axis: .vertical)
            Button("Send") {
                request("send", ["agentId": agent.id, "clientId": UUID().uuidString, "text": draft]) {
                    turns = $0.turns ?? []; draft = ""
                }
            }.disabled(draft.isEmpty || (turns.last != nil && turns.last?.answer == nil))
        }
    }

    @ViewBuilder private func shares(_ agent: CloudReply.Agent) -> some View {
        Section {
            Picker("Friend", selection: $recipient) {
                Text("Choose a friend").tag("")
                ForEach(store.acceptedFriends) { Text($0.name).tag($0.id) }
            }
            Picker("Duration", selection: $duration) {
                Text("1 day").tag("1d"); Text("7 days").tag("7d"); Text("30 days").tag("30d"); Text("No expiry").tag("")
            }
            Button("Send invitation") {
                var fields = ["agentId": agent.id, "recipient": recipient, "clientId": UUID().uuidString]
                if !duration.isEmpty { fields["shareDuration"] = duration }
                request("share", fields) { directory = $0; recipient = "" }
            }.disabled(recipient.isEmpty)
        } footer: { Text("You pay for all usage. No spending limit.") }
        ForEach(directory?.shares?.filter { $0.agentId == agent.id } ?? []) { grant in
            Section {
                Text(store.acceptedFriends.first { $0.id == grant.recipient }?.name ?? grant.recipient)
                if grant.requested == true { Text("Renewal requested") }
                if let expiry = grant.expiresAt {
                    Text(Date(timeIntervalSince1970: Double(expiry) / 1000).formatted())
                    if grant.renewable == true {
                        Button("Extend 7 days") {
                            request("renew", ["agentId": agent.id, "cardId": grant.id, "clientId": UUID().uuidString,
                                "shareDuration": "7d"], ["expectedExpiresAt": expiry]) { directory = $0 }
                        }
                    }
                } else { Text("No expiry") }
                Button("Revoke", role: .destructive) {
                    request("revoke", ["agentId": agent.id, "cardId": grant.id]) { directory = $0 }
                }
            }
        }
        Button("Delete Agent", role: .destructive) { deleting = true }
            .confirmationDialog("Delete this Agent, its chat and all shares?", isPresented: $deleting) {
                Button("Delete Agent", role: .destructive) {
                    request("delete", ["agentId": agent.id]) { directory = $0; selected = nil; sharing = false; turns = []; draft = ""; connection = "" }
                }
            }
    }

    private func open(_ agent: CloudReply.Agent) {
        request("chat", ["agentId": agent.id]) { selected = agent; turns = $0.turns ?? [] }
    }

    private func load() async {
        busy = true
        defer { busy = false }
        do { directory = try await store.cloudAction("list", actor: actor) }
        catch { self.error = error.localizedDescription }
    }

    private func request(_ action: String, _ fields: [String: String], _ numbers: [String: Int] = [:],
                         complete: @escaping @MainActor (CloudReply) -> Void) {
        guard !busy else { return }
        busy = true; error = ""
        Task {
            defer { busy = false }
            do { complete(try await store.cloudAction(action, actor: actor, fields: fields, numbers: numbers)) }
            catch { self.error = error.localizedDescription }
        }
    }
}
