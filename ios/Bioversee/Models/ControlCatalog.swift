import Foundation

enum ControlKind {
    case switchControl
    case slider
}

struct DeviceControl: Identifiable, Hashable {
    let id: String
    let kind: ControlKind
    let name: String
    let label: String
    let min: Double
    let max: Double
    let unit: String?
    /// Slider snap interval (e.g. 10 for aerator %).
    let step: Double
    /// Optional equipment config flag that must be enabled (empty config shows all).
    let equipmentKey: String?

    init(
        kind: ControlKind,
        name: String,
        label: String,
        min: Double = 0,
        max: Double = 100,
        unit: String? = nil,
        step: Double = 1,
        equipmentKey: String? = nil
    ) {
        self.id = name
        self.kind = kind
        self.name = name
        self.label = label
        self.min = min
        self.max = max
        self.unit = unit
        self.step = step
        self.equipmentKey = equipmentKey
    }
}

enum ControlCatalog {
    static func controls(for type: DeviceType) -> [DeviceControl] {
        switch type {
        case .bioreactor:
            return [
                .init(kind: .switchControl, name: "switchJacketPump", label: "Jacket", equipmentKey: "thermal_jacket"),
                .init(kind: .slider, name: "temperature_setpoint", label: "Temp setpoint", min: 15, max: 50, unit: "°C", step: 0.5, equipmentKey: "thermal_jacket"),
                .init(kind: .switchControl, name: "switchDoseControl", label: "Dosing", equipmentKey: "dosing"),
                .init(kind: .slider, name: "ph_setpoint", label: "pH setpoint", min: 4, max: 10, unit: "pH", step: 0.05, equipmentKey: "dosing"),
                .init(kind: .slider, name: "rotor", label: "Mixer", min: 0, max: 300, unit: "rpm", equipmentKey: "stirrer"),
                .init(kind: .slider, name: "aerator", label: "Aerator", step: 10, equipmentKey: "aerator"),
            ]
        case .membraneBioreactor:
            return [
                .init(kind: .switchControl, name: "uvLamp", label: "UV Lamp", equipmentKey: "uv_lamp"),
                .init(kind: .slider, name: "uvIntensity", label: "UV Intensity", min: 0, max: 100, unit: "%", step: 5, equipmentKey: "uv_lamp"),
                .init(kind: .switchControl, name: "permeatePump", label: "Permeate Pump", equipmentKey: "permeate_pump"),
                .init(kind: .switchControl, name: "backwashValve", label: "Backwash", equipmentKey: "backwash_valve"),
                .init(kind: .switchControl, name: "switchDoseControl", label: "Oxidant / CIP", equipmentKey: "dosing"),
                .init(kind: .slider, name: "ph_setpoint", label: "pH setpoint", min: 4, max: 10, unit: "pH", step: 0.05, equipmentKey: "dosing"),
                .init(kind: .switchControl, name: "switchJacketPump", label: "Jacket", equipmentKey: "thermal_jacket"),
                .init(kind: .slider, name: "temperature_setpoint", label: "Temp setpoint", min: 15, max: 50, unit: "°C", step: 0.5, equipmentKey: "thermal_jacket"),
                .init(kind: .slider, name: "aerator", label: "Air Scour", step: 10, equipmentKey: "aerator"),
                .init(kind: .slider, name: "rotor", label: "Stirrer", min: 0, max: 300, unit: "rpm", equipmentKey: "stirrer"),
            ]
        case .pressureVessel:
            return [
                .init(kind: .slider, name: "vesselLevel", label: "Water level"),
            ]
        case .waterPurifier:
            return [
                .init(kind: .switchControl, name: "switchPump1", label: "Puffer → Active"),
                .init(kind: .switchControl, name: "switchPump2", label: "Additive → Active"),
                .init(kind: .switchControl, name: "switchPump3", label: "Active → Clean"),
                .init(kind: .slider, name: "agitator", label: "Agitator"),
            ]
        case .pipeFitting, .unknown:
            return []
        }
    }

    static func controls(for device: AccessibleDevice) -> [DeviceControl] {
        let base = controls(for: device.type)
        guard !device.enabledEquipment.isEmpty else { return base }
        return base.filter { control in
            guard let key = control.equipmentKey else { return true }
            return device.enabledEquipment.contains(key)
        }
    }
}

struct SensorChartSpec: Identifiable, Hashable {
    var id: String { name }
    let name: String
    let label: String
    let equipmentKey: String?

    init(name: String, label: String, equipmentKey: String? = nil) {
        self.name = name
        self.label = label
        self.equipmentKey = equipmentKey
    }
}

enum SensorCatalog {
    static func charts(for type: DeviceType) -> [SensorChartSpec] {
        switch type {
        case .bioreactor:
            return [
                .init(name: "temperature", label: "Temperature", equipmentKey: "sensor_temperature"),
                .init(name: "ph", label: "pH", equipmentKey: "sensor_ph"),
            ]
        case .membraneBioreactor:
            return [
                .init(name: "tmp", label: "Transmembrane Pressure (kPa)", equipmentKey: "sensor_tmp"),
                .init(name: "uvIrradiance", label: "UV Irradiance (mW/cm²)", equipmentKey: "sensor_uv_irradiance"),
                .init(name: "turbidity", label: "Turbidity (NTU)", equipmentKey: "sensor_turbidity"),
                .init(name: "temperature", label: "Temperature (°C)", equipmentKey: "sensor_temperature"),
                .init(name: "ph", label: "pH", equipmentKey: "sensor_ph"),
            ]
        case .waterPurifier:
            return [
                .init(name: "pufferwtlvl", label: "Buffer water level"),
            ]
        case .pressureVessel, .pipeFitting, .unknown:
            return []
        }
    }

    static func charts(for device: AccessibleDevice) -> [SensorChartSpec] {
        let base = charts(for: device.type)
        guard !device.enabledEquipment.isEmpty else { return base }
        return base.filter { spec in
            guard let key = spec.equipmentKey else { return true }
            return device.enabledEquipment.contains(key)
        }
    }
}
