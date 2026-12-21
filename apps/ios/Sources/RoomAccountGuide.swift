import SwiftUI

/// The bundled guide portrait shared by the Pile In Bot service rows and the guide screen.
struct RoomGuidePortrait: View {
    var size: CGFloat = RoomDirectoryMetrics.portraitSize

    var body: some View {
        Image("Roomie").resizable().scaledToFill()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: min(12, max(5, size * 0.24)), style: .continuous))
            .accessibilityHidden(true)
    }
}

struct RoomAccountGuideView: View {
    let store: RoomStore
    let connect: () -> Void
    let openAgents: () -> Void
    let openCommunity: () -> Void
    let addFriend: () -> Void
    let openFeedback: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 12) {
                    RoomGuidePortrait(size: 38)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(greeting).font(.headline)
                        Text("Connect the computer that runs your Agent, and you can chat with it here.")
                            .font(.subheadline)
                            .foregroundStyle(RoomTheme.secondaryText)
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoomTheme.surface, in: .rect(cornerRadius: 16))
                }
                actions
            }
            .padding(16)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .background(RoomTheme.page.ignoresSafeArea())
        .navigationTitle("Pile In Bot · User guide")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("room-guide")
        .task { store.markWelcomeSeen("guide") }
    }

    private var greeting: LocalizedStringKey {
        let owner = store.session?.name ?? ""
        return owner.isEmpty ? "Pile In Bot · User guide" : "Hi, \(owner)!"
    }

    private var actions: some View {
        VStack(spacing: 0) {
            option("Connect a computer", "macOS, Windows (WSL 2) or Linux", symbol: "laptopcomputer",
                   id: "room-guide-connect", action: connect)
            if store.communityRoomID != nil {
                Divider().padding(.leading, 66)
                Button(action: openCommunity) {
                    row {
                        RoomAvatar(name: "", kind: .group, size: 36, content: .init())
                    } copy: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Might as Well").font(.headline)
                            Text("Official group chat").font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
                        }
                    }
                }
                .accessibilityIdentifier("room-guide-community")
            }
            Divider().padding(.leading, 66)
            option("Built-in Agents", "See your available Agents", symbol: "sparkles",
                   id: "room-guide-agents", action: openAgents)
            Divider().padding(.leading, 66)
            option("Add a friend", "Message someone you know", symbol: "person.badge.plus",
                   id: "room-guide-friend", action: addFriend)
            if store.canReportFeedback {
                Divider().padding(.leading, 66)
                option("Product feedback", "Tell us what to improve", symbol: "bubble.left.and.exclamationmark.bubble.right",
                       id: "room-guide-feedback", action: openFeedback)
            }
        }
        .buttonStyle(.plain)
        .background(RoomTheme.surface, in: .rect(cornerRadius: 20))
    }

    private func option(_ title: LocalizedStringKey, _ detail: LocalizedStringKey, symbol: String,
                        id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            row {
                Image(systemName: symbol).font(.title3.weight(.medium))
                    .foregroundStyle(RoomTheme.accent)
                    .frame(width: 36, height: 36)
                    .background(RoomTheme.avatarSurface, in: .circle)
            } copy: {
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.headline)
                    Text(detail).font(.subheadline).foregroundStyle(RoomTheme.secondaryText)
                }
            }
        }
        .accessibilityIdentifier(id)
    }

    private func row<Leading: View, Copy: View>(@ViewBuilder leading: () -> Leading,
                                                 @ViewBuilder copy: () -> Copy) -> some View {
        HStack(spacing: 12) {
            leading()
            copy().multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .contentShape(Rectangle())
    }
}
