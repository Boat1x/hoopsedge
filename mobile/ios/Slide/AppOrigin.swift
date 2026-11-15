import Foundation

/// Release builds always use the authenticated production service.
struct AppOrigin {
    let url: URL
    static let production = URL(string: "https://hoopsedge.vercel.app")!

    init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        #if DEBUG
        if let value = environment["SLIDE_ORIGIN"], let candidate = URL(string: value),
           Self.isLocalDevelopmentURL(candidate) {
            url = candidate
            return
        }
        #endif
        url = Self.production
    }

    static func isLocalDevelopmentURL(_ candidate: URL) -> Bool {
        ["http", "https"].contains(candidate.scheme?.lowercased() ?? "")
            && ["localhost", "127.0.0.1", "::1"].contains(candidate.host?.lowercased() ?? "")
            && candidate.user == nil && candidate.password == nil
            && (candidate.path.isEmpty || candidate.path == "/")
            && candidate.query == nil && candidate.fragment == nil
    }

    func contains(_ candidate: URL) -> Bool {
        candidate.scheme?.lowercased() == url.scheme?.lowercased()
            && candidate.host?.lowercased() == url.host?.lowercased()
            && candidate.port == url.port
            && candidate.user == nil && candidate.password == nil
    }

    func destination(_ path: String) -> URL { URL(string: path, relativeTo: url)!.absoluteURL }
}

enum Sport: String, CaseIterable, Identifiable {
    case nba = "NBA", nhl = "NHL", nfl = "NFL", ufc = "UFC"
    var id: String { rawValue }
    var path: String {
        switch self { case .nba: "/nba"; case .nhl: "/nhl"; case .nfl: "/nfl"; case .ufc: "/ufc" }
    }
    var picksPath: String { path + (self == .ufc ? "?view=results" : "?view=picks") }
    var researchPath: String { self == .ufc ? "/quant?sport=UFC" : path + "?view=research" }
    func picksPath(preserving currentURL: URL) -> String {
        preservingDate(in: picksPath, from: currentURL)
    }
    func researchPath(preserving currentURL: URL) -> String {
        preservingDate(in: researchPath, from: currentURL)
    }
    private func preservingDate(in path: String, from currentURL: URL) -> String {
        var target = URLComponents(string: path)!
        if Self.context(for: currentURL) == self {
            let date = URLComponents(url: currentURL, resolvingAgainstBaseURL: false)?.queryItems?.filter { ["d", "date"].contains($0.name) } ?? []
            target.queryItems = (target.queryItems ?? []) + date
        }
        return target.string ?? path
    }
    static func matching(_ path: String) -> Sport? {
        if path == "/nba" || path.hasPrefix("/nba/") || path.hasPrefix("/game/") || ["/picks", "/ask", "/bets"].contains(path) { return .nba }
        if path == "/nhl" || path.hasPrefix("/nhl/") { return .nhl }
        if path == "/nfl" || path.hasPrefix("/nfl/") { return .nfl }
        if path == "/ufc" || path.hasPrefix("/ufc/") { return .ufc }
        return nil
    }
    static func context(for url: URL) -> Sport? {
        if let sport = matching(url.path) { return sport }
        if url.path == "/quant" {
            let value = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "sport" })?.value
            // Match the existing Quant page's supported sports and fallback.
            if let value, let sport = Sport(rawValue: value), sport != .nfl { return sport }
            return .nba
        }
        return nil
    }
}

enum MainTab: String, CaseIterable, Identifiable {
    case home, picks, research, you
    var id: String { rawValue }
    var title: String {
        switch self { case .home: "Home"; case .picks: "My picks"; case .research: "Research"; case .you: "You" }
    }
    var symbol: String {
        switch self { case .home: "house.fill"; case .picks: "ticket.fill"; case .research: "chart.bar.xaxis"; case .you: "person.crop.circle" }
    }
    func destination(sport: Sport?, preserving currentURL: URL) -> String {
        switch self {
        case .home: "/"
        case .picks: sport?.picksPath(preserving: currentURL) ?? "/?view=picks"
        case .research: currentURL.path == "/advisor" ? "/advisor" : (sport?.researchPath(preserving: currentURL) ?? "/?view=research")
        case .you: "/you"
        }
    }
    static func active(for url: URL) -> MainTab? {
        let view = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "view" })?.value
        if url.path == "/you" || url.path.hasPrefix("/you/") { return .you }
        if ["/quant", "/picks", "/ask", "/advisor"].contains(url.path) { return .research }
        if url.path == "/" || Sport.matching(url.path) != nil {
            if view == "picks" || (Sport.matching(url.path) == .ufc && view == "results") { return .picks }
            if view == "research" { return .research }
            if (view == nil && ["/", "/nba", "/nhl", "/nfl", "/ufc"].contains(url.path)) || url.path.hasPrefix("/game/") { return .home }
        }
        return nil
    }
}
