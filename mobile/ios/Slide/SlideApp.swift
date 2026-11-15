import SwiftUI

enum SlideTheme {
    static let accentUIColor = UIColor(red: 122 / 255.0, green: 168 / 255.0, blue: 1, alpha: 1)
    static let navyUIColor = UIColor(red: 18 / 255.0, green: 34 / 255.0, blue: 56 / 255.0, alpha: 1)
    static let accent = Color(accentUIColor)
    static let background = Color(navyUIColor)
    static let raised = Color(red: 27 / 255.0, green: 48 / 255.0, blue: 75 / 255.0)
}

@main
struct SlideApp: App {
    var body: some Scene { WindowGroup { SlideRootView() } }
}

struct SlideRootView: View {
    @State private var browser = SlideBrowser()
    @State private var network = NetworkStatus()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !network.connected {
                    Label("You’re offline. Reconnect to update games and prices.", systemImage: "wifi.slash")
                        .font(.caption).padding(10).frame(maxWidth: .infinity)
                        .background(.orange.opacity(0.18)).accessibilityIdentifier("offline-banner")
                }
                ZStack(alignment: .top) {
                    SlideWebView(browser: browser)
                    if browser.loading { ProgressView().padding(12).background(.regularMaterial, in: Capsule()).padding(8).accessibilityLabel("Loading Slide") }
                    if let failure = browser.failure {
                        ContentUnavailableView {
                            Label("Let’s reconnect", systemImage: "wifi.exclamationmark")
                        } description: {
                            Text(failure)
                        } actions: {
                            Button("Try again", action: browser.refresh).buttonStyle(.borderedProminent)
                                .accessibilityIdentifier("retry-page")
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(SlideTheme.background)
                    }
                }
            }
            .background(SlideTheme.background)
            .navigationTitle("Slide")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(SlideTheme.background, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: browser.goBack) { Image(systemName: "chevron.left") }
                        .disabled(!browser.canGoBack).accessibilityLabel("Back")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button(action: browser.showPicks) { Image(systemName: "ticket") }
                        .accessibilityLabel("My \(browser.selectedSport.rawValue) picks").accessibilityIdentifier("my-picks")
                    Menu {
                        Button("Refresh", systemImage: "arrow.clockwise", action: browser.refresh)
                        Button("Account", systemImage: "person.crop.circle") { browser.navigate(to: "/you") }
                        ShareLink(item: browser.shareURL) { Label("Share page", systemImage: "square.and.arrow.up") }
                    } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("Page actions")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { sportNavigation }
        }
        .tint(SlideTheme.accent)
        .preferredColorScheme(.dark)
        .task { browser.start() }
        .onChange(of: scenePhase) { _, phase in
            // Revalidate after returning to the app; never present an old page
            // as a fresh quote merely because the native container remained open.
            if phase == .active && !browser.loading { browser.refresh() }
        }
    }

    private var sportNavigation: some View {
        HStack(spacing: 0) {
            ForEach(Sport.allCases) { sport in
                Button { browser.select(sport) } label: {
                    VStack(spacing: 5) {
                        Image(systemName: sport.symbol).font(.system(size: 20))
                        Text(sport.rawValue).font(.caption2.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity).frame(height: 56)
                    .foregroundStyle(browser.selectedSport == sport ? SlideTheme.accent : Color.secondary)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(sport.rawValue) board")
                .accessibilityIdentifier("sport-\(sport.rawValue.lowercased())")
                .accessibilityAddTraits(browser.selectedSport == sport ? .isSelected : [])
            }
        }
        .background(SlideTheme.raised.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Divider() }
    }
}
