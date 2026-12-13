#if DEBUG && targetEnvironment(simulator)
    import Foundation

    /// The simulator can display a local fixture server. That web view rejects
    /// all navigation off loopback and cannot start or exchange a real sign-in.
    enum SimulatorPreview {
        private static let settings = ProcessInfo.processInfo.environment
        static let port = settings["SHARPEN_PREVIEW_PORT"].flatMap(UInt16.init).flatMap {
            $0 > 1023 ? Int($0) : nil
        }
        static var enabled: Bool { port != nil }

        static func local(_ product: Product, target: URL, initial: Bool = false) -> URL? {
            guard let port else { return nil }
            guard product.accepts(target),
                var url = URLComponents(url: target, resolvingAgainstBaseURL: false)
            else { return nil }
            if initial, let path = settings["SHARPEN_PREVIEW_PATH"], path.hasPrefix("/") {
                url.path = path
            } else if url.path == "/" {
                url.path = product.root
            } else if !url.path.hasPrefix(product.root) {
                url.path = product.root + url.path
            }
            url.scheme = "http"
            url.host = "127.0.0.1"
            url.port = port
            return url.url
        }

        static func accepts(_ url: URL) -> Bool {
            enabled && url.scheme == "http" && url.host == "127.0.0.1" && url.port == port
                && url.user == nil && url.password == nil
        }
    }
#endif
