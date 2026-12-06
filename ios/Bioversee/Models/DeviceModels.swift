import Foundation

enum DeviceType: String, Codable, CaseIterable, Identifiable, Hashable {
    case bioreactor
    case membraneBioreactor = "membrane_bioreactor"
    case pressureVessel = "pressure_vessel"
    case waterPurifier = "water_purifier"
    case pipeFitting = "pipe_fitting"
    case unknown

    var id: String { rawValue }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = (try? container.decode(String.self)) ?? ""
        self = DeviceType(rawValue: raw) ?? .unknown
    }

    var title: String {
        switch self {
        case .bioreactor: return "Bioreactor"
        case .pressureVessel: return "Pressure Vessel"
        case .membraneBioreactor: return "Membrane PMR"
        case .waterPurifier: return "Water Purifier"
        case .pipeFitting: return "Inline Fitting"
        case .unknown: return "Unit"
        }
    }

    var isInlineFitting: Bool {
        self == .pipeFitting
    }
}

struct PlantTag: Hashable, Codable {
    let full: String
    let service: String?
}

struct AccessibleDevice: Identifiable, Hashable, Codable {
    let id: UUID
    let ownerId: UUID
    let plantId: UUID?
    let plantName: String?
    let type: DeviceType
    let name: String
    let createdAt: String
    let updatedAt: String
    let role: String
    let isOwner: Bool
    /// Working volume in liters (from device config); defaults by type.
    let tankCapacityLiters: Double
    let tag: PlantTag?
    let architectureTitle: String?
    let pipingSummary: String?
    let controllerPlatform: String?
    let controllerModules: [String]
    let wiringCount: Int
    /// Enabled equipment keys parsed from config (`uv_lamp`, `permeate_pump`, `stirrer`, ...). Empty = show defaults.
    let enabledEquipment: Set<String>

    var canOperate: Bool {
        role == "owner" || role == "admin" || role == "operator"
    }

    var displayTitle: String {
        if let service = tag?.service, !service.isEmpty {
            return service
        }
        return name
    }

    init(
        id: UUID,
        ownerId: UUID,
        plantId: UUID? = nil,
        plantName: String? = nil,
        type: DeviceType,
        name: String,
        createdAt: String,
        updatedAt: String,
        role: String,
        isOwner: Bool,
        tankCapacityLiters: Double = BioreactorVolume.defaultCapacityLiters,
        tag: PlantTag? = nil,
        architectureTitle: String? = nil,
        pipingSummary: String? = nil,
        controllerPlatform: String? = nil,
        controllerModules: [String] = [],
        wiringCount: Int = 0,
        enabledEquipment: Set<String> = []
    ) {
        self.id = id
        self.ownerId = ownerId
        self.plantId = plantId
        self.plantName = plantName
        self.type = type
        self.name = name
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.role = role
        self.isOwner = isOwner
        self.tankCapacityLiters = tankCapacityLiters
        self.tag = tag
        self.architectureTitle = architectureTitle
        self.pipingSummary = pipingSummary
        self.controllerPlatform = controllerPlatform
        self.controllerModules = controllerModules
        self.wiringCount = wiringCount
        self.enabledEquipment = enabledEquipment
    }
}

struct DeviceRow: Decodable {
    let id: UUID
    let ownerId: UUID
    let plantId: UUID?
    let type: DeviceType
    let name: String
    let createdAt: String
    let updatedAt: String
    let config: JSONValue?

    enum CodingKeys: String, CodingKey {
        case id
        case ownerId = "owner_id"
        case plantId = "plant_id"
        case type
        case name
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case config
    }
}

struct DeviceMemberRow: Decodable {
    let deviceId: UUID
    let role: String

    enum CodingKeys: String, CodingKey {
        case deviceId = "device_id"
        case role
    }
}

struct PlantRow: Decodable {
    let id: UUID
    let name: String
}

// MARK: - Device config parsers

enum BioreactorVolume {
    static let defaultCapacityLiters: Double = 1000
    static let defaultPmrCapacityLiters: Double = 2.5

    /// Matches web `tankCapacityLiters` / `litersFromM3`.
    static func capacityLiters(from config: JSONValue?, type: DeviceType = .bioreactor) -> Double {
        if let volumeM3 = volumeM3(from: config), volumeM3 > 0 {
            return volumeM3 * 1000
        }
        return type == .membraneBioreactor ? defaultPmrCapacityLiters : defaultCapacityLiters
    }

    private static func volumeM3(from config: JSONValue?) -> Double? {
        guard let root = config?.objectValue else { return nil }
        let nested =
            root["membrane_reactor"]?.objectValue
            ?? root["bioreactor"]?.objectValue
            ?? root
        guard let value = nested["volume_m3"]?.numberValue, value.isFinite, value > 0 else {
            return nil
        }
        return value
    }
}

enum DeviceConfigParser {
    static func parseTag(from config: JSONValue?) -> PlantTag? {
        guard let root = config?.objectValue, let rawTag = root["tag"] else { return nil }
        if let full = rawTag.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !full.isEmpty {
            return PlantTag(full: full.uppercased(), service: nil)
        }
        guard let obj = rawTag.objectValue else { return nil }
        let explicitFull = obj["full"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        let area = obj["area"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        let type = obj["type"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        let number = obj["number"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        let suffix = obj["suffix"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        let service = obj["service"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines)

        let core = !type.isEmpty && !number.isEmpty ? "\(type)-\(number)\(suffix)" : "\(type)\(number)\(suffix)"
        let composed = area.isEmpty ? core : "\(area)-\(core)"
        let full = composed.isEmpty ? explicitFull : composed
        guard !full.isEmpty else { return nil }
        return PlantTag(full: full, service: (service?.isEmpty == false) ? service : nil)
    }

    static func parseArchitectureTitle(from config: JSONValue?, type: DeviceType) -> String? {
        guard type == .membraneBioreactor,
              let root = config?.objectValue,
              let nested = root["membrane_reactor"]?.objectValue,
              let arch = nested["architecture"]?.stringValue
        else { return nil }
        switch arch {
        case "submerged_hollow_fiber": return "Hollow-Fiber PMR"
        case "submerged_flat_sheet": return "Flat-Sheet PMR"
        case "slurry_photoreactor": return "Photocatalytic Slurry"
        default: return nil
        }
    }

    static func parsePipingSummary(from config: JSONValue?, type: DeviceType) -> String? {
        guard let root = config?.objectValue else { return nil }
        let nested = root["membrane_reactor"]?.objectValue ?? root["bioreactor"]?.objectValue ?? root
        guard let piping = nested["piping"]?.objectValue else { return nil }
        let std = piping["standard"]?.stringValue ?? (type == .membraneBioreactor ? "LAB" : "DIN")
        let inlet = piping["inletSize"]?.stringValue ?? (std == "LAB" ? "8 mm" : "DN15")
        let outlet = piping["outletSize"]?.stringValue ?? (std == "LAB" ? "12 mm" : "DN50")
        if type == .membraneBioreactor, let perm = piping["permeateSize"]?.stringValue, !perm.isEmpty {
            return "\(std) · \(inlet) / \(outlet) / \(perm)"
        }
        return "\(std) · \(inlet) / \(outlet)"
    }

    static func parseController(from config: JSONValue?) -> (platform: String?, modules: [String], wiringCount: Int) {
        guard let root = config?.objectValue else { return (nil, [], 0) }
        var platformLabel: String?
        var modules: [String] = []
        if let ctrl = root["controller"]?.objectValue {
            if let plat = ctrl["platform"]?.stringValue {
                switch plat {
                case "revpi_connect": platformLabel = "RevPi Connect"
                case "revpi_core": platformLabel = "RevPi Core"
                case "revpi_compact": platformLabel = "RevPi Compact"
                case "plc_modbus": platformLabel = "External PLC"
                case "raspberry_pi": platformLabel = "Raspberry Pi"
                default: platformLabel = plat
                }
            }
            if let mods = ctrl["modules"]?.arrayValue {
                modules = mods.compactMap(\.stringValue)
            }
        }
        let wiringCount = root["pi"]?.objectValue?["wiring"]?.arrayValue?.count ?? 0
        if platformLabel == nil && wiringCount > 0 {
            platformLabel = "Raspberry Pi"
        }
        return (platformLabel, modules, wiringCount)
    }

    static func parseEnabledEquipment(from config: JSONValue?) -> Set<String> {
        guard let root = config?.objectValue else { return [] }
        let nested = root["membrane_reactor"]?.objectValue ?? root["bioreactor"]?.objectValue ?? root
        guard let eq = nested["equipment"]?.objectValue else { return [] }
        var enabled: Set<String> = []
        for (key, value) in eq where value.boolValue == true {
            enabled.insert(key)
        }
        return enabled
    }
}

/// Minimal JSON tree for decoding `devices.config` jsonb.
enum JSONValue: Decodable, Hashable {
    case object([String: JSONValue])
    case array([JSONValue])
    case string(String)
    case number(Double)
    case bool(Bool)
    case null

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else {
            self = .null
        }
    }

    var objectValue: [String: JSONValue]? {
        if case let .object(value) = self { return value }
        return nil
    }

    var arrayValue: [JSONValue]? {
        if case let .array(value) = self { return value }
        return nil
    }

    var stringValue: String? {
        if case let .string(value) = self { return value }
        return nil
    }

    var boolValue: Bool? {
        if case let .bool(value) = self { return value }
        return nil
    }

    var numberValue: Double? {
        if case let .number(value) = self { return value }
        return nil
    }
}
