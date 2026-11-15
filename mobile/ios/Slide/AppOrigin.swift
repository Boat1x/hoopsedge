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
        switch self { case .nba: "/"; case .nhl: "/nhl"; case .nfl: "/nfl"; case .ufc: "/ufc" }
    }
    var picksPath: String { path + (self == .ufc ? "?view=results" : "?view=picks") }
    func picksPath(preserving currentURL: URL) -> String {
        var target = URLComponents(string: picksPath)!
        if Self.matching(currentURL.path) == self {
            let date = URLComponents(url: currentURL, resolvingAgainstBaseURL: false)?.queryItems?.filter { ["d", "date"].contains($0.name) } ?? []
            target.queryItems = (target.queryItems ?? []) + date
        }
        return target.string ?? picksPath
    }
    var symbol: String {
        switch self { case .nba: "basketball.fill"; case .nhl: "hockey.puck.fill"; case .nfl: "american.football.fill"; case .ufc: "figure.boxing" }
    }
    static func matching(_ path: String) -> Sport? {
        if path == "/nhl" || path.hasPrefix("/nhl/") { return .nhl }
        if path == "/nfl" || path.hasPrefix("/nfl/") { return .nfl }
        if path == "/ufc" || path.hasPrefix("/ufc/") { return .ufc }
        if path == "/" || path == "/picks" || path.hasPrefix("/game/") { return .nba }
        return nil
    }
}
