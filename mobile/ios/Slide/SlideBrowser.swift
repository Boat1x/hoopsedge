import Foundation
import Observation
import SwiftUI
import WebKit

@MainActor @Observable
final class SlideBrowser: NSObject, WKNavigationDelegate, WKUIDelegate {
    let origin: AppOrigin
    let webView: WKWebView
    private(set) var selectedSport: Sport?
    private(set) var selectedTab: MainTab? = .home
    private(set) var loading = false
    private(set) var canGoBack = false
    private(set) var failure: String?
    private(set) var currentURL: URL
    @ObservationIgnored private var hasLoaded = false
    @ObservationIgnored private var refreshControl = UIRefreshControl()
    @ObservationIgnored private var navigationObservations: [NSKeyValueObservation] = []

    init(origin: AppOrigin = AppOrigin()) {
        self.origin = origin
        currentURL = origin.url
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.applicationNameForUserAgent = "Slide-iOS/1.0"
        let script = WKUserScript(source: Self.nativePresentation, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        configuration.userContentController.addUserScript(script)
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.backgroundColor = SlideTheme.navyUIColor
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.tintColor = SlideTheme.accentUIColor
        refreshControl.tintColor = SlideTheme.accentUIColor
        refreshControl.addTarget(self, action: #selector(refresh), for: .valueChanged)
        webView.scrollView.refreshControl = refreshControl
        // Next.js can change history without a full navigation delegate cycle.
        navigationObservations = [
            webView.observe(\.url, options: [.new]) { [weak self] _, _ in
                Task { @MainActor [weak self] in self?.syncNavigation() }
            },
            webView.observe(\.canGoBack, options: [.new]) { [weak self] _, _ in
                Task { @MainActor [weak self] in self?.syncNavigation() }
            }
        ]
        #if DEBUG
        webView.isInspectable = true
        #endif
    }

    func start() {
        guard !hasLoaded else { return }
        hasLoaded = true
        #if DEBUG
        if let path = ProcessInfo.processInfo.environment["SLIDE_PATH"], path.hasPrefix("/"), !path.hasPrefix("//"),
           let url = URL(string: path, relativeTo: origin.url)?.absoluteURL, origin.contains(url) {
            navigate(to: path)
            return
        }
        #endif
        navigate(to: "/")
    }

    func select(_ tab: MainTab) {
        navigate(to: tab.destination(sport: selectedSport, preserving: webView.url ?? currentURL))
    }

    func navigate(to path: String) {
        failure = nil
        loading = true
        let destination = origin.destination(path)
        updateRouteContext(destination)
        webView.load(URLRequest(url: destination, timeoutInterval: 30))
    }

    @objc func refresh() {
        failure = nil
        loading = true
        if webView.url == nil { navigate(to: currentURL.path + (currentURL.query.map { "?" + $0 } ?? "")) }
        else { webView.reload() }
    }

    func goBack() { if webView.canGoBack { webView.goBack() } }
    private func syncNavigation() {
        canGoBack = webView.canGoBack
        if let url = webView.url { updateRouteContext(url) }
    }

    private func updateRouteContext(_ url: URL) {
        currentURL = url
        selectedTab = MainTab.active(for: url)
        selectedSport = Sport.context(for: url)
    }

    /// Share public routes, never login tokens, invitation codes, or a local host.
    var shareURL: URL {
        var components = URLComponents(url: AppOrigin.production, resolvingAgainstBaseURL: false)!
        components.path = ["/login", "/join"].contains(currentURL.path) ? "/" : currentURL.path
        components.queryItems = URLComponents(url: currentURL, resolvingAgainstBaseURL: false)?.queryItems?.filter {
            ["d", "date", "view"].contains($0.name) || ($0.name == "sport" && Sport(rawValue: $0.value ?? "") != nil)
        }
        return components.url ?? AppOrigin.production
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loading = true
        failure = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loading = false
        failure = nil
        syncNavigation()
        refreshControl.endRefreshing()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    private func failed(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        loading = false
        refreshControl.endRefreshing()
        failure = "Slide couldn’t load this page. Check your connection and try again."
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loading = false
        refreshControl.endRefreshing()
        failure = "This page needs to be reloaded. Your saved picks are still on this device."
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        // Subresources remain WebKit-managed; top-level pages stay on our origin.
        if navigationAction.targetFrame?.isMainFrame == false { decisionHandler(.allow); return }
        if origin.contains(url) { decisionHandler(.allow); return }
        if navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil { openExternal(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        if origin.contains(url) { webView.load(navigationAction.request) }
        else { openExternal(url) }
        return nil
    }

    private func openExternal(_ url: URL) {
        guard ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") else { return }
        UIApplication.shared.open(url)
    }

    // Preserve website confirmations and prompts (for example clearing picks)
    // with native dialogs. A WKWebView does not supply browser chrome for them.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: "Slide", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, unavailable: completionHandler)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: "Slide", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "Continue", style: .default) { _ in completionHandler(true) })
        present(alert) { completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: "Slide", message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in completionHandler(alert?.textFields?.first?.text) })
        present(alert) { completionHandler(nil) }
    }

    private func present(_ alert: UIAlertController, unavailable: () -> Void) {
        guard var presenter = webView.window?.rootViewController else { unavailable(); return }
        while let presented = presenter.presentedViewController { presenter = presented }
        presenter.present(alert, animated: true)
    }

    // Static presentation-only bridge. It never reads credentials, cookies,
    // local storage, or page content. Native controls replace duplicate chrome.
    private static let nativePresentation = """
    (() => {
      const install = () => {
        if (!document.documentElement) return;
        if (document.getElementById('slide-native-style')) return;
        const style = document.createElement('style');
        style.id = 'slide-native-style';
        style.textContent = '.topbar,.tabbar,.slide-topbar,nav[aria-label="Sport"],.slide-sports-wrap{display:none!important}body{padding-bottom:0!important}.app-main{padding-top:16px!important}';
        document.documentElement.appendChild(style);
      };
      install();
      document.addEventListener('DOMContentLoaded', install, {once:true});
    })();
    """
}

struct SlideWebView: UIViewRepresentable {
    let browser: SlideBrowser
    func makeUIView(context: Context) -> WKWebView { browser.webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
