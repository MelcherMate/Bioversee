import Foundation
import Supabase

/// Compact live snapshot for reactor & PMR list cards.
struct DeviceOverview: Equatable {
    var temperature: Double?
    var ph: Double?
    var pressure: Double?
    var tmpKpa: Double?
    var uvIrradiance: Double?
    var turbidity: Double?
    var jacketOn = false
    var doseOn = false
    var acidOn = false
    var baseOn = false
    var uvLampOn = false
    var permeatePumpOn = false
    var backwashOn = false
    var uvIntensityPercent: Double = 0
    var rotorRpm: Double = 0
    var aeratorPercent: Double = 0
    var waterLevelPercent: Double?

    var hasAlert: Bool {
        if let tmpKpa, tmpKpa > 60 { return true }
        if let temperature, temperature > 45 || temperature < 5 { return true }
        if let ph, ph > 0, ph < 4 || ph > 9.5 { return true }
        if let turbidity, turbidity > 80 { return true }
        return false
    }

    var activePumps: [String] {
        var names: [String] = []
        if uvLampOn { names.append("UV") }
        if permeatePumpOn { names.append("Permeate") }
        if backwashOn { names.append("Backwash") }
        if jacketOn { names.append("Jacket") }
        if doseOn {
            if acidOn { names.append("Acid") }
            else if baseOn { names.append("Base") }
            else { names.append("Dose") }
        } else {
            if acidOn { names.append("Acid") }
            if baseOn { names.append("Base") }
        }
        return names
    }
}

enum DeviceOverviewService {
    static func fetchUnitOverview(deviceId: UUID) async throws -> DeviceOverview {
        async let switches = latestSwitchMap(deviceId: deviceId)
        async let sliders = latestSliderMap(deviceId: deviceId)
        async let sensors = latestSensorMap(deviceId: deviceId)

        let switchMap = try await switches
        let sliderMap = try await sliders
        let sensorMap = try await sensors

        return DeviceOverview(
            temperature: sensorMap["temperature"],
            ph: sensorMap["ph"],
            pressure: sensorMap["pressure"],
            tmpKpa: sensorMap["tmp"],
            uvIrradiance: sensorMap["uvIrradiance"],
            turbidity: sensorMap["turbidity"],
            jacketOn: switchMap["switchJacketPump"]
                ?? switchMap["switchWarmWaterPump"]
                ?? switchMap["switchColdWaterPump"]
                ?? false,
            doseOn: switchMap["switchDoseControl"]
                ?? switchMap["switchAcidPump"]
                ?? switchMap["switchBasePump"]
                ?? false,
            acidOn: switchMap["switchAcidPump"] ?? false,
            baseOn: switchMap["switchBasePump"] ?? false,
            uvLampOn: switchMap["uvLamp"] ?? false,
            permeatePumpOn: switchMap["permeatePump"] ?? false,
            backwashOn: switchMap["backwashValve"] ?? false,
            uvIntensityPercent: sliderMap["uvIntensity"] ?? 0,
            rotorRpm: sliderMap["rotor"] ?? 0,
            aeratorPercent: sliderMap["aerator"] ?? 0,
            waterLevelPercent: sliderMap["water_level"] ?? sensorMap["water_level"]
        )
    }

    static func fetchOverviews(
        for devices: [AccessibleDevice]
    ) async -> [UUID: DeviceOverview] {
        await withTaskGroup(of: (UUID, DeviceOverview?).self) { group in
            for device in devices where device.type == .bioreactor || device.type == .membraneBioreactor {
                group.addTask {
                    do {
                        let overview = try await fetchUnitOverview(deviceId: device.id)
                        return (device.id, overview)
                    } catch {
                        return (device.id, nil)
                    }
                }
            }

            var result: [UUID: DeviceOverview] = [:]
            for await (id, overview) in group {
                if let overview {
                    result[id] = overview
                }
            }
            return result
        }
    }

    private static func latestSwitchMap(deviceId: UUID) async throws -> [String: Bool] {
        struct Row: Decodable {
            let name: String
            let state: Bool
        }
        let rows: [Row] = try await SupabaseManager.client
            .from("actuator_switches")
            .select("name, state")
            .eq("device_id", value: deviceId.uuidString)
            .order("created_at", ascending: false)
            .limit(40)
            .execute()
            .value

        var map: [String: Bool] = [:]
        for row in rows where map[row.name] == nil {
            map[row.name] = row.state
        }
        return map
    }

    private static func latestSliderMap(deviceId: UUID) async throws -> [String: Double] {
        struct Row: Decodable {
            let name: String
            let state: Double
        }
        let rows: [Row] = try await SupabaseManager.client
            .from("actuator_sliders")
            .select("name, state")
            .eq("device_id", value: deviceId.uuidString)
            .order("created_at", ascending: false)
            .limit(40)
            .execute()
            .value

        var map: [String: Double] = [:]
        for row in rows where map[row.name] == nil {
            map[row.name] = row.state
        }
        return map
    }

    private static func latestSensorMap(deviceId: UUID) async throws -> [String: Double] {
        struct Row: Decodable {
            let name: String
            let value: Double
        }
        let rows: [Row] = try await SupabaseManager.client
            .from("sensors")
            .select("name, value")
            .eq("device_id", value: deviceId.uuidString)
            .order("created_at", ascending: false)
            .limit(60)
            .execute()
            .value

        var map: [String: Double] = [:]
        for row in rows where map[row.name] == nil {
            map[row.name] = row.value
        }
        return map
    }
}
