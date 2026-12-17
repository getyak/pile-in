import Foundation

@main
struct RoomMatrixServerNameTest {
    static func main() {
        precondition(RoomMatrixServerName.display("agentroom-matrix.roamorrow.com") == "pilein.im")
        precondition(RoomMatrixServerName.display("AGENTROOM-MATRIX.ROAMORROW.COM") == "pilein.im")
        precondition(RoomMatrixServerName.display("agentroom-matrix.roamorrow.com:8448") == "agentroom-matrix.roamorrow.com:8448")
        precondition(RoomMatrixServerName.display("team.test:8448") == "team.test:8448")
        precondition(RoomMatrixServerName.display("constructor") == "constructor")
    }
}
