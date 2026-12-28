import UIKit
import WebKit

@MainActor
final class AppController: UIViewController {
    private let product = Product.current
    private let signIn = BrowserSession()
    private let device = DeviceBridge.shared
    private let web: WKWebView
    private var edges: AdaptiveEdges?
    private let topEdge = TopEdge()
    /// Under the page's right half; the view's own colour stands under the left.
    private let rightGround = UIView()
    private var clock = UIStatusBarStyle.lightContent {
        didSet { setNeedsStatusBarAppearanceUpdate() }
    }
    private let reauthentication: Bool
    private var retryURL: URL
    private var exchanging = false
    private var privateRetry = false
    private var signingOut = false
    private var hadCookie = false
    private var readingSession: Task<Void, Never>?
    private var comparingSession: Task<Void, Never>?
    /// Nothing loads until the start has compared the session's cookie with what it had.
    private var starting = false
    private var owedClear: Task<Void, Never>?
    private var restoredProcess = false
    private var startRetry = StartRetry()
    private var pendingRetry: Task<Void, Never>?
    private lazy var cover = Cover(
        reload: { [weak self] in self?.retry() },
        start: { [weak self] in self?.goHome() }
    )

    init(start: URL, reauthentication: Bool = false) {
        self.reauthentication = reauthentication
        let config = WKWebViewConfiguration()
        config.websiteDataStore = AppWebSession.store
        // Hone+ draws the video, rink and playback controls together.
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = product.userAgent
        SignInTap.install(in: config)
        topEdge.install(in: config)
        config.limitsNavigationsToAppBoundDomains = true
        #if DEBUG && targetEnvironment(simulator)
            retryURL = SimulatorPreview.local(product, target: start, initial: true) ?? start
            config.limitsNavigationsToAppBoundDomains = !SimulatorPreview.enabled
            if SimulatorPreview.enabled { config.websiteDataStore = .nonPersistent() }
        #else
            retryURL = start
        #endif
        web = WKWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
        topEdge.onPaint = { [weak self] in self?.clock = $0 }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var preferredStatusBarStyle: UIStatusBarStyle { clock }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "Ink")
        web.navigationDelegate = self
        rightGround.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(rightGround)
        NSLayoutConstraint.activate([
            rightGround.leftAnchor.constraint(equalTo: view.centerXAnchor),
            rightGround.rightAnchor.constraint(equalTo: view.rightAnchor),
            rightGround.topAnchor.constraint(equalTo: view.topAnchor),
            rightGround.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        if !reauthentication {
            device.attach(to: web, owner: self)
            #if DEBUG && targetEnvironment(simulator)
                if !SimulatorPreview.enabled { cookies.add(self) }
            #else
                cookies.add(self)
            #endif
        }
        web.allowsBackForwardNavigationGestures = true
        web.allowsLinkPreview = false
        web.isOpaque = false
        web.backgroundColor = view.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        // The page paints its own top, so iOS lays no shade of its own behind the clock.
        if #available(iOS 26.0, *), !reauthentication { web.scrollView.topEdgeEffect.isHidden = true }
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        edges = AdaptiveEdges(view: view, web: web)
        if !reauthentication { readAnewOnPull() }
        for event in [UIResponder.keyboardDidChangeFrameNotification, UIResponder.keyboardDidHideNotification] {
            NotificationCenter.default.addObserver(
                self, selector: #selector(keyboardChanged(_:)), name: event, object: nil)
        }
        cover.translatesAutoresizingMaskIntoConstraints = false
        cover.dressClock = { [weak self] in self?.clock = $0 }
        view.addSubview(cover)

        // Keep one web view and one document when folding, rotating, or
        // resizing a window. Each edge tracks its own physical obstruction.
        // The page runs under the clock and keeps its own room there. The sign-in
        // sheet has a bar of its own and stays below it.
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(
                equalTo: reauthentication ? view.safeAreaLayoutGuide.topAnchor : view.topAnchor),
            cover.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            cover.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            cover.topAnchor.constraint(equalTo: view.topAnchor),
            cover.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        if reauthentication {
            title = "Sign in"
            navigationItem.leftBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .cancel, target: self, action: #selector(closeSheet)
            )
        }
        starting = true
        // An owed clear needs no cookie.
        if AppWebSession.owesClear { owedClear = AppWebSession.clearSiteData() }
        compareAtStart()
    }

    /// Nothing loads before the session's cookie is known. After a while without an answer the
    /// cover offers another read, and the first answer to come goes on.
    private func compareAtStart() {
        let unanswered = Task {
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled && starting { cover.fail("Can’t load \(product.name)", showHome: false) }
        }
        comparingSession = Task {
            await compareSession()
            unanswered.cancel()
            guard !Task.isCancelled else { return }
            // Nothing loads until the owed clear has had another go.
            if let owedClear { await AppWebSession.wait(for: owedClear) }
            // Another read may have gone on already, and a session that has ended put a fresh
            // controller in this one's place.
            guard starting, web.navigationDelegate != nil else { return }
            starting = false
            load(retryURL)
        }
    }

    /// A pull at the top reads the page anew, and what shows above the page while it is pulled
    /// has the colour of the field there.
    private func readAnewOnPull() {
        let pull = UIRefreshControl()
        pull.addAction(UIAction { [weak self] _ in self?.web.reload() }, for: .valueChanged)
        web.scrollView.refreshControl = pull
        edges?.dragBegan = { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, let field = await paint(at: "[[1, 1]]").first ?? nil else { return }
                web.scrollView.backgroundColor = field
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        edges?.update()
    }

    /// The keyboard's field bar floats below the page, and a window has round corners, so what
    /// shows around them is painted like the bottom of the page. Each side takes its own column's
    /// colour: a sheet's under a sheet, else the page's.
    private func groundBelowPage() {
        Task { @MainActor [weak self] in
            // The page lays itself out for its new height first.
            try? await Task.sleep(for: .milliseconds(150))
            guard let self else { return }
            let sides = await paint(at: "[[1, innerHeight - 1], [innerWidth - 2, innerHeight - 1]]")
            for (color, ground) in zip(sides, [view, rightGround]) where color != nil {
                ground?.backgroundColor = color
            }
        }
    }

    /// The colour the page paints at each of these points, where it paints one.
    private func paint(at points: String) async -> [UIColor?] {
        let script = """
            (() => {
                const pixel = document.createElement("canvas").getContext("2d");
                return \(points).map(([x, y]) => {
                    for (let node = document.elementFromPoint(x, y); node; node = node.parentElement) {
                        pixel.clearRect(0, 0, 1, 1);
                        pixel.fillStyle = getComputedStyle(node).backgroundColor;
                        pixel.fillRect(0, 0, 1, 1);
                        const [red, green, blue, alpha] = pixel.getImageData(0, 0, 1, 1).data;
                        if (alpha === 255) return [red, green, blue];
                    }
                    return null;
                });
            })()
            """
        let sides = (try? await web.evaluateJavaScript(script)) as? [Any] ?? []
        return sides.map { side in
            guard let rgb = side as? [Double], rgb.count == 3 else { return nil }
            return UIColor(red: rgb[0] / 255, green: rgb[1] / 255, blue: rgb[2] / 255, alpha: 1)
        }
    }

    @objc private func keyboardChanged(_ note: Notification) {
        guard let screen = note.object as? UIScreen, screen === view.window?.windowScene?.screen else { return }
        let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
        if note.name == UIResponder.keyboardDidChangeFrameNotification, let end {
            edges?.keyboardChanged(to: view.convert(end, from: screen.coordinateSpace))
            groundBelowPage()
        } else {
            edges?.keyboardChanged(to: .zero)
        }
    }

    func open(_ url: URL) {
        guard product.accepts(url) else { return }
        device.dismiss()
        if let modal = presentedViewController {
            modal.dismiss(animated: false)
        }
        signIn.cancel()
        #if DEBUG && targetEnvironment(simulator)
            if let local = SimulatorPreview.local(product, target: url) {
                load(local)
                return
            }
        #endif
        load(url)
    }

    @discardableResult
    func openShortcut(_ id: String) -> Bool {
        guard let url = product.shortcut(id, from: web.url) else { return false }
        open(url)
        return true
    }

    private func goHome() {
        if reauthentication { closeSheet() } else { open(product.home) }
    }

    private func load(_ url: URL) {
        pendingRetry?.cancel()
        exchanging = false
        retryURL = url
        if starting { return }
        if !cover.isHidden { cover.loading() }
        web.load(URLRequest(url: url))
    }

    private func retry() {
        restoredProcess = false
        if starting { return compareAtStart() }
        load(retryURL)
    }

    private func failure(_ message: String? = nil) {
        startRetry.finish()
        web.scrollView.refreshControl?.endRefreshing()
        exchanging = false
        signingOut = false
        var home = product.home
        var requested = retryURL
        #if DEBUG && targetEnvironment(simulator)
            home = SimulatorPreview.local(product, target: home) ?? home
            if SimulatorPreview.accepts(requested),
                var route = URLComponents(url: requested, resolvingAgainstBaseURL: false)
            {
                route.scheme = "https"
                route.host = product.host
                route.port = nil
                requested = route.url ?? requested
            }
        #endif
        let offline =
            reauthentication || !UIApplication.shared.isProtectedDataAvailable
            ? nil
            : OfflinePlan(card: PhoneStore.current.shown(), for: requested, now: Date().milliseconds)
        cover.fail(
            message ?? "Can’t load \(product.name)", showHome: !reauthentication && retryURL != home,
            offline: offline)
    }

    private func authenticate(next: String, via: String, from source: URL) {
        if Authentication.Purpose(via: via) == .link {
            startBrowser(next: next, via: via, from: source, privateSession: true)
            return
        }
        let isolated = SessionPrivacy.current.preferPrivateSession
        guard isolated && privateRetry else {
            startBrowser(next: next, via: via, from: source, privateSession: isolated)
            return
        }
        // Someone who cancelled private sign-in can explicitly choose their regular
        // browser session, including a passkey provider or an existing login.
        let choice = UIAlertController(title: "Sign in", message: nil, preferredStyle: .alert)
        choice.addAction(
            UIAlertAction(title: "Private sign-in", style: .default) { [weak self] _ in
                self?.startBrowser(next: next, via: via, from: source, privateSession: true)
            })
        choice.addAction(
            UIAlertAction(title: "Use browser account", style: .default) { [weak self] _ in
                self?.startBrowser(next: next, via: via, from: source, privateSession: false)
            })
        choice.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        present(choice, animated: true)
    }

    private func startBrowser(next: String, via: String, from source: URL, privateSession: Bool) {
        guard web.url == source, !signingOut else { return }
        let linking = Authentication.Purpose(via: via) == .link
        signIn.begin(next: next, via: via, in: view.window, privateSession: privateSession) { [weak self] result in
            guard let self, web.url == source, !signingOut else { return }
            if privateSession && !linking { privateRetry = true }
            switch result {
            case .cancelled:
                break
            case .failed:
                retryURL = source
                failure(linking ? "Couldn’t link account" : "Couldn’t sign in")
            case .exchange(let request):
                exchanging = true
                web.load(request)
            }
        }
    }

    /// The web app opens expired-session sign-in in another tab so the
    /// original editor and its draft survive. Both views use the same store.
    private func presentSignIn(_ url: URL) {
        guard !reauthentication, presentedViewController == nil else { return }
        let content = AppController(start: url, reauthentication: true)
        let modal = UINavigationController(rootViewController: content)
        modal.overrideUserInterfaceStyle = .dark
        present(modal, animated: true)
    }

    @objc private func closeSheet() {
        signIn.cancel()
        dismiss(animated: true)
    }

    private func resumeEditor() {
        guard let parent = presentingViewController as? AppController else { return }
        dismiss(animated: true) { [weak parent] in
            guard let parent, let url = parent.web.url, parent.product.accepts(url) else { return }
            // Same event the editor waits for when switching browser tabs.
            parent.web.evaluateJavaScript("window.dispatchEvent(new Event('focus'))")
        }
    }

    override var keyCommands: [UIKeyCommand]? {
        var commands: [UIKeyCommand] = []
        if web.canGoBack {
            commands.append(
                UIKeyCommand(title: "Back", action: #selector(back), input: "[", modifierFlags: .command))
        }
        if web.canGoForward {
            commands.append(
                UIKeyCommand(title: "Forward", action: #selector(forward), input: "]", modifierFlags: .command))
        }
        if !reauthentication {
            commands.append(
                UIKeyCommand(title: "Home", action: #selector(launchTask), input: "1", modifierFlags: .command))
            for (index, task) in product.shortcuts.enumerated() {
                commands.append(
                    UIKeyCommand(
                        title: task.name, action: #selector(launchTask), input: String(index + 2),
                        modifierFlags: .command, propertyList: task.id
                    ))
            }
        }
        return commands
    }

    @objc private func back() { web.goBack() }
    @objc private func forward() { web.goForward() }
    @objc private func launchTask(_ command: UIKeyCommand) {
        if let id = command.propertyList as? String { openShortcut(id) } else { goHome() }
    }
}

/// The page reaches the top edge. A script in the client world keeps what scrolls
/// under the clock readable and says whether the paint there is light or dark.
@MainActor
final class TopEdge: NSObject, WKScriptMessageHandler {
    var onPaint: (UIStatusBarStyle) -> Void = { _ in }

    func install(in configuration: WKWebViewConfiguration) {
        guard let url = Bundle.main.url(forResource: "top-edge", withExtension: "js"),
            let script = try? String(contentsOf: url, encoding: .utf8)
        else { return }
        configuration.userContentController.addUserScript(
            WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
        configuration.userContentController.add(self, contentWorld: .defaultClient, name: "sharpenTop")
    }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
        onPaint(message.body as? String == "light" ? .darkContent : .lightContent)
    }
}

/// WebKit also calls an anchor's scripted click a link activation. Keep the
/// actual user event in a world page scripts cannot access. Consume it once,
/// against both URLs, after WebKit has delivered the navigation decision.
@MainActor
enum SignInTap {
    static func install(in configuration: WKWebViewConfiguration) {
        let script = """
            (() => {
              let tap;
              window.addEventListener("pagehide", () => { tap = null; });
              window.addEventListener("click", event => {
                tap = null;
                if (!event.isTrusted) return;
                const link = event.composedPath().find(node => node instanceof HTMLAnchorElement);
                if (link?.origin === "https://\(Product.current.auth)" && link.pathname.startsWith("/auth/")) {
                  tap = { event, from: location.href, to: link.href };
                }
              }, true);
              globalThis.takeSignInTap = (from, to) => {
                const match = tap;
                tap = null;
                return !!match && !match.event.defaultPrevented && match.from === from
                  && location.href === from && match.to === to;
              };
            })();
            """
        configuration.userContentController.addUserScript(
            WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
    }

    static func consume(
        in web: WKWebView, from source: URL, to target: URL, completion: @escaping @MainActor (Bool) -> Void
    ) {
        web.callAsyncJavaScript(
            "return globalThis.takeSignInTap(from, to)",
            arguments: ["from": source.absoluteString, "to": target.absoluteString],
            in: nil, in: .defaultClient
        ) { result in
            completion((try? result.get() as? Bool) == true)
        }
    }
}

extension AppController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        guard action.sourceFrame.isMainFrame, action.targetFrame?.isMainFrame != false,
            let url = action.request.url
        else {
            decisionHandler(.cancel)
            return
        }
        #if DEBUG && targetEnvironment(simulator)
            if SimulatorPreview.enabled {
                decisionHandler(SimulatorPreview.accepts(url) ? .allow : .cancel)
                return
            }
        #endif
        let tapped = action.navigationType == .linkActivated
        let method = action.request.httpMethod ?? "GET"
        let pendingExchange =
            exchanging && action.navigationType == .other && action.targetFrame?.isMainFrame == true
        let source = webView.url
        switch product.navigation(
            to: url, method: method, tapped: tapped, exchanging: pendingExchange, source: source)
        {
        case .page:
            if method == "POST" && url.path == "/auth/logout" {
                guard action.navigationType == .formSubmitted, action.targetFrame?.isMainFrame == true,
                    action.sourceFrame.request.url?.secureHost == url.secureHost
                else {
                    decisionHandler(.cancel)
                    return
                }
                signingOut = true
            }
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                if tapped && method == "GET" && url.secureHost == product.auth { presentSignIn(url) }
            } else if reauthentication && product.accepts(url) {
                decisionHandler(.cancel)
                resumeEditor()
            } else {
                signIn.cancel()
                if method == "GET" && (product.accepts(url) || url.secureHost == product.auth && url.path == "/") {
                    retryURL = url
                }
                exchanging = false
                decisionHandler(.allow)
            }
        case .signIn(let next, let via):
            decisionHandler(.cancel)
            if let source, action.sourceFrame.request.url?.secureHost == source.secureHost,
                action.targetFrame?.isMainFrame == true
            {
                SignInTap.consume(in: webView, from: source, to: url) { [weak self] tapped in
                    guard tapped, let self, web.url == source, !signingOut else { return }
                    authenticate(next: next, via: via, from: source)
                }
            }
        case .external:
            decisionHandler(.cancel)
            UIApplication.shared.open(url)
        case .reject:
            decisionHandler(.cancel)
            if !cover.isHidden { failure() }
        }
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
    ) {
        guard response.isForMainFrame, let url = response.response.url else {
            decisionHandler(.cancel)
            return
        }
        var trusted = product.accepts(url) || url.secureHost == product.auth || url.secureHost == product.launcher
        #if DEBUG && targetEnvironment(simulator)
            if SimulatorPreview.enabled { trusted = SimulatorPreview.accepts(url) }
        #endif
        let status = (response.response as? HTTPURLResponse)?.statusCode ?? 0
        if url.path == "/auth/logout", status >= 400 { signingOut = false }
        guard trusted, response.canShowMIMEType, response.response.mimeType == "text/html",
            status < 500 && !(url.path == Authentication.exchangePath && status >= 400)
        else {
            decisionHandler(.cancel)
            failure(url.path == Authentication.exchangePath ? "Couldn’t sign in" : nil)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        startRetry.finish()
        webView.scrollView.refreshControl?.endRefreshing()
        device.changedDocument()
        var eligible = webView.url.map(product.accepts) == true
        #if DEBUG && targetEnvironment(simulator)
            if SimulatorPreview.enabled { eligible = webView.url.map(SimulatorPreview.accepts) == true }
        #endif
        // The new page says itself what it paints under the clock.
        if !cover.isHidden { clock = .lightContent }
        edges?.document(eligible: eligible && !reauthentication)
        edges?.update(force: true)
        inspectSession()
        comparingSession?.cancel()
        comparingSession = Task { await compareSession() }
        cover.removeCard()
        cover.isHidden = true
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        edges?.update(force: true)
    }

    func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
    ) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    private func failed(_ error: Error) {
        let failure = error as NSError
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        // WebKit reports a deliberately cancelled redirect as a policy interruption.
        if failure.domain == "WebKitErrorDomain" && failure.code == 102 { return }
        if !exchanging, startRetry.take(failure) {
            pendingRetry = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self else { return }
                self.load(self.retryURL)
            }
            return
        }
        self.failure((error as? URLError)?.code == .notConnectedToInternet ? "No signal" : nil)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        device.changedDocument()
        guard !restoredProcess else {
            failure()
            return
        }
        restoredProcess = true
        if let url = webView.url, product.accepts(url) { retryURL = url }
        load(retryURL)
    }
}

extension AppController: WKHTTPCookieStoreObserver {
    private var cookies: WKHTTPCookieStore { web.configuration.websiteDataStore.httpCookieStore }

    func cookiesDidChange(in cookieStore: WKHTTPCookieStore) { inspectSession() }

    private func inspectSession() {
        guard !reauthentication else { return }
        #if DEBUG && targetEnvironment(simulator)
            if SimulatorPreview.enabled { return }
        #endif
        readingSession?.cancel()
        readingSession = Task { @MainActor [weak self, cookies, product] in
            let list = await SessionCookie.read(cookies, for: product.home)
            guard let self, !Task.isCancelled, UIApplication.shared.isProtectedDataAvailable else { return }
            let present = SessionCookie.current(list, for: product.home, at: Date()) != nil
            // Only a start or a new page reads a missing cookie as a sign-out.
            if SessionCookie.there(list, for: product.home, at: Date()) {
                SessionPrivacy.current.compare(cookie: true, readable: true) {}
            }
            if present {
                hadCookie = true
            } else if hadCookie || web.url?.secureHost == product.auth {
                hadCookie = false
                device.clear(signedOut: signingOut)
                cover.removeCard()
                if signingOut {
                    signedOut()
                    SessionPrivacy.current.compare(cookie: false, readable: true) {}
                }
            }
        }
    }

    /// The same clearing as a sign-out, however the session ended: also when the app was ended
    /// before it saw the cookie go.
    private func compareSession() async {
        guard !reauthentication else { return }
        #if DEBUG && targetEnvironment(simulator)
            if SimulatorPreview.enabled { return }
        #endif
        var there = false
        // A cookie can reach the store a moment late, so a missing one is read again before it counts.
        for attempt in 0..<3 {
            if attempt > 0 { try? await Task.sleep(for: .milliseconds(300)) }
            let list = await SessionCookie.read(cookies, for: product.home)
            there = SessionCookie.there(list, for: product.home, at: Date())
            if there || !SessionPrivacy.current.hadSession { break }
        }
        // A page that has been put aside says nothing any more.
        guard !Task.isCancelled, web.navigationDelegate != nil else { return }
        SessionPrivacy.current.compare(cookie: there, readable: UIApplication.shared.isProtectedDataAvailable) {
            device.clear(signedOut: true)
            cover.removeCard()
            signedOut()
        }
    }

    /// A disappearing cookie signals sign-out. Clear the privacy marker only
    /// once the server has authorized the current account's schedule.
    func verifiedSession() {
        guard !signingOut, !reauthentication, let url = web.url, product.accepts(url) else { return }
        // An owed clear must not take what somebody confirmed since then has queued.
        AppWebSession.settleClear()
        SessionPrivacy.current.signedIn()
        privateRetry = false
    }

    func disconnect() {
        pendingRetry?.cancel()
        readingSession?.cancel()
        comparingSession?.cancel()
        signIn.cancel()
        cookies.remove(self)
        web.navigationDelegate = nil
    }

    /// A fresh web view drops the back/forward list and suspended pages from the previous
    /// identity. Continue sharing the normal product store across sign-in and reauthentication.
    func signedOut() {
        #if DEBUG && targetEnvironment(simulator)
            if SimulatorPreview.enabled { return }
        #endif
        guard let window = viewIfLoaded?.window, window.rootViewController === self else { return }
        SessionPrivacy.current.signedOut()
        disconnect()
        var login = URLComponents()
        login.scheme = "https"
        login.host = product.auth
        login.path = "/"
        window.rootViewController = AppController(start: login.url ?? product.home)
    }
}

/// A service worker may still be waking as the app starts, so the first load that
/// cannot connect is tried once more before the app says so.
struct StartRetry {
    private var spent = false

    mutating func take(_ error: NSError) -> Bool {
        guard !spent, error.domain == NSURLErrorDomain else { return false }
        spent = true
        return true
    }

    mutating func finish() { spent = true }
}
