import Foundation

enum RoomMatrixServerName {
    private static let officialHomeserver = "agentroom-matrix.roamorrow.com"
    private static let officialDisplayName = "pilein.im"

    // The official homeserver keeps its federated Matrix name. Only the contact
    // details label uses the product domain, and only for the exact server name.
    static func display(_ server: String) -> String {
        server.lowercased() == officialHomeserver ? officialDisplayName : server
    }
}
