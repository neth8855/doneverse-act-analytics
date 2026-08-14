// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "DoneverseAgent",
    platforms: [
        .macOS(.v13)
    ],
    targets: [
        .executableTarget(
            name: "DoneverseAgent",
            path: "Sources/DoneverseAgent"
        )
    ]
)
