import CoreGraphics
import Foundation
import Supabase

// MARK: - Blueprint Graph Models

enum BlueprintFittingKind: String, Hashable {
    case valve
    case pump
    case waterSource = "water_source"
    case waterSink = "water_sink"
    case airCompressor = "air_compressor"
    case jacketUtility = "jacket_utility"
    case doseUtility = "dose_utility"
    case membraneCell = "membrane_cell"
    case cross
    case fork2
    case fork3
    case reducer

    var title: String {
        switch self {
        case .valve: return "Control Valve"
        case .pump: return "Centrifugal Pump"
        case .waterSource: return "Water Supply"
        case .waterSink: return "Drain / Sink"
        case .airCompressor: return "Air Compressor"
        case .jacketUtility: return "Thermal Jacket Skid"
        case .doseUtility: return "Acid/Base Dosing Skid"
        case .membraneCell: return "Cross-Flow Membrane"
        case .cross: return "4-Way Cross"
        case .fork2: return "2-Branch Manifold"
        case .fork3: return "3-Branch Manifold"
        case .reducer: return "Pipe Reducer"
        }
    }

    var systemImage: String {
        switch self {
        case .valve: return "dial.medium.fill"
        case .pump: return "fan.fill"
        case .waterSource: return "drop.circle.fill"
        case .waterSink: return "arrow.down.to.line.circle.fill"
        case .airCompressor: return "wind"
        case .jacketUtility: return "thermometer.medium"
        case .doseUtility: return "eyedropper.halffull"
        case .membraneCell: return "line.3.horizontal.decrease.circle.fill"
        case .cross, .fork2, .fork3: return "arrow.triangle.branch"
        case .reducer: return "trapezoid.and.line.horizontal.fill"
        }
    }

    var isJunction: Bool {
        switch self {
        case .cross, .fork2, .fork3, .reducer:
            return true
        default:
            return false
        }
    }
}

enum BlueprintPipeMedium: String, Hashable, CaseIterable {
    case water
    case permeate
    case air
    case thermal
    case dose

    var label: String {
        switch self {
        case .water: return "Process"
        case .permeate: return "Permeate"
        case .air: return "Air"
        case .thermal: return "Jacket"
        case .dose: return "Dosing"
        }
    }
}

enum BlueprintFlowState: Equatable {
    case flowing
    case blocked
    case idle
}

struct BlueprintNode: Identifiable, Hashable {
    let id: UUID
    let plantId: UUID
    let type: DeviceType
    let name: String
    let tag: String
    let serviceTitle: String
    let position: CGPoint
    let hasSavedPosition: Bool
    let fittingKind: BlueprintFittingKind?
    /// 0..100 for control valves
    let valvePercent: Double?
    let isOpen: Bool
    let isRunning: Bool?
    let specSummary: String?

    var isReactorOrUnit: Bool {
        !type.isInlineFitting && fittingKind == nil
    }

    var alignmentBadgeText: String? {
        guard let kind = fittingKind else { return nil }
        switch kind {
        case .valve:
            let pct = Int((valvePercent ?? (isOpen ? 100 : 0)).rounded())
            return pct <= 0 ? "CLOSED" : "\(pct)%"
        case .pump, .airCompressor:
            return (isRunning ?? true) ? "ON" : "STOP"
        case .waterSource, .jacketUtility, .doseUtility, .membraneCell:
            return isOpen ? "OPEN" : "SHUT"
        case .waterSink:
            return "DRAIN"
        case .reducer:
            return specSummary
        case .cross, .fork2, .fork3:
            return nil
        }
    }

    var blocksFlow: Bool {
        guard let kind = fittingKind else { return false }
        switch kind {
        case .valve:
            return !isOpen || (valvePercent ?? 100) <= 0.5
        case .pump, .airCompressor:
            return (isRunning ?? true) == false
        case .waterSource, .jacketUtility, .doseUtility, .membraneCell:
            return !isOpen
        default:
            return false
        }
    }
}

struct BlueprintConnection: Identifiable, Hashable {
    let id: UUID
    let sourceDeviceId: UUID
    let targetDeviceId: UUID
    let sourceHandle: String
    let targetHandle: String
    let medium: BlueprintPipeMedium
}

struct PlantBlueprintGraph: Equatable {
    let plantId: UUID
    let nodes: [BlueprintNode]
    let connections: [BlueprintConnection]

    var valveSummary: (openCount: Int, closedCount: Int, activePumpCount: Int) {
        var openValves = 0
        var closedValves = 0
        var runningPumps = 0
        for node in nodes {
            if node.fittingKind == .valve {
                if node.blocksFlow { closedValves += 1 } else { openValves += 1 }
            } else if node.fittingKind == .pump || node.fittingKind == .airCompressor {
                if node.isRunning ?? true { runningPumps += 1 }
            }
        }
        return (openValves, closedValves, runningPumps)
    }

    /// Computes live flow states across all connections using inline valve/pump
    /// alignments and live reactor actuator states from `overviews`.
    func evaluateEdgeFlows(overviews: [UUID: DeviceOverview]) -> [UUID: BlueprintFlowState] {
        let nodeById = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        var outgoing: [UUID: [BlueprintConnection]] = [:]
        for conn in connections {
            outgoing[conn.sourceDeviceId, default: []].append(conn)
        }

        // Seed active flow drivers
        var energizedNodes: Set<UUID> = []
        for node in nodes {
            switch node.fittingKind {
            case .waterSource:
                if node.isOpen { energizedNodes.insert(node.id) }
            case .pump:
                if node.isRunning ?? true { energizedNodes.insert(node.id) }
            case .airCompressor:
                if node.isRunning ?? true { energizedNodes.insert(node.id) }
            case .jacketUtility:
                // Energized when open and any connected reactor runs its jacket loop
                let connectedReactorActive = connections.contains { c in
                    (c.sourceDeviceId == node.id || c.targetDeviceId == node.id)
                        && (overviews[c.targetDeviceId]?.jacketOn == true
                            || overviews[c.sourceDeviceId]?.jacketOn == true)
                }
                if node.isOpen && connectedReactorActive {
                    energizedNodes.insert(node.id)
                }
            case .doseUtility:
                let connectedDoseActive = connections.contains { c in
                    (c.sourceDeviceId == node.id || c.targetDeviceId == node.id)
                        && (overviews[c.targetDeviceId]?.doseOn == true
                            || overviews[c.targetDeviceId]?.acidOn == true
                            || overviews[c.targetDeviceId]?.baseOn == true)
                }
                if node.isOpen && connectedDoseActive {
                    energizedNodes.insert(node.id)
                }
            default:
                if node.isReactorOrUnit, let ov = overviews[node.id] {
                    if ov.permeatePumpOn || ov.backwashOn || (ov.waterLevelPercent ?? 0) > 5 {
                        // A filled vessel feeds open gravity/pumped discharge lines when downstream pump/valve is open
                        if ov.permeatePumpOn || ov.backwashOn {
                            energizedNodes.insert(node.id)
                        }
                    }
                }
            }
        }

        // Also energize upstream lines pulled by a running inline pump from a filled vessel or open source
        for conn in connections {
            if let dst = nodeById[conn.targetDeviceId],
               dst.fittingKind == .pump,
               dst.isRunning ?? true,
               let src = nodeById[conn.sourceDeviceId],
               !src.blocksFlow
            {
                if src.isReactorOrUnit {
                    if (overviews[src.id]?.waterLevelPercent ?? 50) > 1 {
                        energizedNodes.insert(src.id)
                    }
                } else {
                    energizedNodes.insert(src.id)
                }
            }
        }

        // BFS propagation through non-blocking inline equipment & junctions
        var visited = energizedNodes
        var queue = Array(energizedNodes)
        var flowingEdges: Set<UUID> = []

        while !queue.isEmpty {
            let currentId = queue.removeFirst()
            guard let currentNode = nodeById[currentId], !currentNode.blocksFlow else {
                continue
            }

            for edge in outgoing[currentId] ?? [] {
                guard let targetNode = nodeById[edge.targetDeviceId] else { continue }
                if targetNode.blocksFlow {
                    continue
                }
                // Check reactor utility gating for air / thermal / dose ports
                if targetNode.isReactorOrUnit, let ov = overviews[targetNode.id] {
                    if edge.medium == .air && ov.aeratorPercent <= 0 && currentNode.fittingKind == .airCompressor {
                        continue
                    }
                    if edge.medium == .thermal && !ov.jacketOn {
                        continue
                    }
                    if edge.medium == .dose && !(ov.doseOn || ov.acidOn || ov.baseOn) {
                        continue
                    }
                }

                flowingEdges.insert(edge.id)

                // Continue propagating across inline fittings / junctions (stop at terminal sinks or storage vessels unless vessel itself pumps out)
                if !targetNode.isReactorOrUnit && targetNode.fittingKind != .waterSink {
                    if !visited.contains(targetNode.id) {
                        visited.insert(targetNode.id)
                        queue.append(targetNode.id)
                    }
                }
            }
        }

        var states: [UUID: BlueprintFlowState] = [:]
        for edge in connections {
            let srcBlocked = nodeById[edge.sourceDeviceId]?.blocksFlow == true
            let dstBlocked = nodeById[edge.targetDeviceId]?.blocksFlow == true
            if srcBlocked || dstBlocked {
                states[edge.id] = .blocked
            } else if flowingEdges.contains(edge.id) {
                states[edge.id] = .flowing
            } else {
                states[edge.id] = .idle
            }
        }
        return states
    }
}

// MARK: - Supabase Loader

enum BlueprintGraphService {
    private struct LayoutRow: Decodable {
        let deviceId: UUID
        let x: Double
        let y: Double

        enum CodingKeys: String, CodingKey {
            case deviceId = "device_id"
            case x
            case y
        }
    }

    private struct ConnectionRow: Decodable {
        let id: UUID
        let sourceDeviceId: UUID
        let targetDeviceId: UUID
        let sourceHandle: String?
        let targetHandle: String?

        enum CodingKeys: String, CodingKey {
            case id
            case sourceDeviceId = "source_device_id"
            case targetDeviceId = "target_device_id"
            case sourceHandle = "source_handle"
            case targetHandle = "target_handle"
        }
    }

    static func fetchPlantGraph(plantId: UUID) async throws -> PlantBlueprintGraph {
        async let devicesReq: [DeviceRow] = SupabaseManager.client
            .from("devices")
            .select("id, owner_id, plant_id, type, name, created_at, updated_at, config")
            .eq("plant_id", value: plantId.uuidString)
            .order("created_at", ascending: true)
            .execute()
            .value

        async let layoutsReq: [LayoutRow] = SupabaseManager.client
            .from("plant_node_layouts")
            .select("device_id, x, y")
            .eq("plant_id", value: plantId.uuidString)
            .execute()
            .value

        async let connsReq: [ConnectionRow] = SupabaseManager.client
            .from("plant_connections")
            .select("id, source_device_id, target_device_id, source_handle, target_handle")
            .eq("plant_id", value: plantId.uuidString)
            .execute()
            .value

        let deviceRows = try await devicesReq
        let layoutRows = (try? await layoutsReq) ?? []
        let connRows = (try? await connsReq) ?? []

        let layoutById = Dictionary(
            uniqueKeysWithValues: layoutRows.map { ($0.deviceId, CGPoint(x: $0.x, y: $0.y)) }
        )

        var preliminaryNodes: [BlueprintNode] = []
        for (idx, dev) in deviceRows.enumerated() {
            let parsedTag = DeviceConfigParser.parseTag(from: dev.config)
            let fitting = parseFitting(from: dev)
            let savedPt = layoutById[dev.id]
            let fallbackPt = CGPoint(
                x: Double(idx % 3) * 280.0,
                y: Double(idx / 3) * 210.0
            )
            let tag = parsedTag?.full ?? fallbackShortTag(for: dev, fittingKind: fitting.kind, index: idx)
            let title = parsedTag?.service ?? dev.name

            preliminaryNodes.append(
                BlueprintNode(
                    id: dev.id,
                    plantId: plantId,
                    type: dev.type,
                    name: dev.name,
                    tag: tag,
                    serviceTitle: title,
                    position: savedPt ?? fallbackPt,
                    hasSavedPosition: savedPt != nil,
                    fittingKind: fitting.kind,
                    valvePercent: fitting.valvePercent,
                    isOpen: fitting.isOpen,
                    isRunning: fitting.isRunning,
                    specSummary: fitting.specSummary ?? DeviceConfigParser.parsePipingSummary(from: dev.config, type: dev.type)
                )
            )
        }

        let nodeById = Dictionary(uniqueKeysWithValues: preliminaryNodes.map { ($0.id, $0) })
        let connections: [BlueprintConnection] = connRows.compactMap { row in
            guard let src = nodeById[row.sourceDeviceId],
                  let dst = nodeById[row.targetDeviceId]
            else { return nil }
            let sh = row.sourceHandle ?? "outlet"
            let th = row.targetHandle ?? "inlet"
            let medium = classifyMedium(
                source: src,
                target: dst,
                sourceHandle: sh,
                targetHandle: th
            )
            return BlueprintConnection(
                id: row.id,
                sourceDeviceId: row.sourceDeviceId,
                targetDeviceId: row.targetDeviceId,
                sourceHandle: sh,
                targetHandle: th,
                medium: medium
            )
        }

        return PlantBlueprintGraph(
            plantId: plantId,
            nodes: preliminaryNodes,
            connections: connections
        )
    }

    private static func classifyMedium(
        source: BlueprintNode,
        target: BlueprintNode,
        sourceHandle: String,
        targetHandle: String
    ) -> BlueprintPipeMedium {
        let handles = "\(sourceHandle.lowercased())|\(targetHandle.lowercased())"
        if source.fittingKind == .airCompressor || handles.contains("air") || handles.contains("sparg") {
            return .air
        }
        if source.fittingKind == .jacketUtility
            || target.fittingKind == .jacketUtility
            || handles.contains("jacket")
            || handles.contains("thermal")
            || handles.contains("cool")
            || handles.contains("warm")
        {
            return .thermal
        }
        if source.fittingKind == .doseUtility
            || target.fittingKind == .doseUtility
            || handles.contains("dose")
            || handles.contains("acid")
            || handles.contains("base")
        {
            return .dose
        }
        if handles.contains("permeate") {
            return .permeate
        }
        return .water
    }

    private static func parseFitting(
        from row: DeviceRow
    ) -> (kind: BlueprintFittingKind?, valvePercent: Double?, isOpen: Bool, isRunning: Bool?, specSummary: String?) {
        let root = row.config?.objectValue ?? [:]
        let fittingObj = root["pipe_fitting"]?.objectValue ?? root

        var rawKindStr: String?
        for key in ["kind", "unitKind", "equipmentKind", "unit"] {
            if let s = fittingObj[key]?.stringValue {
                rawKindStr = s
                break
            }
        }

        let normalizedKind = normalizeFittingKind(rawKindStr, deviceType: row.type, name: row.name)
        guard let kind = normalizedKind else {
            return (nil, nil, true, nil, nil)
        }

        var valvePct: Double?
        if kind == .valve {
            if let pos = fittingObj["position"]?.numberValue {
                valvePct = max(0, min(100, pos))
            } else if let openFlag = fittingObj["open"]?.boolValue {
                valvePct = openFlag ? 100 : 0
            } else {
                valvePct = 100
            }
        }

        let isOpen: Bool = {
            if let valvePct { return valvePct > 0.5 }
            if let openFlag = fittingObj["open"]?.boolValue { return openFlag }
            if fittingObj["closed"]?.boolValue == true { return false }
            return true
        }()

        let isRunning: Bool? = {
            guard kind == .pump || kind == .airCompressor else { return nil }
            if let r = fittingObj["running"]?.boolValue { return r }
            if let on = fittingObj["on"]?.boolValue { return on }
            return true
        }()

        let specSummary: String? = {
            if kind == .reducer {
                let lg = fittingObj["largeSize"]?.stringValue ?? "DN50"
                let sm = fittingObj["smallSize"]?.stringValue ?? "DN25"
                return "\(lg)→\(sm)"
            }
            if let bore = fittingObj["bore"]?.stringValue {
                return bore.capitalized
            }
            return nil
        }()

        return (kind, valvePct, isOpen, isRunning, specSummary)
    }

    private static func normalizeFittingKind(
        _ raw: String?,
        deviceType: DeviceType,
        name: String
    ) -> BlueprintFittingKind? {
        if let raw {
            switch raw {
            case "valve", "control_valve": return .valve
            case "pump", "water_pump", "centrifugal_pump": return .pump
            case "water_source", "source": return .waterSource
            case "water_sink", "sink", "drain": return .waterSink
            case "air_compressor": return .airCompressor
            case "jacket_utility", "hot_water_source", "cold_water_source", "thermal_utility", "jacket_hx":
                return .jacketUtility
            case "dose_utility", "acid_source", "base_source", "dosing_skid", "dose_skid":
                return .doseUtility
            case "membrane_cell": return .membraneCell
            case "cross": return .cross
            case "fork2", "wye_split", "wye_merge": return .fork2
            case "fork3": return .fork3
            case "reducer": return .reducer
            default: break
            }
        }
        if deviceType == .pipeFitting {
            return .cross
        }
        return nil
    }

    private static func fallbackShortTag(
        for dev: DeviceRow,
        fittingKind: BlueprintFittingKind?,
        index: Int
    ) -> String {
        if let kind = fittingKind {
            let prefix: String
            switch kind {
            case .valve: prefix = "XV"
            case .pump: prefix = "P"
            case .waterSource: prefix = "WS"
            case .waterSink: prefix = "DRN"
            case .airCompressor: prefix = "CMP"
            case .jacketUtility: prefix = "TCU"
            case .doseUtility: prefix = "DOS"
            case .membraneCell: prefix = "MEM"
            case .cross, .fork2, .fork3: prefix = "MNF"
            case .reducer: prefix = "RED"
            }
            return "\(prefix)-\(101 + index)"
        }
        return dev.name
    }
}
