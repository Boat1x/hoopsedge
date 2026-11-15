import XCTest
@testable import Slide

final class AppOriginTests: XCTestCase {
    func testAdvisorKeepsResearchDestinationAndClearsSportContext() {
        for path in ["/advisor", "/advisor?sports=NBA,NHL&date=2026-11-15"] {
            let advisor = URL(string: path, relativeTo: AppOrigin.production)!.absoluteURL
            XCTAssertEqual(MainTab.active(for: advisor), .research)
            XCTAssertNil(Sport.context(for: advisor))
            XCTAssertEqual(MainTab.research.destination(sport: nil, preserving: advisor), "/advisor")
            XCTAssertEqual(MainTab.research.destination(sport: .nba, preserving: advisor), "/advisor")
            XCTAssertEqual(MainTab.picks.destination(sport: Sport.context(for: advisor), preserving: advisor), "/?view=picks")
            XCTAssertEqual(MainTab.home.destination(sport: nil, preserving: advisor), "/")
        }
        let account = URL(string: "/you", relativeTo: AppOrigin.production)!.absoluteURL
        XCTAssertEqual(MainTab.research.destination(sport: nil, preserving: account), "/?view=research")
    }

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

    func testHomeNavigationAndSportModesPreserveContextWithoutAssumingNBA() {
        let home = URL(string: "https://hoopsedge.vercel.app/")!
        XCTAssertEqual(MainTab.allCases.map(\.title), ["Home", "My picks", "Research", "You"])
        XCTAssertEqual(MainTab.home.destination(sport: .nhl, preserving: home), "/")
        XCTAssertEqual(MainTab.picks.destination(sport: nil, preserving: home), "/?view=picks")
        XCTAssertEqual(MainTab.research.destination(sport: nil, preserving: home), "/?view=research")
        XCTAssertEqual(MainTab.you.destination(sport: .nba, preserving: home), "/you")
        XCTAssertNil(Sport.matching("/"))
        for path in ["/picks", "/ask", "/bets"] { XCTAssertEqual(Sport.matching(path), .nba, path) }
        XCTAssertNil(Sport.context(for: home))
        for path in ["/you", "/you/settings", "/login", "/join"] {
            let global = URL(string: path, relativeTo: home)!.absoluteURL
            XCTAssertNil(Sport.context(for: global), path)
            XCTAssertEqual(MainTab.picks.destination(sport: Sport.context(for: global), preserving: global), "/?view=picks", path)
            XCTAssertEqual(MainTab.research.destination(sport: Sport.context(for: global), preserving: global), "/?view=research", path)
        }
        XCTAssertEqual(MainTab.active(for: home), .home)
        XCTAssertEqual(Sport.nba.path, "/nba")
        XCTAssertEqual(Sport.nba.picksPath, "/nba?view=picks")
        XCTAssertEqual(Sport.nhl.picksPath, "/nhl?view=picks")
        XCTAssertEqual(Sport.nfl.picksPath, "/nfl?view=picks")
        XCTAssertEqual(Sport.ufc.picksPath, "/ufc?view=results")
        XCTAssertEqual(Sport.nba.researchPath, "/nba?view=research")
        XCTAssertEqual(Sport.ufc.researchPath, "/quant?sport=UFC")
        XCTAssertEqual(Sport.matching("/nba"), .nba)
        XCTAssertEqual(Sport.matching("/game/123"), .nba)
        XCTAssertEqual(Sport.matching("/nfl"), .nfl)
        XCTAssertNil(Sport.matching("/nba-elsewhere"))
        XCTAssertNil(Sport.matching("/nfl-elsewhere"))
        XCTAssertEqual(Sport.nba.picksPath(preserving: URL(string: "https://hoopsedge.vercel.app/game/123?d=2026-11-02&code=private")!), "/nba?view=picks&d=2026-11-02")
        XCTAssertEqual(Sport.nfl.picksPath(preserving: URL(string: "https://hoopsedge.vercel.app/nfl?date=2026-11-15")!), "/nfl?view=picks&date=2026-11-15")
        XCTAssertEqual(Sport.nhl.picksPath(preserving: URL(string: "https://hoopsedge.vercel.app/nfl?date=2026-11-15")!), "/nhl?view=picks")
        let nfl = URL(string: "https://hoopsedge.vercel.app/nfl?date=2026-11-15&view=picks&code=private")!
        XCTAssertEqual(MainTab.research.destination(sport: .nfl, preserving: nfl), "/nfl?view=research&date=2026-11-15")
        let ufc = URL(string: "https://hoopsedge.vercel.app/quant?sport=UFC")!
        XCTAssertEqual(Sport.context(for: ufc), .ufc)
        XCTAssertEqual(MainTab.picks.destination(sport: Sport.context(for: ufc), preserving: ufc), "/ufc?view=results")
        for path in ["/quant", "/quant?sport=NFL", "/quant?sport=invalid"] {
            XCTAssertEqual(Sport.context(for: URL(string: path, relativeTo: home)!.absoluteURL), .nba, path)
        }
        XCTAssertEqual(Sport.context(for: URL(string: "/quant?sport=NHL", relativeTo: home)!.absoluteURL), .nhl)
        let activeRoutes: [(String, MainTab?)] = [("/?view=picks", .picks), ("/?view=research", .research), ("/nba", .home), ("/nhl", .home), ("/nfl", .home), ("/ufc", .home), ("/game/123", .home), ("/nba?view=picks", .picks), ("/nhl?view=research", .research), ("/nfl?view=picks", .picks), ("/ufc?view=results", .picks), ("/quant?sport=UFC", .research), ("/picks", .research), ("/ask", .research), ("/you", .you)]
        for (path, tab) in activeRoutes {
            XCTAssertEqual(MainTab.active(for: URL(string: path, relativeTo: home)!.absoluteURL), tab, path)
        }
    }
}
