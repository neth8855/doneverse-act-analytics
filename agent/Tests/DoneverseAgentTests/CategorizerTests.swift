import XCTest
@testable import DoneverseAgent

// Note: running these via `swift test` requires a full Xcode.app install
// (XCTest.framework isn't bundled with Command Line Tools alone) — see
// README's "Running the agent tests" section. `swift build` (no Xcode
// needed) still compiles the app itself fine either way.
final class CategorizerTests: XCTestCase {
    // MARK: - Domain-first behavior (requirement: "categorizer domain-first behavior")

    func testDomainMatchWinsEvenWhenTitleSaysOtherwise() {
        let category = Categorizer.category(
            forBundleId: "com.google.Chrome",
            windowTitle: "Quarterly Planning Doc", // no distracting keyword in the title
            domain: "youtube.com"
        )
        XCTAssertEqual(category, .distracting)
    }

    func testDomainMatchIsProductive() {
        let category = Categorizer.category(forBundleId: "com.google.Chrome", windowTitle: nil, domain: "github.com")
        XCTAssertEqual(category, .productive)
    }

    func testSubdomainMatchesRootDomain() {
        XCTAssertEqual(Categorizer.domainMatch("music.youtube.com"), .distracting)
        XCTAssertEqual(Categorizer.domainMatch("gist.github.com"), .productive)
    }

    func testUnrelatedDomainSharingASuffixWordIsNotAFalsePositive() {
        // "notyoutube.com" ends in "outube.com", not ".youtube.com" — must not match.
        XCTAssertNil(Categorizer.domainMatch("notyoutube.com"))
    }

    func testUnknownDomainReturnsNilNotNeutral() {
        // nil (not .neutral) is the contract: callers fall through to the
        // title-keyword heuristic before defaulting to neutral themselves.
        XCTAssertNil(Categorizer.domainMatch("internal-wiki.example.com"))
    }

    // MARK: - Fallback to title-keyword matching when no domain is available

    func testFallsBackToTitleKeywordWhenDomainIsNil() {
        let category = Categorizer.category(forBundleId: "com.google.Chrome", windowTitle: "Watching stuff on YouTube", domain: nil)
        XCTAssertEqual(category, .distracting)
    }

    func testFallsBackToTitleKeywordWhenDomainHasNoMatch() {
        let category = Categorizer.category(
            forBundleId: "com.google.Chrome",
            windowTitle: "Reddit - the front page of the internet",
            domain: "some-unlisted-mirror.example.com"
        )
        XCTAssertEqual(category, .distracting)
    }

    func testUnmatchedBrowserPageDefaultsNeutral() {
        let category = Categorizer.category(forBundleId: "com.google.Chrome", windowTitle: "My Company Docs", domain: "internal-wiki.example.com")
        XCTAssertEqual(category, .neutral)
    }

    // MARK: - Non-browser bundle IDs unaffected by the new domain parameter

    func testNonBrowserBundleIdIgnoresDomainEntirely() {
        let category = Categorizer.category(forBundleId: "com.apple.dt.Xcode", windowTitle: nil, domain: "youtube.com")
        XCTAssertEqual(category, .productive) // Xcode's own bundle-id category, not swayed by a domain param that shouldn't apply to it
    }

    func testDedicatedDistractingAppBundleIdUnaffected() {
        let category = Categorizer.category(forBundleId: "com.netflix.Netflix", windowTitle: nil, domain: nil)
        XCTAssertEqual(category, .distracting)
    }
}
