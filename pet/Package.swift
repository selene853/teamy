// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "TeamyGhost",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(name: "TeamyGhost", path: "Sources/TeamyGhost"),
    ]
)
