import XCTest
@testable import Slide

final class AppOriginTests: XCTestCase {
    func testProductionDoesNotAcceptArbitraryHostsOrCredentials() {
        let origin = AppOrigin(environment: [:])
        XCTAssertEqual(origin.url.absoluteString, "https://hoopsedge.vercel.app")
        XCTAssertTrue(origin.contains(URL(string: "https://hoopsedge.vercel.app/nhl?view=picks")!))
        for value in ["http://hoopsedge.vercel.app", "https://hoopsedge.vercel.app.evil.test", "https://evil.test", "https://user:secret@hoopsedge.vercel.app", "file:///etc/hosts"] {
            XCTAssertFalse(origin.contains(URL(string: value)!), value)
        }
    }

    func testOnlyLoopbackOriginsCanOverrideDebugBuilds() {
        XCTAssertTrue(AppOrigin.isLocalDevelopmentURL(URL(string: "http://127.0.0.1:3075")!))
        XCTAssertTrue(AppOrigin.isLocalDevelopmentURL(URL(string: "http://localhost:3000")!))
        for value in ["https://evil.test", "http://127.0.0.1:3075/login", "http://127.0.0.1:3075?token=x", "http://user@localhost:3000"] {
            XCTAssertFalse(AppOrigin.isLocalDevelopmentURL(URL(string: value)!), value)
        }
        XCTAssertEqual(AppOrigin(environment: ["SLIDE_ORIGIN": "https://evil.test"]).url, AppOrigin.production)
        #if DEBUG
        XCTAssertEqual(AppOrigin(environment: ["SLIDE_ORIGIN": "http://127.0.0.1:3075"]).url.absoluteString, "http://127.0.0.1:3075")
        #endif
    }

    func testSportRoutesAndParlaysStayInSelectedSport() {
        XCTAssertEqual(Sport.nba.picksPath, "/?view=picks")
        XCTAssertEqual(Sport.nhl.picksPath, "/nhl?view=picks")
        XCTAssertEqual(Sport.nfl.picksPath, "/nfl?view=picks")
        XCTAssertEqual(Sport.ufc.picksPath, "/ufc?view=results")
        XCTAssertEqual(Sport.matching("/game/123"), .nba)
        XCTAssertEqual(Sport.matching("/nfl"), .nfl)
        XCTAssertNil(Sport.matching("/nfl-elsewhere"))
        XCTAssertEqual(Sport.nba.picksPath(preserving: URL(string: "https://hoopsedge.vercel.app/game/123?d=2026-11-02&code=private")!), "/?view=picks&d=2026-11-02")
        XCTAssertEqual(Sport.nfl.picksPath(preserving: URL(string: "https://hoopsedge.vercel.app/nfl?date=2026-11-15")!), "/nfl?view=picks&date=2026-11-15")
        XCTAssertEqual(Sport.nhl.picksPath(preserving: URL(string: "https://hoopsedge.vercel.app/nfl?date=2026-11-15")!), "/nhl?view=picks")
    }
}
