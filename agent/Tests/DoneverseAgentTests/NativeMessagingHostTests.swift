import XCTest
@testable import DoneverseAgent

final class NativeMessagingHostTests: XCTestCase {
    // MARK: - URL -> domain normalization (privacy: no path/query/fragment)

    func testNormalizeToDomainStripsWwwPathQueryAndFragment() {
        XCTAssertEqual(NativeMessagingHost.normalizeToDomain("https://www.youtube.com/watch?v=abc123&t=42#comments"), "youtube.com")
    }

    func testNormalizeToDomainLowercasesHost() {
        XCTAssertEqual(NativeMessagingHost.normalizeToDomain("https://GitHub.com/anthropics/claude-code"), "github.com")
    }

    func testNormalizeToDomainRejectsNonHttpSchemes() {
        XCTAssertNil(NativeMessagingHost.normalizeToDomain("chrome://newtab/"))
        XCTAssertNil(NativeMessagingHost.normalizeToDomain("about:blank"))
        XCTAssertNil(NativeMessagingHost.normalizeToDomain("file:///Users/me/report.pdf"))
        XCTAssertNil(NativeMessagingHost.normalizeToDomain("data:text/plain;base64,SGVsbG8="))
    }

    func testNormalizeToDomainHandlesMalformedOrEmptyInput() {
        XCTAssertNil(NativeMessagingHost.normalizeToDomain("not a url at all"))
        XCTAssertNil(NativeMessagingHost.normalizeToDomain(""))
    }

    // MARK: - Event -> BrowserContext normalization

    func testNormalizeBuildsContextFromValidEvent() {
        let event = NativeBrowserEvent(
            type: "tab_activated", url: "https://www.netflix.com/watch/123", title: "Stranger Things",
            browserBundleId: "com.google.Chrome", timestampMs: 1_700_000_000_000, windowFocused: true
        )
        let context = NativeMessagingHost.normalize(event)
        XCTAssertEqual(context?.domain, "netflix.com")
        XCTAssertEqual(context?.title, "Stranger Things")
        XCTAssertEqual(context?.browserBundleId, "com.google.Chrome")
        XCTAssertEqual(context?.updatedAtMs, 1_700_000_000_000)
    }

    func testNormalizeRejectsEventMissingBrowserBundleId() {
        let event = NativeBrowserEvent(type: "tab_activated", url: "https://netflix.com", title: "x", browserBundleId: nil, timestampMs: nil, windowFocused: nil)
        XCTAssertNil(NativeMessagingHost.normalize(event))
    }

    func testNormalizeRejectsEmptyBrowserBundleId() {
        let event = NativeBrowserEvent(type: "tab_activated", url: "https://netflix.com", title: "x", browserBundleId: "", timestampMs: nil, windowFocused: nil)
        XCTAssertNil(NativeMessagingHost.normalize(event))
    }

    func testNormalizeToleratesMissingUrlAndTitle() {
        // A window-focus event with no URL yet (e.g. a non-web window) should
        // still produce a context — just with a nil domain and empty title —
        // rather than being rejected outright.
        let event = NativeBrowserEvent(type: "window_focus_changed", url: nil, title: nil, browserBundleId: "com.apple.Safari", timestampMs: nil, windowFocused: true)
        let context = NativeMessagingHost.normalize(event)
        XCTAssertNotNil(context)
        XCTAssertNil(context?.domain)
        XCTAssertEqual(context?.title, "")
    }

    // MARK: - Payload parsing robustness (malformed/truncated frames must not crash)

    func testHandleSilentlyDropsMalformedJSON() {
        let garbage = Data("{not valid json at all".utf8)
        NativeMessagingHost.handle(garbage) // must not throw or trap — survival is the assertion
    }

    func testHandleSilentlyDropsTruncatedFrame() {
        let truncated = Data(#"{"type":"tab_activated","url":"https://youtube.c"#.utf8) // cut off mid-string
        NativeMessagingHost.handle(truncated)
    }

    func testHandleSilentlyDropsEmptyPayload() {
        NativeMessagingHost.handle(Data())
    }

    func testHandleSilentlyDropsWellFormedJSONMissingRequiredField() {
        // Valid JSON, valid NativeBrowserEvent shape, but no browserBundleId
        // -> normalize() returns nil -> handle() must drop it, not crash.
        let json = Data(#"{"type":"tab_activated","url":"https://youtube.com","title":"x"}"#.utf8)
        NativeMessagingHost.handle(json)
    }

    func testHandleSilentlyDropsJSONOfTheWrongShapeEntirely() {
        let json = Data(#"[1,2,3]"#.utf8) // valid JSON, but an array, not an object matching NativeBrowserEvent
        NativeMessagingHost.handle(json)
    }
}
