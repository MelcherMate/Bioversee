import ActivityKit
import Foundation

/// Manages ActivityKit Live Activities (Lock Screen + Dynamic Island) for active
/// bioreactor / PMR / process batches without requiring paid-team push entitlements.
@MainActor
final class LiveActivityManager: ObservableObject {
    static let shared = LiveActivityManager()

    @Published private(set) var pinnedDeviceIds: Set<UUID> = []
    @Published var lastErrorMessage: String?

    private init() {
        refreshActiveSetFromSystem()
    }

    var areActivitiesEnabled: Bool {
        ActivityAuthorizationInfo().areActivitiesEnabled
    }

    func isPinned(_ deviceId: UUID) -> Bool {
        pinnedDeviceIds.contains(deviceId)
    }

    func refreshActiveSetFromSystem() {
        var active: Set<UUID> = []
        for activity in Activity<BatchActivityAttributes>.activities {
            switch activity.activityState {
            case .active, .stale:
                if let uuid = UUID(uuidString: activity.attributes.deviceId) {
                    active.insert(uuid)
                }
            case .pending, .ended, .dismissed:
                // `pending` (iOS 26): scheduled but not started yet, so not pinned.
                break
            @unknown default:
                break
            }
        }
        pinnedDeviceIds = active
    }

    func togglePin(device: AccessibleDevice, overview: DeviceOverview?) async {
        refreshActiveSetFromSystem()
        if isPinned(device.id) {
            await stop(deviceId: device.id)
        } else {
            await start(device: device, overview: overview)
        }
    }

    func start(device: AccessibleDevice, overview: DeviceOverview?) async {
        lastErrorMessage = nil
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            lastErrorMessage = "Live Activities are turned off in iOS Settings → Bioversee."
            return
        }

        // End any existing activity for this same unit before requesting a fresh one.
        await stop(deviceId: device.id)

        let attributes = BatchActivityAttributes(
            deviceId: device.id.uuidString,
            tag: device.tag?.full ?? device.name,
            unitName: device.displayTitle,
            plantName: device.plantName ?? "Plant",
            unitTypeTitle: device.architectureTitle ?? device.type.title
        )
        let state = Self.makeContentState(from: overview)
        let content = ActivityContent(
            state: state,
            staleDate: Date().addingTimeInterval(120)
        )

        do {
            _ = try Activity.request(
                attributes: attributes,
                content: content,
                pushType: nil
            )
            refreshActiveSetFromSystem()
        } catch {
            lastErrorMessage = "Could not start Live Activity: \(error.localizedDescription)"
        }
    }

    func update(device: AccessibleDevice, overview: DeviceOverview?) async {
        let targetId = device.id.uuidString.lowercased()
        let matches = Activity<BatchActivityAttributes>.activities.filter {
            $0.attributes.deviceId.lowercased() == targetId
                && ($0.activityState == .active || $0.activityState == .stale)
        }
        guard !matches.isEmpty else {
            refreshActiveSetFromSystem()
            return
        }

        let state = Self.makeContentState(from: overview)
        let content = ActivityContent(
            state: state,
            staleDate: Date().addingTimeInterval(120)
        )
        for activity in matches {
            await activity.update(content)
        }
        refreshActiveSetFromSystem()
    }

    func syncAll(
        devices: [AccessibleDevice],
        overviews: [UUID: DeviceOverview]
    ) async {
        refreshActiveSetFromSystem()
        guard !pinnedDeviceIds.isEmpty else { return }

        let byId = Dictionary(uniqueKeysWithValues: devices.map { ($0.id, $0) })
        for deviceId in pinnedDeviceIds {
            if let device = byId[deviceId] {
                await update(device: device, overview: overviews[deviceId])
            }
        }
    }

    func stop(deviceId: UUID) async {
        let targetId = deviceId.uuidString.lowercased()
        for activity in Activity<BatchActivityAttributes>.activities
        where activity.attributes.deviceId.lowercased() == targetId {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        refreshActiveSetFromSystem()
    }

    func stopAll() async {
        for activity in Activity<BatchActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        refreshActiveSetFromSystem()
    }

    static func makeContentState(
        from overview: DeviceOverview?
    ) -> BatchActivityAttributes.ContentState {
        guard let overview else {
            return BatchActivityAttributes.ContentState(
                temperatureC: nil,
                ph: nil,
                levelPercent: nil,
                tmpKpa: nil,
                turbidityNtu: nil,
                activeOutputsSummary: "Syncing telemetry…",
                hasAlert: false,
                alertSummary: nil,
                updatedAt: Date()
            )
        }

        var outputParts: [String] = []
        if overview.rotorRpm > 0 {
            outputParts.append("Mix \(Int(overview.rotorRpm.rounded())) rpm")
        }
        if overview.aeratorPercent > 0 {
            outputParts.append("Air \(Int(overview.aeratorPercent.rounded()))%")
        }
        outputParts.append(contentsOf: overview.activePumps)
        let outputsSummary = outputParts.isEmpty
            ? "All outputs idle"
            : outputParts.joined(separator: " · ")

        var alerts: [String] = []
        if let tmp = overview.tmpKpa, tmp > 60 {
            alerts.append(String(format: "High TMP %.1f kPa", tmp))
        }
        if let t = overview.temperature, t > 45 || t < 5 {
            alerts.append(String(format: "Temp %.1f°C out of range", t))
        }
        if let p = overview.ph, p > 0, p < 4 || p > 9.5 {
            alerts.append(String(format: "pH %.2f out of range", p))
        }
        if let ntu = overview.turbidity, ntu > 80 {
            alerts.append(String(format: "Turbidity %.0f NTU", ntu))
        }

        return BatchActivityAttributes.ContentState(
            temperatureC: overview.temperature,
            ph: overview.ph,
            levelPercent: overview.waterLevelPercent,
            tmpKpa: overview.tmpKpa,
            turbidityNtu: overview.turbidity,
            activeOutputsSummary: outputsSummary,
            hasAlert: overview.hasAlert,
            alertSummary: alerts.isEmpty ? nil : alerts.joined(separator: " · "),
            updatedAt: Date()
        )
    }
}
