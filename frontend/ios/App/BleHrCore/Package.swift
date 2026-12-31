// swift-tools-version:5.9
// Standard BLE Heart Rate Service (0x180D / 0x2A37) packet parsing, durable sample buffering,
// UI event throttling and reconnect rules: plain Foundation, compiled straight into the iPhone app
// (App.xcodeproj references Sources/BleHrCore/BleHrCore.swift); this package lets CI run `swift test`.
import PackageDescription

let package = Package(
    name: "BleHrCore",
    platforms: [.macOS(.v13), .iOS(.v15)],
    products: [.library(name: "BleHrCore", targets: ["BleHrCore"])],
    targets: [
        .target(name: "BleHrCore"),
        .testTarget(name: "BleHrCoreTests", dependencies: ["BleHrCore"]),
    ]
)
