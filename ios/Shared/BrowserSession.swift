import AuthenticationServices

@MainActor
final class BrowserSession: NSObject, ASWebAuthenticationPresentationContextProviding {
    private weak var anchor: UIWindow?
    private var session: ASWebAuthenticationSession?
    private var active: UUID?

    /// Match callbacks only through the exact HTTPS session that initiated the
    /// sign-in. A cold launch, stale session or unsolicited link cannot finish it.
    func begin(
        next: String,
        via: String,
        in window: UIWindow?,
        privateSession: Bool,
        completion: @escaping @MainActor (Authentication.Result) -> Void
    ) {
        guard session == nil else { return }
        guard let window, let auth = Authentication(product: .current, next: next, via: via) else {
            completion(.failed)
            return
        }
        anchor = window
        let id = UUID()
        active = id
        let session = ASWebAuthenticationSession(
            url: auth.start,
            callback: .https(host: auth.product.host, path: Authentication.callbackPath)
        ) { [weak self] url, error in
            let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
            let succeeded = error == nil
            Task { @MainActor in
                guard let self, self.active == id else { return }
                self.active = nil
                self.session = nil
                if succeeded, let url {
                    completion(auth.finish(url))
                } else {
                    completion(cancelled ? .cancelled : .failed)
                }
            }
        }
        // Keep providers and passkeys in the system browser. Never send an
        // account-link ticket through the user's regular browser session.
        session.prefersEphemeralWebBrowserSession = auth.purpose == .link || privateSession
        session.presentationContextProvider = self
        self.session = session
        if !session.canStart || !session.start() {
            active = nil
            self.session = nil
            completion(.failed)
        }
    }

    func cancel() {
        active = nil
        session?.cancel()
        session = nil
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        anchor ?? ASPresentationAnchor()
    }
}
