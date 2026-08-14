import XCTest
@testable import DoneverseAgent

final class BrowserContextStoreTests: XCTestCase {
    /// Always a fresh scratch location — never the real
    /// `~/Library/Application Support/DoneverseAgent/browser-context.json`,
    /// which the user's actual running agent may also be reading/writing.
    private func makeScratchStore() -> BrowserContextStore {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        return BrowserContextStore(stateFile: dir.appendingPathComponent("browser-context.json"))
    }

    // MARK: - Fallback behavior when native context is absent or stale
    // (requirement: "fallback behavior when native context absent/stale")

    func testReturnsNilWhenNothingHasEverBeenWritten() {
        let store = makeScratchStore()
        XCTAssertNil(store.currentIfFresh(maxAge: 15))
    }

    func testReturnsAFreshlyWrittenContext() {
        let store = makeScratchStore()
        let context = BrowserContext(browserBundleId: "com.google.Chrome", domain: "github.com", title: "Repo", updatedAtMs: Int64(Date().timeIntervalSince1970 * 1000))
        store.write(context)
        XCTAssertEqual(store.currentIfFresh(maxAge: 15)?.domain, "github.com")
    }

    func testStaleContextBeyondTheFreshnessWindowIsIgnored() {
        let store = makeScratchStore()
        let staleTimestampMs = Int64((Date().timeIntervalSince1970 - 60) * 1000) // 60s ago
        let context = BrowserContext(browserBundleId: "com.google.Chrome", domain: "github.com", title: "Repo", updatedAtMs: staleTimestampMs)
        store.write(context)
        XCTAssertNil(store.currentIfFresh(maxAge: 12)) // 60s old > 12s window
    }

    func testContextExactlyAtTheEdgeOfTheWindowIsStillFresh() {
        let store = makeScratchStore()
        let now = Date()
        let tenSecondsAgoMs = Int64(now.addingTimeInterval(-10).timeIntervalSince1970 * 1000)
        let context = BrowserContext(browserBundleId: "com.google.Chrome", domain: "github.com", title: "Repo", updatedAtMs: tenSecondsAgoMs)
        store.write(context)
        XCTAssertNotNil(store.currentIfFresh(maxAge: 12, now: now))
    }

    func testCorruptStateFileIsTreatedAsAbsentNotACrash() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let stateFile = dir.appendingPathComponent("browser-context.json")
        try Data("not json".utf8).write(to: stateFile)

        let store = BrowserContextStore(stateFile: stateFile)
        XCTAssertNil(store.currentIfFresh(maxAge: 3600))
    }

    func testLaterWriteOverwritesAnEarlierOne() {
        let store = makeScratchStore()
        store.write(BrowserContext(browserBundleId: "com.google.Chrome", domain: "youtube.com", title: "Video", updatedAtMs: Int64(Date().timeIntervalSince1970 * 1000)))
        store.write(BrowserContext(browserBundleId: "com.google.Chrome", domain: "github.com", title: "Repo", updatedAtMs: Int64(Date().timeIntervalSince1970 * 1000)))
        XCTAssertEqual(store.currentIfFresh(maxAge: 15)?.domain, "github.com")
    }
}
