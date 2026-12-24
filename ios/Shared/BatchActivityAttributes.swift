import ActivityKit
import Foundation

struct BatchActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var temperatureC: Double?
        var ph: Double?
        var levelPercent: Double?
        var tmpKpa: Double?
        var turbidityNtu: Double?
        var activeOutputsSummary: String
        var hasAlert: Bool
        var alertSummary: String?
        var updatedAt: Date

        var formattedTemp: String {
            guard let temperatureC else { return "—" }
            return String(format: "%.1f°C", temperatureC)
        }

        var formattedCompactTemp: String {
            guard let temperatureC else { return "—°" }
            return String(format: "%.1f°", temperatureC)
        }

        var formattedPh: String {
            guard let ph else { return "—" }
            return String(format: "%.2f", ph)
        }

        var formattedLevelOrTmpLabel: String {
            if levelPercent != nil { return "LEVEL" }
            if tmpKpa != nil { return "TMP" }
            return "LEVEL"
        }

        var formattedLevelOrTmpValue: String {
            if let levelPercent {
                return String(format: "%.0f%%", max(0, min(100, levelPercent)))
            }
            if let tmpKpa {
                return String(format: "%.1f kPa", tmpKpa)
            }
            return "—"
        }

        var clampedLevelFraction: Double {
            guard let levelPercent else { return 0 }
            return max(0, min(1, levelPercent / 100.0))
        }
    }

    var deviceId: String
    var tag: String
    var unitName: String
    var plantName: String
    var unitTypeTitle: String
}
