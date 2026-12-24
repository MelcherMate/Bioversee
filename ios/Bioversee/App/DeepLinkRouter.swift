import Foundation

/// Parses QR codes, `com.bioversee.app://...` custom URLs, and `https://.../qr?...`
/// universal bridge URLs into in-app navigation destinations.
@MainActor
final class DeepLinkRouter: ObservableObject {
    static let shared = DeepLinkRouter()

    enum TargetScreen: String, Hashable {
        case controls
        case loopcheck
    }

    enum Route: Equatable {
        case device(id: UUID, target: TargetScreen)
        case deviceTag(tag: String, target: TargetScreen)
        case scanner
        case blueprint
    }

    @Published var pendingRoute: Route?

    private init() {}

    /// Distinguishes Supabase OAuth callback URLs from field-operator deep links.
    static func isOAuthCallback(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == AppConfig.oauthCallbackScheme.lowercased() else {
            return false
        }
        if url.host?.lowercased() == "login-callback" {
            return true
        }
        let full = url.absoluteString.lowercased()
        return full.contains("access_token=")
            || full.contains("refresh_token=")
            || full.contains("code=")
            || full.contains("error_description=")
    }

    @discardableResult
    func handle(url: URL) -> Bool {
        guard let route = Self.parse(url: url) else { return false }
        pendingRoute = route
        return true
    }

    @discardableResult
    func handle(scannedText raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }

        if let url = URL(string: trimmed), url.scheme != nil, let route = Self.parse(url: url) {
            pendingRoute = route
            return true
        }

        // Raw UUID fallback
        if let uuid = UUID(uuidString: trimmed) {
            pendingRoute = .device(id: uuid, target: .controls)
            return true
        }

        // Raw P&ID Tag fallback (e.g. "BR-101" or "PLC-101")
        let normalizedTag = trimmed.uppercased()
        if normalizedTag.range(of: #"^[A-Z0-9]{2,10}(-[A-Z0-9]{1,10})+$"#, options: .regularExpression) != nil {
            let defaultTarget: TargetScreen = normalizedTag.contains("PLC") ? .loopcheck : .controls
            pendingRoute = .deviceTag(tag: normalizedTag, target: defaultTarget)
            return true
        }

        return false
    }

    static func parse(url: URL) -> Route? {
        if isOAuthCallback(url) { return nil }

        let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let queryItems = components?.queryItems ?? []
        let query = Dictionary(
            queryItems.compactMap { item -> (String, String)? in
                guard let val = item.value?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !val.isEmpty
                else { return nil }
                return (item.name.lowercased(), val)
            },
            uniquingKeysWith: { first, _ in first }
        )

        if let action = query["action"]?.lowercased() {
            if action == "scan" || action == "scanner" {
                return .scanner
            }
            if action == "blueprint" || action == "map" {
                return .blueprint
            }
        }

        let rawTarget = (query["target"] ?? query["t"] ?? query["qrtarget"] ?? "controls").lowercased()
        let target: TargetScreen =
            (rawTarget == "loopcheck" || rawTarget == "loop" || rawTarget == "io")
            ? .loopcheck
            : .controls

        // 1. Query param: ?d=<uuid> | ?device=<uuid> | ?qrDevice=<uuid>
        if let rawId = query["d"] ?? query["device"] ?? query["qrdevice"] ?? query["id"] {
            if let uuid = UUID(uuidString: rawId) {
                return .device(id: uuid, target: target)
            }
            return .deviceTag(tag: rawId.uppercased(), target: target)
        }

        // 2. Path segment: com.bioversee.app://device/<uuid> or https://.../qr/<uuid>
        let segments = url.pathComponents.filter { $0 != "/" }
        for seg in segments.reversed() {
            if let uuid = UUID(uuidString: seg) {
                return .device(id: uuid, target: target)
            }
        }

        if let host = url.host, let uuid = UUID(uuidString: host) {
            return .device(id: uuid, target: target)
        }

        if let tag = query["tag"], !tag.isEmpty {
            return .deviceTag(tag: tag.uppercased(), target: target)
        }

        return nil
    }
}
