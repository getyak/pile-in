import Photos
import PhotosUI
import SwiftUI

struct RoomChatShareRequest: Equatable {
    let messageID: String
    let sessionID: UUID
    let text: String
}

enum RoomChatComposerSheet: Identifiable {
    case attachments
    case share(RoomChatShareRequest)
    case select(RoomChatShareRequest)

    var id: String {
        switch self {
        case .attachments: "attachments"
        case .select(let request): "select-" + request.messageID
        case .share(let request): "share-" + request.messageID
        }
    }
}

struct RoomChatSharePanel: View {
    let text: String
    let destinations: [RoomChat]
    let load: @MainActor @Sendable () -> String?
    let forward: (RoomChat) -> Bool

    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var failed = false

    var body: some View {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let groupHints = RoomChat.forwardGroupHints(destinations)
        let matches = destinations.filter {
            search.isEmpty || $0.title.localizedStandardContains(search) || $0.id.localizedStandardContains(search)
        }
        NavigationStack {
            List {
                Section {
                    Text(text)
                        .lineLimit(4)
                        .foregroundStyle(.secondary)
                    ShareLink(item: RoomSelectionShareText(load: load), preview: SharePreview(Text("Message"))) {
                        Label("Share via…", systemImage: "square.and.arrow.up")
                    }
                    .accessibilityIdentifier("room-chat-share-system")
                }

                if !search.isEmpty && matches.isEmpty {
                    ContentUnavailableView.search(text: search)
                        .listRowBackground(Color.clear)
                } else if !matches.isEmpty {
                    Section("Forward to conversation") {
                        ForEach(matches) { chat in
                            let groupDetail = String(localized: "Group") + (groupHints[chat.id].map { " · " + $0 } ?? "")
                            Button {
                                if forward(chat) { dismiss() }
                                else { failed = true }
                            } label: {
                                if chat.id.hasPrefix("DV-") {
                                    Label {
                                        VStack(alignment: .leading) {
                                            Text(chat.title)
                                            Text("My devices").font(.subheadline).foregroundStyle(.secondary)
                                        }
                                    } icon: {
                                        Image(systemName: "desktopcomputer.and.iphone").foregroundStyle(RoomTheme.accent)
                                    }
                                } else {
                                    RoomIdentityRow(name: chat.title,
                                                detail: chat.kind == .group ? groupDetail : (chat.kind == .agent ? String(localized: "Agent") : chat.id),
                                                kind: chat.avatarKind,
                                                avatar: .init(personID: chat.kind == .friend ? chat.id : nil,
                                                              members: chat.avatarMembers))
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("room-chat-forward-" + chat.id)
                        }
                    }
                }
            }
            .searchable(text: $query, prompt: "Find a conversation")
            .navigationTitle("Forward or share")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .alert("Conversation unavailable", isPresented: $failed) {
                Button("OK", role: .cancel) {}
            }
        }
        .accessibilityIdentifier("room-chat-forward-share")
    }
}

enum RoomChatPhotoSelection: Equatable {
    case picker(PhotosPickerItem)
    case recent(String)
}

struct RoomChatAttachmentPanel: View {
    let allowPhotos: Bool
    let allowFiles: Bool
    let directFiles: Bool
    let contacts: [RoomFriend]
    let selectPhoto: (RoomChatPhotoSelection) -> Void
    let selectFiles: () -> Void
    let selectContact: (RoomFriend) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var selection: PhotosPickerItem?
    @State private var status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    @State private var recents: [PHAsset] = []
    @State private var contactQuery = ""

    var body: some View {
        NavigationStack {
            List {
                if allowPhotos {
                    Section("Photos") {
                        if !recents.isEmpty {
                            ScrollView(.horizontal) {
                                HStack(spacing: 6) {
                                    ForEach(Array(recents.enumerated()), id: \.element.localIdentifier) { index, asset in
                                        Button {
                                            selectPhoto(.recent(asset.localIdentifier))
                                        } label: {
                                            RoomChatPhotoThumbnail(asset: asset)
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel("Recent photo \(index + 1)")
                                    }
                                }
                                .padding(.vertical, 3)
                            }
                            .scrollIndicators(.hidden)
                            .accessibilityIdentifier("room-chat-recent-photos")
                        }
                        PhotosPicker(selection: $selection, matching: .images, preferredItemEncoding: .current) {
                            Label("Photo Library", systemImage: "photo.on.rectangle")
                        }
                        .accessibilityIdentifier("room-friend-photo-picker")
                        if status == .notDetermined {
                            Button("Show Recent Photos", systemImage: "clock") {
                                Task { await enableRecents() }
                            }
                            .accessibilityIdentifier("room-chat-enable-recents")
                        }
                    }
                }
                if allowFiles || !contacts.isEmpty {
                    Section {
                        if allowFiles {
                            Button(action: selectFiles) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Label("Files & Drives", systemImage: "folder")
                                    Text(directFiles ? "Choose a file up to 16 MB." : "Choose a text file from Files or a connected drive.")
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .accessibilityIdentifier("room-owned-text-attachment-picker")
                        }
                        if !contacts.isEmpty {
                            NavigationLink {
                                contactList
                            } label: {
                                Label("Contact", systemImage: "person.crop.rectangle")
                            }
                            .accessibilityIdentifier("room-chat-add-contact")
                        }
                    }
                }
            }
            .navigationTitle("Add to message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("room-chat-attachments")
        .task(id: allowPhotos) { loadRecents() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { loadRecents() }
        }
        .onChange(of: selection) { _, item in
            if let item { selectPhoto(.picker(item)) }
        }
    }

    private var contactList: some View {
        let query = contactQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = contacts.filter { $0.matchesDirectorySearch(query, preference: nil) }
        return List {
            if matches.isEmpty {
                ContentUnavailableView.search(text: query)
                    .listRowBackground(Color.clear)
            }
            ForEach(matches) { contact in
                Button { selectContact(contact) } label: {
                    RoomIdentityRow(name: contact.name, detail: contact.id, kind: .person, avatar: .init(personID: contact.id))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("room-chat-insert-contact-" + contact.id)
            }
        }
        .navigationTitle("Choose contact")
        .searchable(text: $contactQuery, prompt: "Find a contact")
    }

    private func enableRecents() async {
        _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        guard !Task.isCancelled else { return }
        loadRecents()
    }

    private func loadRecents() {
        status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        guard allowPhotos, status == .authorized || status == .limited else {
            recents = []
            return
        }
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        options.fetchLimit = 9
        let result = PHAsset.fetchAssets(with: .image, options: options)
        recents = (0..<result.count).map(result.object(at:))
    }
}

private struct RoomChatPhotoThumbnail: View {
    let asset: PHAsset
    @Environment(\.displayScale) private var scale
    @State private var thumbnail: UIImage?
    @State private var requestID: PHImageRequestID?

    var body: some View {
        Color.secondary.opacity(0.14)
            .overlay {
                if let thumbnail {
                    Image(uiImage: thumbnail)
                        .resizable()
                        .scaledToFill()
                } else {
                    Image(systemName: "photo")
                        .foregroundStyle(.secondary)
                }
            }
            .frame(width: 65, height: 65)
            .clipShape(.rect(cornerRadius: 12))
            .onAppear {
                let size = CGSize(width: 65 * scale, height: 65 * scale)
                requestID = PHImageManager.default().requestImage(for: asset, targetSize: size, contentMode: .aspectFill,
                                                                  options: nil) { image, _ in
                    Task { @MainActor in
                        if requestID != nil, let image { thumbnail = image }
                    }
                }
            }
            .onDisappear {
                if let requestID { PHImageManager.default().cancelImageRequest(requestID) }
                requestID = nil
            }
    }
}

// Keep only IDs selected. Rebuild the payload from the live timeline in display order.
struct RoomSelectionPanel: View {
    let rows: [RoomTextRow]
    let initial: String
    let destinations: [RoomChat]
    let resolve: @MainActor @Sendable ([RoomTextRow]) -> String?
    let forward: ((RoomChat, String) -> Bool)?
    @State private var snapshot: [RoomTextRow]?
    @State private var selected: Set<String> = []
    @State private var reviewing = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let live = Set(rows)
        let available = (snapshot ?? rows).filter { live.contains($0) }
        let chosen = available.filter { selected.contains($0.id) }
        let valid = !chosen.isEmpty && chosen.count == selected.count && resolve(chosen) != nil
        NavigationStack {
            ScrollViewReader { reader in
                List(available) { row in
                    Button {
                        if !selected.insert(row.id).inserted { selected.remove(row.id) }
                    } label: {
                        HStack(alignment: .firstTextBaseline) {
                            Image(systemName: selected.contains(row.id) ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(RoomTheme.accent)
                            Text(verbatim: row.text).lineLimit(4).foregroundStyle(.primary)
                        }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                    .accessibilityAddTraits(selected.contains(row.id) ? .isSelected : [])
                    .accessibilityIdentifier("room-select-row-" + row.id)
                }
                .onAppear {
                    guard snapshot == nil else { return }
                    snapshot = rows
                    selected = [initial]
                    reader.scrollTo(initial, anchor: .center)
                }
            }
            .navigationTitle("Select messages")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .bottomBar) {
                    Button("Copy", systemImage: "doc.on.doc") {
                        guard valid, let text = resolve(chosen) else { return }
                        UIPasteboard.general.string = text
                        dismiss()
                    }.disabled(!valid).accessibilityIdentifier("room-selection-copy")
                }
                ToolbarItem(placement: .bottomBar) {
                    Text(selected.count.formatted()).monospacedDigit()
                }
                ToolbarItem(placement: .bottomBar) {
                    if forward != nil {
                        Button("Forward or share", systemImage: "square.and.arrow.up") { reviewing = true }
                            .disabled(!valid).accessibilityIdentifier("room-selection-forward")
                    } else if valid {
                        ShareLink(item: RoomSelectionShareText(load: { resolve(chosen) }), preview: SharePreview(Text("Message"))) {
                            Label("Forward or share", systemImage: "square.and.arrow.up")
                        }
                    }
                }
            }
            .sheet(isPresented: $reviewing) {
                if valid, let text = resolve(chosen), let forward {
                    RoomChatSharePanel(text: text, destinations: destinations, load: { resolve(chosen) }) { target in
                        guard resolve(chosen) == text, forward(target, text) else { return false }
                        dismiss()
                        return true
                    }
                }
            }
        }
        .privacySensitive()
    }
}
