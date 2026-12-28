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
        case .jacketUtility: return "Heat Exchanger Skid"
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

    /// Tees and crosses that split one pipe into several.
    var isSplitter: Bool {
        self == .cross || self == .fork2 || self == .fork3
    }
}

enum BlueprintPortSide: String, Hashable {
    case left
    case right
    case top
    case bottom

    var unitNormal: CGVector {
        switch self {
        case .left: return CGVector(dx: -1, dy: 0)
        case .right: return CGVector(dx: 1, dy: 0)
        case .top: return CGVector(dx: 0, dy: -1)
        case .bottom: return CGVector(dx: 0, dy: 1)
        }
    }

    func rotated(by degrees: Int) -> BlueprintPortSide {
        let steps = ((degrees / 90) % 4 + 4) % 4
        let order: [BlueprintPortSide] = [.top, .right, .bottom, .left]
        guard let idx = order.firstIndex(of: self) else { return self }
        return order[(idx + steps) % 4]
    }

    var opposite: BlueprintPortSide {
        switch self {
        case .left: return .right
        case .right: return .left
        case .top: return .bottom
        case .bottom: return .top
        }
    }

    var isHorizontal: Bool { self == .left || self == .right }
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

/// The pipe run an inline unit sits on in the phone layout.
enum BlueprintTrainAxis: Hashable {
    case none
    case horizontal
    case vertical
}

/// Where a unit's tag sits next to its symbol.
enum BlueprintLabelSide: Hashable {
    case below
    case above
    case trailing
}

/// Two pipes crossing on the map; `over` is drawn on top with a small gap in `under`.
struct BlueprintPipeCrossing: Equatable {
    let point: CGPoint
    let over: UUID
    let under: UUID
    /// Direction of the `over` pipe at the crossing.
    let overIsHorizontal: Bool
}

struct BlueprintNode: Identifiable, Hashable {
    static let reactorSize = CGSize(width: 146, height: 154)
    /// Reactor nozzles, measured from the tile center.
    static let reactorInletY: CGFloat = -44
    static let reactorPermeateY: CGFloat = -14
    static let reactorAirY: CGFloat = 6
    static let reactorJacketY: CGFloat = 48
    static let reactorDoseX: CGFloat = 26
    static let reactorOutletX: CGFloat = 36

    let id: UUID
    let plantId: UUID
    let type: DeviceType
    let name: String
    let tag: String
    let serviceTitle: String
    /// Center point in the phone schematic.
    var position: CGPoint
    let hasSavedPosition: Bool
    let fittingKind: BlueprintFittingKind?
    /// 0..100 for control valves
    let valvePercent: Double?
    let isOpen: Bool
    let isRunning: Bool?
    let flip: Bool
    let rotation: Int
    let inletSide: BlueprintPortSide
    let outletSide: BlueprintPortSide
    let specSummary: String?

    // Filled in by the layout.
    /// Tag printed on the map: a numeric area prefix that the whole plant shares is left out.
    var mapTag: String = ""
    /// The pipe run the unit sits on.
    var trainAxis: BlueprintTrainAxis = .none
    /// Side facing `innerNeighborId` (toward the reactor, or the header the unit hangs off);
    /// pipes to every other neighbor leave from the opposite side.
    var innerSide: BlueprintPortSide?
    var innerNeighborId: UUID?
    /// Where pipes to the other neighbors leave when the run turns at this unit.
    var outerSide: BlueprintPortSide?
    /// Reactor whose band the unit is drawn in; nil for shared and loose units.
    var ownerReactorId: UUID?
    var labelSide: BlueprintLabelSide = .below
    /// Heat exchanger parked under its reactor: the side its OUT faces, so the jacket loop never crosses.
    var hxOutletSide: BlueprintPortSide?

    var isReactorOrUnit: Bool {
        !type.isInlineFitting && fittingKind == nil
    }

    var displayTag: String { mapTag.isEmpty ? tag : mapTag }

    /// Middle of one side of the symbol.
    func edgePort(_ side: BlueprintPortSide) -> (offset: CGPoint, side: BlueprintPortSide) {
        let s = schematicSize
        switch side {
        case .left: return (CGPoint(x: -s.width / 2, y: 0), .left)
        case .right: return (CGPoint(x: s.width / 2, y: 0), .right)
        case .top: return (CGPoint(x: 0, y: -s.height / 2), .top)
        case .bottom: return (CGPoint(x: 0, y: s.height / 2), .bottom)
        }
    }

    /// State worth flagging next to the symbol on the map; nil when there is nothing to say.
    var mapBadge: String? {
        guard let kind = fittingKind else { return nil }
        switch kind {
        case .valve:
            let pct = Int((valvePercent ?? (isOpen ? 100 : 0)).rounded())
            return pct <= 0 ? "SHUT" : "\(pct)%"
        case .pump, .airCompressor:
            return (isRunning ?? true) ? nil : "STOP"
        case .waterSource, .membraneCell:
            return isOpen ? nil : "SHUT"
        case .jacketUtility, .doseUtility:
            return isOpen ? nil : "OFF"
        case .reducer:
            return specSummary
        case .waterSink, .cross, .fork2, .fork3:
            return nil
        }
    }

    /// Schematic footprint used for port anchors and overlap prevention.
    var schematicSize: CGSize {
        if isReactorOrUnit {
            return Self.reactorSize
        }
        guard let kind = fittingKind else {
            return CGSize(width: 44, height: 40)
        }
        switch kind {
        case .jacketUtility:
            return CGSize(width: 78, height: 42)
        case .doseUtility:
            return CGSize(width: 48, height: 42)
        case .airCompressor:
            return CGSize(width: 44, height: 38)
        case .cross, .fork2, .fork3:
            return CGSize(width: 18, height: 18)
        case .reducer:
            return CGSize(width: 26, height: 18)
        default:
            return CGSize(width: 40, height: 38)
        }
    }

    var alignmentBadgeText: String? {
        guard let kind = fittingKind else { return nil }
        switch kind {
        case .valve:
            let pct = Int((valvePercent ?? (isOpen ? 100 : 0)).rounded())
            return pct <= 0 ? "SHUT" : "\(pct)%"
        case .pump, .airCompressor:
            return (isRunning ?? true) ? "ON" : "STOP"
        case .waterSource:
            return isOpen ? "SUPPLY" : "SHUT"
        case .jacketUtility:
            return isOpen ? "HX" : "OFF"
        case .doseUtility:
            return isOpen ? "DOSE" : "OFF"
        case .membraneCell:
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

    /// Port offset and outward normal relative to `position`, in schematic points.
    /// `neighborId` lets units on a pipe run face their two ends along the run.
    func portAnchor(
        handle: String,
        isSource: Bool,
        toward neighbor: CGPoint? = nil,
        neighborId: UUID? = nil
    ) -> (offset: CGPoint, side: BlueprintPortSide) {
        let h = handle.lowercased()
        let size = schematicSize
        let hw = size.width / 2
        let hh = size.height / 2

        func edge(_ side: BlueprintPortSide) -> (offset: CGPoint, side: BlueprintPortSide) { edgePort(side) }

        if isReactorOrUnit {
            if h == "dose" || h.contains("acid") || h.contains("base") {
                return (CGPoint(x: Self.reactorDoseX, y: -hh), .top)
            }
            if h == "inlet" {
                let side: BlueprintPortSide = inletSide == .right ? .right : .left
                return (CGPoint(x: side == .right ? hw : -hw, y: Self.reactorInletY), side)
            }
            if h == "air" || h.contains("sparg") {
                return (CGPoint(x: -hw, y: Self.reactorAirY), .left)
            }
            if h == "jacket_in" {
                return (CGPoint(x: -hw, y: Self.reactorJacketY), .left)
            }
            if h == "jacket_out" {
                return (CGPoint(x: hw, y: Self.reactorJacketY), .right)
            }
            if h == "permeate" {
                return (CGPoint(x: hw, y: Self.reactorPermeateY), .right)
            }
            if h == "outlet" {
                let x = outletSide == .left ? -Self.reactorOutletX : Self.reactorOutletX
                return (CGPoint(x: x, y: hh), .bottom)
            }
            return isSource
                ? (CGPoint(x: hw, y: 0), .right)
                : (CGPoint(x: -hw, y: 0), .left)
        }

        // Heat exchanger: OUT on the left and IN on the right by default (`flip` swaps
        // them). Under a reactor the layout sets the side so the jacket loop stays open.
        if fittingKind == .jacketUtility {
            let outlet = hxOutletSide ?? (flip ? BlueprintPortSide.right : .left).rotated(by: rotation)
            return edge(h == "outlet" ? outlet : outlet.opposite)
        }

        // Units on a pipe run: one end toward the reactor (or header), the other away from it.
        if let inner = innerSide, let neighborId {
            return edge(neighborId == innerNeighborId ? inner : (outerSide ?? inner.opposite))
        }

        // Junctions, headers and loose units: face the neighbor.
        if let neighbor {
            let dx = neighbor.x - position.x
            let dy = neighbor.y - position.y
            if abs(dy) < 1 { return edge(dx >= 0 ? .right : .left) }
            if abs(dx) < 1 { return edge(dy >= 0 ? .bottom : .top) }
            let vertical: Bool
            switch trainAxis {
            case .vertical: vertical = true
            case .horizontal: vertical = false
            case .none: vertical = abs(dy) > abs(dx)
            }
            if vertical { return edge(dy >= 0 ? .bottom : .top) }
            return edge(dx >= 0 ? .right : .left)
        }

        return edge((isSource ? BlueprintPortSide.right : .left).rotated(by: rotation))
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
    /// Pipe polylines in schematic points, from unit center to unit center.
    var routes: [UUID: [CGPoint]] = [:]
    var crossings: [BlueprintPipeCrossing] = []
    /// Side each inline unit's flow leaves from.
    var outletSides: [UUID: BlueprintPortSide] = [:]

    var reactorNodes: [BlueprintNode] {
        nodes.filter(\.isReactorOrUnit)
    }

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
                    if ov.permeatePumpOn || ov.backwashOn {
                        energizedNodes.insert(node.id)
                    }
                    // Also energize thermal return (`jacket_out`) when jacket circulation is active
                    if ov.jacketOn {
                        energizedNodes.insert(node.id)
                    }
                }
            }
        }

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
                if targetNode.blocksFlow { continue }

                // If leaving a reactor, only energize active utility/discharge handles
                if currentNode.isReactorOrUnit, let ov = overviews[currentNode.id] {
                    let sh = edge.sourceHandle.lowercased()
                    if sh == "jacket_out" && !ov.jacketOn { continue }
                    if sh == "permeate" && !(ov.permeatePumpOn || ov.backwashOn) { continue }
                }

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

// MARK: - Supabase Loader & Reactor-Centric Schematic Layout Engine

enum BlueprintGraphService {
    struct LayoutRow: Decodable {
        let deviceId: UUID
        let x: Double
        let y: Double

        enum CodingKeys: String, CodingKey {
            case deviceId = "device_id"
            case x
            case y
        }
    }

    struct ConnectionRow: Decodable {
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
        #if DEBUG
        if BlueprintDemo.isEnabled { return demoGraph() }
        #endif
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
        return buildGraph(
            plantId: plantId,
            deviceRows: deviceRows,
            layoutRows: layoutRows,
            connRows: connRows
        )
    }

    /// The schematic for a plant's rows (no network): parse units and pipes, then arrange.
    static func buildGraph(
        plantId: UUID,
        deviceRows: [DeviceRow],
        layoutRows: [LayoutRow],
        connRows: [ConnectionRow]
    ) -> PlantBlueprintGraph {
        let topLeftById = Dictionary(
            uniqueKeysWithValues: layoutRows.map { ($0.deviceId, CGPoint(x: $0.x, y: $0.y)) }
        )

        var preliminaryNodes: [BlueprintNode] = []
        for (idx, dev) in deviceRows.enumerated() {
            let parsedTag = DeviceConfigParser.parseTag(from: dev.config)
            let fitting = parseFitting(from: dev)
            let pipingDirs = parseVesselPipingSides(from: dev.config, type: dev.type)
            let savedTopLeft = topLeftById[dev.id]
            let webCenter: CGPoint = {
                if let tl = savedTopLeft {
                    let centerOffset = webNodeCenterOffset(type: dev.type, fittingKind: fitting.kind)
                    return CGPoint(x: tl.x + centerOffset.x, y: tl.y + centerOffset.y)
                }
                return CGPoint(x: Double(idx % 3) * 340.0, y: Double(idx / 3) * 280.0)
            }()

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
                    position: webCenter,
                    hasSavedPosition: savedTopLeft != nil,
                    fittingKind: fitting.kind,
                    valvePercent: fitting.valvePercent,
                    isOpen: fitting.isOpen,
                    isRunning: fitting.isRunning,
                    flip: fitting.flip,
                    rotation: fitting.rotation,
                    inletSide: pipingDirs.inlet,
                    outletSide: pipingDirs.outlet,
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

        // Tags as printed on the map, then one band per reactor with its own units around it.
        let mapTags = mapTags(for: preliminaryNodes)
        let taggedNodes = preliminaryNodes.map { node -> BlueprintNode in
            var copy = node
            copy.mapTag = mapTags[node.id] ?? ""
            return copy
        }
        let arrangedNodes = arrangeReactorBands(nodes: taggedNodes, connections: connections)
        let routing = routeCache.result(nodes: arrangedNodes, connections: connections) {
            routePipes(nodes: arrangedNodes, connections: connections)
        }

        return PlantBlueprintGraph(
            plantId: plantId,
            nodes: arrangedNodes,
            connections: connections,
            routes: routing.routes,
            crossings: pipeCrossings(routes: routing.routes, connections: connections),
            outletSides: outletSides(connections: connections, chosen: routing.sourceSides)
        )
    }

    /// Converts React Flow top-left `(x, y)` to visual node center in web canvas pixels.
    private static func webNodeCenterOffset(
        type: DeviceType,
        fittingKind: BlueprintFittingKind?
    ) -> CGPoint {
        if let kind = fittingKind {
            // Junctions = 160 * 0.6 = 96 (half 48); inline skids = 240 * 0.6 = 144 (half 72).
            return kind.isJunction ? CGPoint(x: 48, y: 48) : CGPoint(x: 72, y: 72)
        }
        switch type {
        case .bioreactor:
            return CGPoint(x: 280, y: 360)
        case .membraneBioreactor:
            return CGPoint(x: 240, y: 230)
        case .pressureVessel, .waterPurifier:
            return CGPoint(x: 150, y: 165)
        case .pipeFitting, .unknown:
            return CGPoint(x: 72, y: 72)
        }
    }

    private static func parseVesselPipingSides(
        from config: JSONValue?,
        type: DeviceType
    ) -> (inlet: BlueprintPortSide, outlet: BlueprintPortSide) {
        guard let root = config?.objectValue else { return (.left, .right) }
        let nested = root["membrane_reactor"]?.objectValue
            ?? root["bioreactor"]?.objectValue
            ?? root
        let piping = nested["piping"]?.objectValue
        let inRaw = piping?["inlet"]?.stringValue?.lowercased()
        let outRaw = piping?["outlet"]?.stringValue?.lowercased()
        let inlet: BlueprintPortSide = (inRaw == "right") ? .right : .left
        let outlet: BlueprintPortSide = (outRaw == "left") ? .left : .right
        return (inlet, outlet)
    }

    // MARK: - Phone layout: one band per reactor

    /// Distances of the phone schematic, in reactor-tile points (tile 146 × 154).
    private enum BandMetrics {
        static let firstHop: CGFloat = 140      // reactor center → first unit of a side train
        static let branchShift: CGFloat = 30    // extra first hop for side trains with several rows
        static let hopStep: CGFloat = 92        // between units along a train
        static let branchStep: CGFloat = 74     // between parallel branches of one train
        static let doseRise: CGFloat = 138      // reactor center → first unit above it
        static let doseStep: CGFloat = 76
        static let hxDrop: CGFloat = 134        // reactor center → heat exchanger under it
        static let hxStep: CGFloat = 66
        static let outletDrop: CGFloat = 98     // reactor center → drain row under the outlet
        static let headerGap: CGFloat = 46      // band edge → first riser column
        static let headerStep: CGFloat = 50     // between riser columns
        static let rowStep: CGFloat = 70        // between rows of shared units
        static let bandGap: CGFloat = 40        // between two bands
        static let looseGap: CGFloat = 96       // last band → units tied to no reactor
    }

    private enum TrainSide: Hashable { case left, right, top, bottom }

    private struct Box {
        var minX: CGFloat
        var minY: CGFloat
        var maxX: CGFloat
        var maxY: CGFloat

        func intersects(_ other: Box, pad: CGFloat = 6) -> Bool {
            minX < other.maxX + pad && other.minX < maxX + pad
                && minY < other.maxY + pad && other.minY < maxY + pad
        }
    }

    /// Room a unit's tag needs on the map, in schematic points (labels are drawn at a
    /// readable fixed size, about this big at the usual phone zoom).
    static func labelWorldSize(_ node: BlueprintNode) -> CGSize {
        if node.isReactorOrUnit || node.fittingKind?.isSplitter == true { return .zero }
        let chars = CGFloat(max(3, node.displayTag.count))
        return CGSize(width: chars * 9 + 17, height: 23)
    }

    /// Tag pill beside the symbol, relative to the node's center; nil when the unit shows none.
    static func labelRect(of node: BlueprintNode) -> CGRect? {
        let l = labelWorldSize(node)
        guard l != .zero else { return nil }
        let s = node.schematicSize
        switch node.labelSide {
        case .below: return CGRect(x: -l.width / 2, y: s.height / 2 + 3, width: l.width, height: l.height)
        case .above: return CGRect(x: -l.width / 2, y: -s.height / 2 - 3 - l.height, width: l.width, height: l.height)
        case .trailing: return CGRect(x: s.width / 2 + 3, y: -l.height / 2, width: l.width, height: l.height)
        }
    }

    /// State pill on the symbol's corner as the map draws it, relative to the node's center.
    static func badgeRect(of node: BlueprintNode) -> CGRect? {
        guard let badge = node.mapBadge else { return nil }
        let half: CGSize
        switch node.fittingKind {
        case .jacketUtility: half = CGSize(width: 35, height: 14)
        case .valve, .pump, .airCompressor: half = CGSize(width: 15, height: 15)
        default: half = CGSize(width: 16, height: 14)
        }
        let size = CGSize(width: CGFloat(badge.count) * 7.3 + 11, height: 16)
        let below = node.labelSide == .above
        let y = below ? half.height * 0.35 : -half.height * 0.35 - size.height - 3
        return CGRect(origin: CGPoint(x: half.width * 0.45, y: y), size: size)
    }

    /// Symbol plus tag label, relative to the node's center.
    static func footprint(of node: BlueprintNode) -> CGRect {
        let s = node.schematicSize
        let symbol = CGRect(x: -s.width / 2, y: -s.height / 2, width: s.width, height: s.height)
        return labelRect(of: node).map { symbol.union($0) } ?? symbol
    }

    /// `101-FCV-101` → `FCV-101` when every tag with a numeric area uses the same one.
    private static func mapTags(for nodes: [BlueprintNode]) -> [UUID: String] {
        func split(_ tag: String) -> (area: String, rest: String)? {
            guard let dash = tag.firstIndex(of: "-") else { return nil }
            let area = tag[..<dash]
            let rest = tag[tag.index(after: dash)...]
            guard !area.isEmpty, area.allSatisfy(\.isNumber), rest.first?.isLetter == true else { return nil }
            return (String(area), String(rest))
        }
        let areas = Set(nodes.compactMap { split($0.tag)?.area })
        guard areas.count == 1 else { return [:] }
        var out: [UUID: String] = [:]
        for node in nodes {
            if let parts = split(node.tag) { out[node.id] = parts.rest }
        }
        return out
    }

    /// Lays the plant out for a portrait screen. Every reactor gets its own band,
    /// stacked top to bottom in website reading order. Units that serve one reactor
    /// sit in fixed places around it: feed on the inlet side, air on the left,
    /// dosing above, the heat exchanger centered below (OUT left → jacket in,
    /// jacket out → IN right), drains under the outlet. Units shared by several
    /// reactors (a feed pump with a split, a compressor with an air header) sit in a
    /// row above or below the bands with their riser in a column beside them.
    /// The same plant always gives the same picture.
    private static func arrangeReactorBands(
        nodes: [BlueprintNode],
        connections: [BlueprintConnection]
    ) -> [BlueprintNode] {
        guard !nodes.isEmpty else { return [] }
        typealias M = BandMetrics

        let reactors = nodes.filter(\.isReactorOrUnit).sorted { a, b in
            let rowA = (a.position.y / 400).rounded()
            let rowB = (b.position.y / 400).rounded()
            if rowA != rowB { return rowA < rowB }
            if a.position.x != b.position.x { return a.position.x < b.position.x }
            return a.id.uuidString < b.id.uuidString
        }
        guard !reactors.isEmpty else { return arrangeLooseUnits(nodes: nodes) }
        let reactorIds = Set(reactors.map(\.id))
        let bandIndex = Dictionary(uniqueKeysWithValues: reactors.enumerated().map { ($0.element.id, $0.offset) })
        let byId = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })

        struct Link {
            let other: UUID
            let ownHandle: String
            let otherHandle: String
        }
        var links: [UUID: [Link]] = [:]
        for c in connections where c.sourceDeviceId != c.targetDeviceId {
            links[c.sourceDeviceId, default: []].append(
                Link(other: c.targetDeviceId, ownHandle: c.sourceHandle, otherHandle: c.targetHandle)
            )
            links[c.targetDeviceId, default: []].append(
                Link(other: c.sourceDeviceId, ownHandle: c.targetHandle, otherHandle: c.sourceHandle)
            )
        }
        // Stable order everywhere: where the user put things on the website.
        func before(_ a: UUID, _ b: UUID) -> Bool {
            let pa = byId[a]?.position ?? .zero
            let pb = byId[b]?.position ?? .zero
            if pa.y != pb.y { return pa.y < pb.y }
            if pa.x != pb.x { return pa.x < pb.x }
            return a.uuidString < b.uuidString
        }
        func neighbors(_ id: UUID) -> [Link] {
            (links[id] ?? []).sorted {
                $0.other == $1.other ? $0.ownHandle < $1.ownHandle : before($0.other, $1.other)
            }
        }

        // 1. Walk outward from every reactor (never through another reactor).
        struct Reach {
            let dist: Int
            let port: String
            let parent: UUID
        }
        var reach: [UUID: [UUID: Reach]] = [:]
        for r in reactors {
            var seen: [UUID: Reach] = [:]
            var queue: [UUID] = []
            for l in neighbors(r.id) where !reactorIds.contains(l.other) && seen[l.other] == nil {
                seen[l.other] = Reach(dist: 1, port: canonicalReactorPort(l.ownHandle), parent: r.id)
                queue.append(l.other)
            }
            var head = 0
            while head < queue.count {
                let cur = queue[head]
                head += 1
                guard let here = seen[cur] else { continue }
                for l in neighbors(cur) where !reactorIds.contains(l.other) && seen[l.other] == nil {
                    seen[l.other] = Reach(dist: here.dist + 1, port: here.port, parent: cur)
                    queue.append(l.other)
                }
            }
            reach[r.id] = seen
        }

        // 2. A unit belongs to its nearest reactor; a tie makes it shared.
        var owner: [UUID: UUID] = [:]
        var shared: Set<UUID> = []
        var loose: [UUID] = []
        for n in nodes where !reactorIds.contains(n.id) {
            let hits = reactors.compactMap { r in reach[r.id]?[n.id].map { (r.id, $0.dist) } }
            guard let best = hits.map(\.1).min() else {
                loose.append(n.id)
                continue
            }
            let winners = hits.filter { $0.1 == best }
            if winners.count == 1 { owner[n.id] = winners[0].0 } else { shared.insert(n.id) }
        }
        // A split whose branches lead to different reactors is a header, shared even
        // when one branch is longer.
        func reactorsBeyond(_ start: UUID, from: UUID) -> Set<UUID> {
            if reactorIds.contains(start) { return [start] }
            var seen: Set<UUID> = [from, start]
            var queue = [start]
            var found: Set<UUID> = []
            var head = 0
            while head < queue.count {
                let cur = queue[head]
                head += 1
                for l in links[cur] ?? [] where !seen.contains(l.other) {
                    seen.insert(l.other)
                    if reactorIds.contains(l.other) { found.insert(l.other) } else { queue.append(l.other) }
                }
            }
            return found
        }
        for n in nodes where owner[n.id] != nil {
            let others = Set((links[n.id] ?? []).map(\.other))
            guard n.fittingKind?.isSplitter == true || others.count >= 3 else { continue }
            let sides = others.map { reactorsBeyond($0, from: n.id) }.filter { !$0.isEmpty }
            if sides.count >= 2, sides.reduce(into: Set<UUID>(), { $0.formUnion($1) }).count >= 2 {
                owner[n.id] = nil
                shared.insert(n.id)
            }
        }
        // Units that reach their reactor only through a header belong to the header.
        var changed = true
        while changed {
            changed = false
            for (id, rid) in owner {
                var cur = reach[rid]?[id]?.parent
                while let c = cur, c != rid {
                    if shared.contains(c) {
                        owner[id] = nil
                        shared.insert(id)
                        changed = true
                        break
                    }
                    cur = reach[rid]?[c]?.parent
                }
            }
        }

        // 3. Each reactor's own units: a small tree per nozzle, main line straight.
        var local: [UUID: CGPoint] = [:]          // relative to the owning reactor's center
        var axis: [UUID: BlueprintTrainAxis] = [:]
        var inner: [UUID: BlueprintPortSide] = [:]
        var outer: [UUID: BlueprintPortSide] = [:]
        var innerNeighbor: [UUID: UUID] = [:]
        var labelSide: [UUID: BlueprintLabelSide] = [:]
        var sideOf: [UUID: TrainSide] = [:]
        var hxSide: [UUID: BlueprintPortSide] = [:]
        var obstacles: [Int: [Box]] = [:]         // pipe areas inside a band (jacket loops)

        func side(forPort port: String, reactor: BlueprintNode) -> TrainSide {
            switch port {
            case "dose": return .top
            case "air", "jacket_in": return .left
            case "jacket_out", "permeate": return .right
            case "outlet": return reactor.outletSide == .left ? .left : .right
            default: return reactor.inletSide == .right ? .right : .left
            }
        }
        func rowY(forPort port: String) -> CGFloat {
            switch port {
            case "air": return BlueprintNode.reactorAirY
            case "permeate": return BlueprintNode.reactorPermeateY
            case "jacket_in", "jacket_out": return BlueprintNode.reactorJacketY
            case "outlet": return M.outletDrop
            default: return BlueprintNode.reactorInletY
            }
        }
        /// Side the heat exchanger's OUT must face to feed the jacket without crossing.
        func hxOutlet(_ hx: UUID, reactor: UUID) -> BlueprintPortSide? {
            for c in connections {
                if c.sourceDeviceId == hx, c.targetDeviceId == reactor, c.sourceHandle.lowercased() == "outlet" {
                    return c.targetHandle.lowercased() == "jacket_out" ? .right : .left
                }
                if c.targetDeviceId == hx, c.sourceDeviceId == reactor, c.targetHandle.lowercased() == "inlet" {
                    return c.sourceHandle.lowercased() == "jacket_in" ? .right : .left
                }
            }
            return nil
        }

        for r in reactors {
            let band = bandIndex[r.id] ?? 0
            let mine = (reach[r.id] ?? [:]).filter { owner[$0.key] == r.id }
            var children: [UUID: [UUID]] = [:]
            for (id, info) in mine { children[info.parent, default: []].append(id) }
            for key in Array(children.keys) { children[key]?.sort(by: before) }
            let rootsByPort = Dictionary(grouping: children[r.id] ?? []) { mine[$0]?.port ?? "inlet" }
            var hxCount = 0
            for port in rootsByPort.keys.sorted() {
                let trainSide = side(forPort: port, reactor: r)
                let rising = port == "inlet" || port == "permeate"
                var nextSlot = 0
                // A plain chain longer than two units turns up (feed) or down (the rest)
                // after the second unit, so long trains don't make the plant wide.
                var chainLength = 0
                var cursorId = (rootsByPort[port] ?? []).count == 1 ? rootsByPort[port]?.first : nil
                while let id = cursorId {
                    chainLength += 1
                    let next = children[id] ?? []
                    if next.count > 1 { chainLength = 0; break }
                    cursorId = next.first
                }
                let turnAfter = chainLength > 2 && trainSide != .top && !port.hasPrefix("jacket") ? 2 : Int.max
                // Trains with several rows sit further out, so the pipe that drops to the
                // lower rows has room between the reactor's pipes and the first tags.
                func branches(_ id: UUID) -> Bool {
                    let next = children[id] ?? []
                    return next.count > 1 || next.contains(where: branches)
                }
                let roots = rootsByPort[port] ?? []
                let hop0 = M.firstHop + (roots.count > 1 || roots.contains(where: branches) ? M.branchShift : 0)
                func place(_ id: UUID, parent: UUID, depth: Int, slot: Int, hx: (at: CGPoint, depth: Int, slot: Int)?) {
                    guard let node = byId[id] else { return }
                    innerNeighbor[id] = parent
                    var hxBelow = hx
                    if hx == nil, depth == 1, node.fittingKind == .jacketUtility, port.hasPrefix("jacket") {
                        let at = CGPoint(x: 0, y: M.hxDrop + CGFloat(hxCount) * M.hxStep)
                        hxCount += 1
                        local[id] = at
                        axis[id] = .horizontal
                        labelSide[id] = .below
                        sideOf[id] = .bottom
                        hxSide[id] = hxOutlet(id, reactor: r.id) ?? .left
                        hxBelow = (at, depth, slot)
                        let loopX = BlueprintNode.reactorSize.width / 2 + 24
                        obstacles[band, default: []].append(
                            Box(minX: -loopX, minY: BlueprintNode.reactorJacketY, maxX: loopX, maxY: at.y + 10)
                        )
                    } else if let hx {
                        // Units hanging off a heat exchanger continue straight down under it.
                        local[id] = CGPoint(
                            x: hx.at.x + CGFloat(slot - hx.slot) * M.branchStep,
                            y: hx.at.y + CGFloat(depth - hx.depth) * M.hxStep
                        )
                        axis[id] = .vertical
                        inner[id] = .top
                        labelSide[id] = .trailing
                        sideOf[id] = .bottom
                    } else if trainSide == .top {
                        local[id] = CGPoint(
                            x: BlueprintNode.reactorDoseX + CGFloat(slot) * M.branchStep,
                            y: -(M.doseRise + CGFloat(depth - 1) * M.doseStep)
                        )
                        axis[id] = .vertical
                        inner[id] = .bottom
                        labelSide[id] = .trailing
                        sideOf[id] = .top
                    } else if depth > turnAfter {
                        let sign: CGFloat = trainSide == .left ? -1 : 1
                        let up: CGFloat = rising ? -1 : 1
                        local[id] = CGPoint(
                            x: sign * (hop0 + CGFloat(turnAfter - 1) * M.hopStep),
                            y: rowY(forPort: port) + up * CGFloat(depth - turnAfter) * M.rowStep
                        )
                        axis[id] = .vertical
                        inner[id] = rising ? .bottom : .top
                        labelSide[id] = .trailing
                        sideOf[id] = trainSide
                    } else {
                        let sign: CGFloat = trainSide == .left ? -1 : 1
                        local[id] = CGPoint(
                            x: sign * (hop0 + CGFloat(depth - 1) * M.hopStep),
                            y: rowY(forPort: port) + (rising ? -1 : 1) * CGFloat(slot) * M.branchStep
                        )
                        axis[id] = .horizontal
                        inner[id] = trainSide == .left ? .right : .left
                        if depth == turnAfter { outer[id] = rising ? .top : .bottom }
                        labelSide[id] = rising ? .above : .below
                        sideOf[id] = trainSide
                    }
                    for (i, child) in (children[id] ?? []).enumerated() {
                        var childSlot = slot
                        if i > 0 {
                            nextSlot += 1
                            childSlot = nextSlot
                        }
                        place(child, parent: id, depth: depth + 1, slot: childSlot, hx: hxBelow)
                    }
                }
                for (i, root) in (rootsByPort[port] ?? []).enumerated() {
                    var slot = 0
                    if i > 0 {
                        nextSlot += 1
                        slot = nextSlot
                    }
                    place(root, parent: r.id, depth: 1, slot: slot, hx: nil)
                }
            }
            // Several dosing lines side by side: tags go on top so they don't run into each other.
            let topUnits = mine.keys.filter { sideOf[$0] == .top }
            if Set(topUnits.compactMap { local[$0]?.x }).count > 1 {
                for id in topUnits { labelSide[id] = .above }
            }
        }

        func box(_ id: UUID, at p: CGPoint) -> Box {
            guard var node = byId[id] else { return Box(minX: p.x, minY: p.y, maxX: p.x, maxY: p.y) }
            node.labelSide = labelSide[id] ?? .below
            let f = footprint(of: node)
            return Box(minX: p.x + f.minX, minY: p.y + f.minY, maxX: p.x + f.maxX, maxY: p.y + f.maxY)
        }
        let half = BlueprintNode.reactorSize
        let reactorBox = Box(minX: -half.width / 2 - 20, minY: -half.height / 2 - 10, maxX: half.width / 2 + 20, maxY: half.height / 2 + 12)
        var bandBoxes: [[Box]] = Array(repeating: [reactorBox], count: reactors.count)
        for (id, rid) in owner {
            if let p = local[id], let k = bandIndex[rid] { bandBoxes[k].append(box(id, at: p)) }
        }
        for (k, extra) in obstacles { bandBoxes[k].append(contentsOf: extra) }

        // 4. Shared units: connected groups, each in a row above or below the bands it
        //    serves, with its header in a riser column beside the bands.
        var groups: [[UUID]] = []
        var grouped: Set<UUID> = []
        for n in nodes where shared.contains(n.id) && !grouped.contains(n.id) {
            var group: [UUID] = []
            var queue = [n.id]
            grouped.insert(n.id)
            var head = 0
            while head < queue.count {
                let cur = queue[head]
                head += 1
                group.append(cur)
                for l in neighbors(cur) where shared.contains(l.other) && !grouped.contains(l.other) {
                    grouped.insert(l.other)
                    queue.append(l.other)
                }
            }
            groups.append(group)
        }

        struct SharedRow {
            let ids: [UUID]
            var side: TrainSide            // .left / .right column, or .bottom = centered
            var band: Int
            var above: Bool
            var depth: [UUID: Int] = [:]
            var slot: [UUID: Int] = [:]
            var parent: [UUID: UUID] = [:]
            var column = 0
            var y: CGFloat = 0             // first row, relative to the band's reactor
            /// Extra tees of a header: drawn on the riser where their first branch leaves.
            var onRiser: [UUID: [(id: UUID, handle: String)]] = [:]
        }
        let upperPorts: Set<String> = ["inlet", "permeate", "dose"]
        var rows: [SharedRow] = []
        for ids in groups {
            let members = Set(ids)
            var attached: [(band: Int, port: String, side: TrainSide, member: UUID)] = []
            for id in ids {
                for l in neighbors(id) where !members.contains(l.other) {
                    if let k = bandIndex[l.other], let r = byId[l.other] {
                        let port = canonicalReactorPort(l.otherHandle)
                        attached.append((k, port, side(forPort: port, reactor: r), id))
                    } else if let rid = owner[l.other], let k = bandIndex[rid], let info = reach[rid]?[l.other] {
                        attached.append((k, info.port, sideOf[l.other] ?? .left, id))
                    }
                }
            }
            let flanks = Set(attached.map(\.side).filter { $0 == .left || $0 == .right })
            let groupSide: TrainSide
            if flanks.count == 1, let only = flanks.first {
                groupSide = only
            } else if flanks.isEmpty {
                groupSide = attached.allSatisfy { $0.side == .top } && !attached.isEmpty ? .right : .left
            } else {
                groupSide = .bottom
            }
            let bands = attached.map(\.band)
            let topBand = bands.min() ?? (reactors.count - 1)
            let bottomBand = bands.max() ?? (reactors.count - 1)
            let allUpper = !attached.isEmpty && attached.allSatisfy { upperPorts.contains($0.port) }
            let allLower = !attached.isEmpty && attached.allSatisfy { !upperPorts.contains($0.port) }
            var row = SharedRow(
                ids: ids,
                side: groupSide,
                band: allLower ? bottomBand : topBand,
                above: allUpper
            )
            // Tree inside the row: headers (members with a pipe to a band) first,
            // the rest of the group running from them toward the middle.
            var headers: [UUID] = []
            for a in attached where !headers.contains(a.member) { headers.append(a.member) }
            if headers.isEmpty { headers = [ids[0]] }
            var queue: [UUID] = []
            var nextSlot = -1
            for h in headers where row.depth[h] == nil {
                nextSlot += 1
                row.depth[h] = 0
                row.slot[h] = nextSlot
                queue.append(h)
            }
            var head = 0
            while head < queue.count {
                let cur = queue[head]
                head += 1
                var first = true
                for l in neighbors(cur) where members.contains(l.other) && row.depth[l.other] == nil {
                    row.depth[l.other] = (row.depth[cur] ?? 0) + 1
                    row.parent[l.other] = cur
                    if first {
                        row.slot[l.other] = row.slot[cur] ?? 0
                        first = false
                    } else {
                        nextSlot += 1
                        row.slot[l.other] = nextSlot
                    }
                    queue.append(l.other)
                }
            }
            if groupSide == .left || groupSide == .right {
                for h in headers.dropFirst() where byId[h]?.fittingKind?.isSplitter == true
                    && !row.parent.values.contains(h) {
                    row.onRiser[h] = neighbors(h).filter { !members.contains($0.other) }.map { ($0.other, $0.otherHandle) }
                }
            }
            rows.append(row)
        }

        // Riser columns, inner first: rows above the bands, then rows below, top to bottom.
        let order = rows.indices.sorted {
            (rows[$0].above ? 0 : 1, rows[$0].band, $0) < (rows[$1].above ? 0 : 1, rows[$1].band, $1)
        }
        var columnsUsed: [TrainSide: Int] = [:]
        for i in order where rows[i].side != .bottom {
            rows[i].column = columnsUsed[rows[i].side, default: 0]
            columnsUsed[rows[i].side, default: 0] += 1
        }
        let allBoxes = bandBoxes.flatMap { $0 }
        let leftEdge = allBoxes.map(\.minX).min() ?? -120
        let rightEdge = allBoxes.map(\.maxX).max() ?? 120
        func rowPoint(_ row: SharedRow, _ id: UUID) -> CGPoint {
            let d = CGFloat(row.depth[id] ?? 0)
            let x: CGFloat
            switch row.side {
            case .left:
                x = leftEdge - M.headerGap - CGFloat(row.column) * M.headerStep + d * M.hopStep
            case .right:
                x = rightEdge + M.headerGap + CGFloat(row.column) * M.headerStep - d * M.hopStep
            default:
                x = (d - CGFloat(row.depth.values.max() ?? 0) / 2) * M.hopStep
            }
            let s = CGFloat(row.slot[id] ?? 0) * M.rowStep
            return CGPoint(x: x, y: row.above ? row.y - s : row.y + s)
        }
        for i in rows.indices {
            for id in rows[i].ids {
                if let p = rows[i].parent[id] {
                    axis[id] = .horizontal
                    inner[id] = rows[i].side == .right ? .right : .left
                    innerNeighbor[id] = p
                } else {
                    // Headers: risers leave up or down, the rest of the row sideways.
                    axis[id] = rows[i].side == .bottom ? .horizontal : .vertical
                }
                labelSide[id] = .below
            }
        }
        var rowBoxes: [[Box]] = Array(repeating: [], count: reactors.count)
        for i in order {
            var row = rows[i]
            for step in 0...8 {
                row.y = row.above
                    ? -(M.doseRise + CGFloat(step) * M.rowStep)
                    : M.hxDrop + CGFloat(step) * M.rowStep
                let boxes = row.ids.filter { row.onRiser[$0] == nil }.map { box($0, at: rowPoint(row, $0)) }
                let taken = bandBoxes[row.band] + rowBoxes[row.band]
                if step == 8 || !boxes.contains(where: { b in taken.contains { $0.intersects(b) } }) {
                    rowBoxes[row.band].append(contentsOf: boxes)
                    break
                }
            }
            rows[i] = row
        }

        // 5. Stack the bands top to bottom.
        var reactorY: [CGFloat] = []
        var cursor: CGFloat = 0
        for k in reactors.indices {
            let all = bandBoxes[k] + rowBoxes[k]
            let top = all.map(\.minY).min() ?? -80
            let bottom = all.map(\.maxY).max() ?? 80
            let y = cursor - top
            reactorY.append(y)
            cursor = y + bottom + M.bandGap
        }

        var placed: [UUID: CGPoint] = [:]
        for (k, r) in reactors.enumerated() {
            placed[r.id] = CGPoint(x: 0, y: reactorY[k])
        }
        for (id, rid) in owner {
            guard let p = local[id], let k = bandIndex[rid] else { continue }
            placed[id] = CGPoint(x: p.x, y: reactorY[k] + p.y)
        }
        for row in rows {
            for id in row.ids where row.onRiser[id] == nil {
                let p = rowPoint(row, id)
                placed[id] = CGPoint(x: p.x, y: reactorY[row.band] + p.y)
            }
        }
        // Extra tees go on the riser at the branch nearest the row, so the header reads
        // as one line with tees instead of a stack of rows.
        for row in rows {
            let rowY = reactorY[row.band] + row.y
            for (id, targets) in row.onRiser {
                let ys: [CGFloat] = targets.compactMap { target in
                    guard let at = placed[target.id], let node = byId[target.id] else { return nil }
                    if node.isReactorOrUnit {
                        var moved = node
                        moved.position = at
                        return at.y + moved.portAnchor(handle: target.handle, isSource: false).offset.y
                    }
                    return at.y
                }
                guard let y = ys.min(by: { abs($0 - rowY) < abs($1 - rowY) }) else { continue }
                placed[id] = CGPoint(x: rowPoint(row, id).x, y: y)
            }
        }

        // 6. Units tied to no reactor: rows of four under everything, chains kept together.
        if !loose.isEmpty {
            var ordered: [UUID] = []
            var seen: Set<UUID> = []
            let looseSet = Set(loose)
            for start in loose where !seen.contains(start) {
                var stack = [start]
                while let cur = stack.popLast() {
                    guard seen.insert(cur).inserted else { continue }
                    ordered.append(cur)
                    for l in neighbors(cur).reversed() where looseSet.contains(l.other) && !seen.contains(l.other) {
                        stack.append(l.other)
                    }
                }
            }
            let top = cursor - M.bandGap + M.looseGap
            for (i, id) in ordered.enumerated() {
                let rowIndex = i / 4
                let inRow = min(4, ordered.count - rowIndex * 4)
                placed[id] = CGPoint(
                    x: (CGFloat(i % 4) - CGFloat(inRow - 1) / 2) * M.hopStep,
                    y: top + CGFloat(rowIndex) * M.rowStep
                )
                axis[id] = .horizontal
                labelSide[id] = .below
            }
        }

        return nodes.map { node in
            var copy = node
            if let p = placed[node.id] { copy.position = p }
            copy.trainAxis = axis[node.id] ?? .none
            copy.innerSide = inner[node.id]
            copy.outerSide = outer[node.id]
            copy.innerNeighborId = innerNeighbor[node.id]
            copy.ownerReactorId = reactorIds.contains(node.id) ? node.id : owner[node.id]
            copy.labelSide = labelSide[node.id] ?? .below
            copy.hxOutletSide = hxSide[node.id]
            return copy
        }
    }

    /// Plants without a reactor keep the website's arrangement, drawn at phone size.
    private static func arrangeLooseUnits(nodes: [BlueprintNode]) -> [BlueprintNode] {
        let scaled = nodes.map { node -> BlueprintNode in
            var copy = node
            copy.position = CGPoint(x: node.position.x * 0.5, y: node.position.y * 0.5)
            return copy
        }
        return relaxCollisions(nodes: scaled, pinnedIds: [])
    }

    private static func canonicalReactorPort(_ raw: String) -> String {
        let h = raw.lowercased()
        if h.contains("dose") || h.contains("acid") || h.contains("base") { return "dose" }
        if h == "jacket_in" { return "jacket_in" }
        if h == "jacket_out" { return "jacket_out" }
        if h.contains("air") || h.contains("sparg") { return "air" }
        if h.contains("permeate") { return "permeate" }
        if h.contains("out") || h.contains("drain") { return "outlet" }
        return "inlet"
    }

    // MARK: - Pipe routes

    /// One way a pipe may attach at one end.
    private struct RouteEnd {
        let port: CGPoint
        let side: BlueprintPortSide
        let cost: CGFloat
    }

    struct RouteResult: Equatable {
        var routes: [UUID: [CGPoint]] = [:]
        var sourceSides: [UUID: BlueprintPortSide] = [:]
    }

    /// Order pipes are painted in; later ones pass over earlier ones where they cross.
    static func drawOrder(_ connections: [BlueprintConnection]) -> [BlueprintConnection] {
        let rank: [BlueprintPipeMedium: Int] = [.thermal: 0, .air: 1, .permeate: 2, .water: 3, .dose: 4]
        return connections.enumerated().sorted {
            let a = rank[$0.element.medium] ?? 0
            let b = rank[$1.element.medium] ?? 0
            return a != b ? a < b : $0.offset < $1.offset
        }.map(\.element)
    }

    /// Where a neighbor's pipe end is when it doesn't depend on the other end: a reactor's
    /// nozzle; otherwise the unit's center.
    private static func aimPoint(_ node: BlueprintNode, _ handle: String, isSource: Bool) -> CGPoint {
        guard node.isReactorOrUnit else { return node.position }
        let a = node.portAnchor(handle: handle, isSource: isSource)
        return CGPoint(x: node.position.x + a.offset.x, y: node.position.y + a.offset.y)
    }

    /// Sides a pipe may use at one end, cheapest first. Nozzles, heat exchangers, valves and
    /// the pipe toward the reactor keep their side; pumps, tees and skids may turn the other
    /// pipes to another side when that saves a detour.
    private static func routeEnds(
        _ node: BlueprintNode, handle: String, isSource: Bool,
        other: BlueprintNode, otherHandle: String
    ) -> [RouteEnd] {
        let aim = aimPoint(other, otherHandle, isSource: !isSource)
        let preferred = node.portAnchor(handle: handle, isSource: isSource, toward: aim, neighborId: other.id)
        func end(_ a: (offset: CGPoint, side: BlueprintPortSide), _ cost: CGFloat) -> RouteEnd {
            RouteEnd(port: CGPoint(x: node.position.x + a.offset.x, y: node.position.y + a.offset.y), side: a.side, cost: cost)
        }
        var out = [end(preferred, 0)]
        guard !node.isReactorOrUnit, node.fittingKind != .jacketUtility, node.fittingKind != .valve else { return out }
        if node.innerSide != nil, other.id == node.innerNeighborId { return out }
        for side in [BlueprintPortSide.top, .right, .bottom, .left] where side != preferred.side && side != node.innerSide {
            out.append(end(node.edgePort(side), 30))
        }
        return out
    }

    /// The map reloads the same plant every few seconds; routing only reruns when units or pipes change.
    private final class RouteCache: @unchecked Sendable {
        private let lock = NSLock()
        private var entries: [(nodes: [BlueprintNode], connections: [BlueprintConnection], result: RouteResult)] = []

        func result(nodes: [BlueprintNode], connections: [BlueprintConnection], make: () -> RouteResult) -> RouteResult {
            lock.lock()
            if let hit = entries.first(where: { $0.nodes == nodes && $0.connections == connections }) {
                lock.unlock()
                return hit.result
            }
            lock.unlock()
            let made = make()
            lock.lock()
            entries.append((nodes, connections, made))
            if entries.count > 4 { entries.removeFirst() }
            lock.unlock()
            return made
        }
    }

    private static let routeCache = RouteCache()

    private struct Seg {
        let a: CGPoint
        let b: CGPoint
        var horizontal: Bool { abs(a.y - b.y) < 0.5 }
        var length: CGFloat { abs(a.x - b.x) + abs(a.y - b.y) }
        var bounds: CGRect { CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y)) }
    }

    /// What a new pipe has to stay clear of.
    private struct RouteWorld {
        var symbols: [CGRect] = []
        var tags: [CGRect] = []
        /// Pipes routed so far that don't share a unit with the new one.
        var others: [Seg] = []
        /// Pipes routed so far that share a tee, valve or skid with it: running on top of
        /// them is fine (a trunk), running just beside them is not.
        var shared: [Seg] = []
    }

    private static func segments(_ pts: [CGPoint]) -> [Seg] {
        var out: [Seg] = []
        for i in pts.indices.dropFirst() {
            let a = pts[i - 1], b = pts[i]
            if abs(a.x - b.x) >= 0.5 || abs(a.y - b.y) >= 0.5 { out.append(Seg(a: a, b: b)) }
        }
        return out
    }

    private static func hits(_ s: Seg, _ r: CGRect) -> Bool {
        if s.horizontal {
            return s.a.y > r.minY && s.a.y < r.maxY && max(s.a.x, s.b.x) > r.minX && min(s.a.x, s.b.x) < r.maxX
        }
        return s.a.x > r.minX && s.a.x < r.maxX && max(s.a.y, s.b.y) > r.minY && min(s.a.y, s.b.y) < r.maxY
    }

    /// Whether a horizontal and a vertical run cross. A positive `pad` also counts runs
    /// that pass within `pad` of the other's end.
    private static func crosses(_ s: Seg, _ o: Seg, pad: CGFloat = -1) -> Bool {
        guard s.horizontal != o.horizontal else { return false }
        let (h, v) = s.horizontal ? (s, o) : (o, s)
        let x = v.a.x, y = h.a.y
        return x > min(h.a.x, h.b.x) - pad && x < max(h.a.x, h.b.x) + pad
            && y > min(v.a.y, v.b.y) - pad && y < max(v.a.y, v.b.y) + pad
    }

    /// Offset between two parallel runs and how long they run side by side, when that is
    /// more than a few points; nil otherwise.
    private static func parallelRun(_ s: Seg, _ o: Seg) -> (gap: CGFloat, length: CGFloat)? {
        guard s.horizontal == o.horizontal else { return nil }
        let a0 = s.horizontal ? min(s.a.x, s.b.x) : min(s.a.y, s.b.y)
        let a1 = s.horizontal ? max(s.a.x, s.b.x) : max(s.a.y, s.b.y)
        let b0 = s.horizontal ? min(o.a.x, o.b.x) : min(o.a.y, o.b.y)
        let b1 = s.horizontal ? max(o.a.x, o.b.x) : max(o.a.y, o.b.y)
        let length = min(a1, b1) - max(a0, b0)
        guard length > 3 else { return nil }
        let gap = s.horizontal ? abs(s.a.y - o.a.y) : abs(s.a.x - o.a.x)
        return (gap, length)
    }

    /// Length plus 24 per bend, and penalties for running through a symbol or a tag,
    /// crossing another pipe, or running right beside one. Running on top of a pipe it
    /// may share (a trunk) costs half, so branches leave one common line instead of
    /// running beside it. Stops early above `limit`.
    private static func routeCost(_ pts: [CGPoint], world: RouteWorld, limit: CGFloat) -> (cost: CGFloat, penalty: CGFloat) {
        let segs = segments(pts)
        var length: CGFloat = 0
        var penalty: CGFloat = 0
        var bonus: CGFloat = 0
        for (i, s) in segs.enumerated() {
            length += s.length
            if i > 0 {
                let p = segs[i - 1]
                if p.horizontal != s.horizontal {
                    length += 24
                } else if (p.b.x - p.a.x) * (s.b.x - s.a.x) + (p.b.y - p.a.y) * (s.b.y - s.a.y) < 0 {
                    penalty += 4000
                }
            }
            // Through a symbol is out; brushing past one (not at the pipe's own ends) is ugly.
            let atEnd = i == 0 || i == segs.count - 1
            for r in world.symbols {
                if hits(s, r) {
                    penalty += 5000
                    continue
                }
                let halo = r.insetBy(dx: -6, dy: -6)
                if !atEnd && hits(s, halo) {
                    penalty += 60
                }
            }
            for r in world.tags where hits(s, r) { penalty += 500 }
            for o in world.others {
                if crosses(s, o, pad: 6) {
                    penalty += 140
                } else if let run = parallelRun(s, o), run.gap < 10 {
                    penalty += 900
                }
            }
            var trunk: CGFloat = 0
            for o in world.shared {
                guard let run = parallelRun(s, o) else { continue }
                if run.gap < 0.5 {
                    trunk = max(trunk, run.length)
                } else if run.gap < 10 {
                    penalty += 900
                }
            }
            bonus += min(s.length, trunk) / 2
            if length + penalty - bonus > limit { return (.infinity, .infinity) }
        }
        return (length + penalty - bonus, penalty)
    }

    /// Right-angle shapes from `e0` to `e1`: straight, one bend, two bends with the middle
    /// run on a few tracks, and three bends around obstacles.
    private static func candidateRoutes(from e0: RouteEnd, to e1: RouteEnd, tracksX: [CGFloat], tracksY: [CGFloat], threeBends: Bool) -> [[CGPoint]] {
        let stub: CGFloat = 16
        let n0 = e0.side.unitNormal, n1 = e1.side.unitNormal
        let s0 = CGPoint(x: e0.port.x + n0.dx * stub, y: e0.port.y + n0.dy * stub)
        let s1 = CGPoint(x: e1.port.x + n1.dx * stub, y: e1.port.y + n1.dy * stub)
        var out: [[CGPoint]] = [orthogonalRoute(from: e0.port, e0.side, to: e1.port, e1.side, stub: stub)]
        func add(_ mid: [CGPoint]) { out.append([e0.port, s0] + mid + [s1, e1.port]) }
        add([CGPoint(x: s1.x, y: s0.y)])
        add([CGPoint(x: s0.x, y: s1.y)])
        var xs = tracksX + [(s0.x + s1.x) / 2, s0.x, s1.x]
        var ys = tracksY + [(s0.y + s1.y) / 2, s0.y, s1.y]
        xs = Array(Set(xs.map { ($0 * 2).rounded() / 2 }))
        ys = Array(Set(ys.map { ($0 * 2).rounded() / 2 }))
        for x in xs { add([CGPoint(x: x, y: s0.y), CGPoint(x: x, y: s1.y)]) }
        for y in ys { add([CGPoint(x: s0.x, y: y), CGPoint(x: s1.x, y: y)]) }
        guard threeBends else { return out }
        for x in xs {
            for y in ys {
                add([CGPoint(x: x, y: s0.y), CGPoint(x: x, y: y), CGPoint(x: s1.x, y: y)])
                add([CGPoint(x: s0.x, y: y), CGPoint(x: x, y: y), CGPoint(x: x, y: s1.y)])
            }
        }
        return out
    }

    /// Lanes beside the symbols and tags near the pipe, so detours hug the obstacles, and
    /// the runs of pipes it may share. At most `limit` per axis, nearest to `center` first.
    private static func tracks(world: RouteWorld, center: CGPoint, limit: Int = 18) -> (x: [CGFloat], y: [CGFloat]) {
        var xs: [CGFloat] = []
        var ys: [CGFloat] = []
        let gap: CGFloat = 13
        for r in world.symbols + world.tags {
            xs += [r.minX - gap, r.maxX + gap]
            ys += [r.minY - gap, r.maxY + gap]
        }
        for s in world.shared {
            if s.horizontal { ys.append(s.a.y) } else { xs.append(s.a.x) }
        }
        func pick(_ v: [CGFloat], _ c: CGFloat) -> [CGFloat] {
            Array(Set(v.map { ($0 * 2).rounded() / 2 })).sorted { abs($0 - c) < abs($1 - c) }.prefix(limit).map { $0 }
        }
        return (pick(xs, center.x), pick(ys, center.y))
    }

    /// Routes every pipe with right angles. Each pipe tries a set of shapes and keeps the
    /// cheapest by `routeCost`, so it stays clear of symbols and tags and crosses or hugs
    /// as few other pipes as it can.
    private static func routePipes(
        nodes: [BlueprintNode],
        connections: [BlueprintConnection]
    ) -> RouteResult {
        let byId = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        var symbols: [CGRect] = []
        var tags: [CGRect] = []
        for n in nodes {
            let s = n.schematicSize
            symbols.append(CGRect(x: n.position.x - s.width / 2, y: n.position.y - s.height / 2, width: s.width, height: s.height)
                .insetBy(dx: 1.5, dy: 1.5))
            if let l = labelRect(of: n) { tags.append(l.offsetBy(dx: n.position.x, dy: n.position.y)) }
            if let b = badgeRect(of: n) { tags.append(b.offsetBy(dx: n.position.x, dy: n.position.y)) }
        }
        // Jacket loops first, then short pipes before long ones, so long pipes route
        // around what is already there.
        func reach(_ c: BlueprintConnection) -> CGFloat {
            guard let a = byId[c.sourceDeviceId], let b = byId[c.targetDeviceId] else { return 0 }
            return abs(a.position.x - b.position.x) + abs(a.position.y - b.position.y)
        }
        let ordered = connections.enumerated().sorted { lhs, rhs in
            let ta = lhs.element.medium == .thermal ? 0 : 1
            let tb = rhs.element.medium == .thermal ? 0 : 1
            if ta != tb { return ta < tb }
            let ra = reach(lhs.element)
            let rb = reach(rhs.element)
            if abs(ra - rb) > 0.5 { return ra < rb }
            return lhs.offset < rhs.offset
        }.map(\.element)

        var result = RouteResult()
        var routed: [(segs: [Seg], a: UUID, b: UUID, ends: [CGPoint])] = []
        for c in ordered {
            guard let a = byId[c.sourceDeviceId], let b = byId[c.targetDeviceId], a.id != b.id else { continue }
            let ends0 = routeEnds(a, handle: c.sourceHandle, isSource: true, other: b, otherHandle: c.targetHandle)
            let ends1 = routeEnds(b, handle: c.targetHandle, isSource: false, other: a, otherHandle: c.sourceHandle)
            let p = ends0[0].port, q = ends1[0].port
            let area = CGRect(x: min(p.x, q.x), y: min(p.y, q.y), width: abs(p.x - q.x), height: abs(p.y - q.y))
                .insetBy(dx: -200, dy: -200)
            var world = RouteWorld()
            world.symbols = symbols.filter { $0.intersects(area) }
            world.tags = tags.filter { $0.intersects(area) }
            // Pipes at the same tee, valve or skid, or the same reactor nozzle, may share a trunk.
            let trunkUnits = Set([a, b].filter { !$0.isReactorOrUnit }.map(\.id))
            func sameNozzle(_ e: CGPoint) -> Bool {
                (a.isReactorOrUnit && abs(e.x - p.x) < 1 && abs(e.y - p.y) < 1)
                    || (b.isReactorOrUnit && abs(e.x - q.x) < 1 && abs(e.y - q.y) < 1)
            }
            for r in routed {
                let near = r.segs.filter { $0.bounds.insetBy(dx: -10, dy: -10).intersects(area) }
                if trunkUnits.contains(r.a) || trunkUnits.contains(r.b) || r.ends.contains(where: sameNozzle) {
                    world.shared += near
                } else {
                    world.others += near
                }
            }
            var best: (cost: CGFloat, penalty: CGFloat, pts: [CGPoint], side0: BlueprintPortSide)?
            func search(threeBends: Bool) {
                for e0 in ends0 {
                    for e1 in ends1 {
                        let mid = CGPoint(x: (e0.port.x + e1.port.x) / 2, y: (e0.port.y + e1.port.y) / 2)
                        let t = tracks(world: world, center: mid, limit: threeBends ? 12 : 18)
                        for pts in candidateRoutes(from: e0, to: e1, tracksX: t.x, tracksY: t.y, threeBends: threeBends) {
                            let limit = (best?.cost ?? .infinity) - e0.cost - e1.cost
                            guard limit > 0 else { continue }
                            let r = routeCost(pts, world: world, limit: limit)
                            let total = r.cost + e0.cost + e1.cost
                            if total < (best?.cost ?? .infinity) { best = (total, r.penalty, pts, e0.side) }
                        }
                    }
                }
            }
            search(threeBends: false)
            if (best?.penalty ?? 1) > 0 { search(threeBends: true) }
            guard let chosen = best else { continue }
            routed.append((segments(chosen.pts), a.id, b.id, [chosen.pts.first ?? .zero, chosen.pts.last ?? .zero]))
            var pts = chosen.pts
            // Inline symbols sit on their pipe: run it on to the unit's center, under the symbol.
            if !a.isReactorOrUnit { pts.insert(a.position, at: 0) }
            if !b.isReactorOrUnit { pts.append(b.position) }
            result.routes[c.id] = simplified(pts)
            result.sourceSides[c.id] = chosen.side0
        }
        return result
    }

    /// Right-angle route that leaves `p0` along `side0`'s normal and enters `p1` along `side1`'s.
    static func orthogonalRoute(
        from p0: CGPoint,
        _ side0: BlueprintPortSide,
        to p1: CGPoint,
        _ side1: BlueprintPortSide,
        stub: CGFloat
    ) -> [CGPoint] {
        let n0 = side0.unitNormal
        let n1 = side1.unitNormal
        if side0.isHorizontal, side1.isHorizontal, abs(p0.y - p1.y) < 0.5,
           (p1.x - p0.x) * n0.dx > 0, (p0.x - p1.x) * n1.dx > 0 {
            return [p0, p1]
        }
        if !side0.isHorizontal, !side1.isHorizontal, abs(p0.x - p1.x) < 0.5,
           (p1.y - p0.y) * n0.dy > 0, (p0.y - p1.y) * n1.dy > 0 {
            return [p0, p1]
        }
        let s0 = CGPoint(x: p0.x + n0.dx * stub, y: p0.y + n0.dy * stub)
        let s1 = CGPoint(x: p1.x + n1.dx * stub, y: p1.y + n1.dy * stub)
        var pts = [p0, s0]
        switch (side0.isHorizontal, side1.isHorizontal) {
        case (true, true):
            if side0 == side1 {
                let x = side0 == .left ? min(s0.x, s1.x) : max(s0.x, s1.x)
                pts += [CGPoint(x: x, y: s0.y), CGPoint(x: x, y: s1.y)]
            } else if (s1.x - s0.x) * n0.dx >= 0 {
                let x = (s0.x + s1.x) / 2
                pts += [CGPoint(x: x, y: s0.y), CGPoint(x: x, y: s1.y)]
            } else {
                let y = (s0.y + s1.y) / 2
                pts += [CGPoint(x: s0.x, y: y), CGPoint(x: s1.x, y: y)]
            }
        case (false, false):
            if side0 == side1 {
                let y = side0 == .top ? min(s0.y, s1.y) : max(s0.y, s1.y)
                pts += [CGPoint(x: s0.x, y: y), CGPoint(x: s1.x, y: y)]
            } else if (s1.y - s0.y) * n0.dy >= 0 {
                // Run along the source's column and turn just before the target.
                pts.append(CGPoint(x: s0.x, y: s1.y))
            } else {
                let x = (s0.x + s1.x) / 2
                pts += [CGPoint(x: x, y: s0.y), CGPoint(x: x, y: s1.y)]
            }
        case (true, false):
            pts.append((s1.x - s0.x) * n0.dx >= 0 ? CGPoint(x: s1.x, y: s0.y) : CGPoint(x: s0.x, y: s1.y))
        case (false, true):
            pts.append((s1.y - s0.y) * n0.dy >= 0 ? CGPoint(x: s0.x, y: s1.y) : CGPoint(x: s1.x, y: s0.y))
        }
        pts += [s1, p1]
        return pts
    }

    /// Drops repeated points and points in the middle of a straight run.
    private static func simplified(_ raw: [CGPoint]) -> [CGPoint] {
        var pts: [CGPoint] = []
        for p in raw {
            if let last = pts.last, abs(last.x - p.x) < 0.5, abs(last.y - p.y) < 0.5 { continue }
            pts.append(p)
        }
        var i = 1
        while i < pts.count - 1 {
            let a = pts[i - 1], b = pts[i], c = pts[i + 1]
            let straight = (abs(a.x - b.x) < 0.5 && abs(b.x - c.x) < 0.5)
                || (abs(a.y - b.y) < 0.5 && abs(b.y - c.y) < 0.5)
            let sameWay = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) > 0
            if straight && sameWay { pts.remove(at: i) } else { i += 1 }
        }
        return pts
    }

    /// Points where a horizontal run of one pipe crosses a vertical run of another
    /// (tees and corners don't count).
    private static func pipeCrossings(
        routes: [UUID: [CGPoint]],
        connections: [BlueprintConnection]
    ) -> [BlueprintPipeCrossing] {
        let ordered = drawOrder(connections)
        func segments(_ pts: [CGPoint]) -> [(CGPoint, CGPoint)] {
            pts.count < 2 ? [] : (1..<pts.count).map { (pts[$0 - 1], pts[$0]) }
        }
        let margin: CGFloat = 14
        var out: [BlueprintPipeCrossing] = []
        for (i, under) in ordered.enumerated() {
            guard let a = routes[under.id] else { continue }
            for over in ordered[(i + 1)...] {
                guard let b = routes[over.id] else { continue }
                for (a0, a1) in segments(a) {
                    for (b0, b1) in segments(b) {
                        let aFlat = abs(a0.y - a1.y) < 0.5
                        let bFlat = abs(b0.y - b1.y) < 0.5
                        guard aFlat != bFlat else { continue }
                        let (h0, h1, v0, v1) = aFlat ? (a0, a1, b0, b1) : (b0, b1, a0, a1)
                        let x = v0.x
                        let y = h0.y
                        guard x > min(h0.x, h1.x) + margin, x < max(h0.x, h1.x) - margin,
                              y > min(v0.y, v1.y) + margin, y < max(v0.y, v1.y) - margin
                        else { continue }
                        out.append(BlueprintPipeCrossing(
                            point: CGPoint(x: x, y: y),
                            over: over.id,
                            under: under.id,
                            overIsHorizontal: bFlat
                        ))
                    }
                }
            }
        }
        return out
    }

    /// Side each unit's first outgoing pipe leaves from.
    private static func outletSides(
        connections: [BlueprintConnection],
        chosen: [UUID: BlueprintPortSide]
    ) -> [UUID: BlueprintPortSide] {
        var out: [UUID: BlueprintPortSide] = [:]
        for c in connections where out[c.sourceDeviceId] == nil {
            if let side = chosen[c.id] { out[c.sourceDeviceId] = side }
        }
        return out
    }

    private static func relaxCollisions(
        nodes: [BlueprintNode],
        pinnedIds: Set<UUID>
    ) -> [BlueprintNode] {
        var result = nodes
        guard result.count > 1 else { return result }

        for _ in 0..<16 {
            var moved = false

            // A) Keep every satellite strictly outside every reactor's padded halo
            for i in result.indices where !pinnedIds.contains(result[i].id) {
                for j in result.indices where pinnedIds.contains(result[j].id) {
                    let sat = result[i]
                    let rea = result[j]
                    let minDX = (rea.schematicSize.width + sat.schematicSize.width) / 2 + 34
                    let minDY = (rea.schematicSize.height + sat.schematicSize.height) / 2 + 28
                    let dx = sat.position.x - rea.position.x
                    let dy = sat.position.y - rea.position.y
                    if abs(dx) < minDX && abs(dy) < minDY {
                        let pushX = minDX - abs(dx)
                        let pushY = minDY - abs(dy)
                        if pushX < pushY {
                            result[i].position.x += (dx >= 0 ? pushX : -pushX)
                        } else {
                            result[i].position.y += (dy >= 0 ? pushY : -pushY)
                        }
                        moved = true
                    }
                }
            }

            // B) Keep satellites cleanly separated from one another
            for i in 0..<result.count where !pinnedIds.contains(result[i].id) {
                for j in (i + 1)..<result.count where !pinnedIds.contains(result[j].id) {
                    let a = result[i]
                    let b = result[j]
                    let minDX = (a.schematicSize.width + b.schematicSize.width) / 2 + 28
                    let minDY = (a.schematicSize.height + b.schematicSize.height) / 2 + 24
                    let dx = b.position.x - a.position.x
                    let dy = b.position.y - a.position.y
                    if abs(dx) < minDX && abs(dy) < minDY {
                        let overlapX = (minDX - abs(dx)) * 0.52
                        let overlapY = (minDY - abs(dy)) * 0.52
                        if overlapX < overlapY {
                            let sign: CGFloat = dx >= 0 ? 1 : -1
                            result[i].position.x -= sign * overlapX
                            result[j].position.x += sign * overlapX
                        } else {
                            let sign: CGFloat = dy >= 0 ? 1 : -1
                            result[i].position.y -= sign * overlapY
                            result[j].position.y += sign * overlapY
                        }
                        moved = true
                    }
                }
            }

            if !moved { break }
        }

        return result
    }

    // MARK: - Media & Fitting Config Parsers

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
    ) -> (
        kind: BlueprintFittingKind?,
        valvePercent: Double?,
        isOpen: Bool,
        isRunning: Bool?,
        flip: Bool,
        rotation: Int,
        specSummary: String?
    ) {
        let root = row.config?.objectValue ?? [:]
        let fittingObj = root["pipe_fitting"]?.objectValue ?? root

        var rawKindStr: String?
        for key in ["kind", "unitKind", "equipmentKind", "unit"] {
            if let s = fittingObj[key]?.stringValue {
                rawKindStr = s
                break
            }
        }

        let normalizedKind = normalizeFittingKind(rawKindStr, deviceType: row.type)
        guard let kind = normalizedKind else {
            return (nil, nil, true, nil, false, 0, nil)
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

        let flip = (rawKindStr == "wye_merge") || (fittingObj["flip"]?.boolValue == true)
        let rawRot = Int(fittingObj["rotation"]?.numberValue ?? 0)
        let rotation = (rawRot == 90 || rawRot == 180 || rawRot == 270) ? rawRot : 0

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

        return (kind, valvePct, isOpen, isRunning, flip, rotation, specSummary)
    }

    private static func normalizeFittingKind(
        _ raw: String?,
        deviceType: DeviceType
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
            case .jacketUtility: prefix = "HX"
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

#if DEBUG
// MARK: - Demo plant (simulator checks without a login)

/// Launch with `-BVBlueprintDemo` to open a sample two-reactor plant in the
/// Devices tab's Blueprint mode without Supabase; add `-BVBlueprintDemoFull`
/// to start in the full-screen map, and `-BVBlueprintDemoVariant one|three`
/// for a one- or three-reactor plant. `-BVBlueprintDemoVariant test` is
/// TEST PLANT 1, the plant the web landing page builds and shows on its phone;
/// `-BVBlueprintDemoTab inbox|account` and `-BVBlueprintDemoSurface units`
/// pick the first screen. Debug builds only.
enum BlueprintDemo {
    static var isEnabled: Bool { ProcessInfo.processInfo.arguments.contains("-BVBlueprintDemo") }
    static var opensFullScreen: Bool { ProcessInfo.processInfo.arguments.contains("-BVBlueprintDemoFull") }
    static var variant: String { UserDefaults.standard.string(forKey: "BVBlueprintDemoVariant") ?? "two" }
    static var initialTab: String? { UserDefaults.standard.string(forKey: "BVBlueprintDemoTab") }
    static var opensUnits: Bool { UserDefaults.standard.string(forKey: "BVBlueprintDemoSurface") == "units" }

    static let plantId = UUID(uuidString: "00000000-0000-4000-8000-0000000000a1")!
    static var plantName: String { variant == "test" ? "TEST PLANT 1" : "Pilot plant" }
    private static let ownerId = "00000000-0000-4000-8000-0000000000f1"

    static func id(_ n: Int) -> UUID {
        UUID(uuidString: String(format: "00000000-0000-4000-8000-%012d", n))!
    }

    private static var units: [(Int, String, String, String, Double, Double)] {
        switch variant {
        case "one": return twoReactorUnits.filter { [1, 3, 4, 15, 5, 6, 7, 8, 9, 10, 12].contains($0.0) }
        case "three": return twoReactorUnits + thirdReactorUnits
        case "transfer": return twoReactorUnits + transferUnits
        case "test": return testPlantUnits
        default: return twoReactorUnits
        }
    }

    private static var pipes: [(Int, String, Int, String)] {
        let ids = Set(units.map(\.0))
        let base: [(Int, String, Int, String)]
        switch variant {
        case "three":
            base = twoReactorPipes.filter { !($0.0 == 15 && $0.1 == "b2") && !($0.0 == 9 && $0.1 == "b2") } + thirdReactorPipes
        case "transfer":
            base = twoReactorPipes + transferPipes
        case "test":
            base = testPlantPipes
        default:
            base = twoReactorPipes
        }
        return base.filter { ids.contains($0.0) && ids.contains($0.2) }
    }

    /// TEST PLANT 1 as the web landing page has it (`ProductTour/testPlant.ts`):
    /// one reactor with dosing, air and a jacket loop, a sensor-lined process
    /// line from the water source through a membrane cell to two drains.
    private static let testPlantUnits: [(Int, String, String, String, Double, Double)] = [
        (1, "bioreactor", "101-BR-101A", #"{"tag":{"area":"101","full":"101-BR-101A","type":"BR","number":"101","suffix":"A"},"bioreactor":{"fluid":{"preset":"water","viscosity_cP":1,"density_kg_m3":998,"surface_tension_mN_m":72},"ports":{"count":6,"slots":["pressure","turbidity","temperature","ph","temperature","dose"]},"piping":{"inlet":"straight","outlet":"right","standard":"DIN","inletSize":"DN50","outletSize":"DN50"},"equipment":{"dosing":true,"aerator":true,"outflow":true,"stirrer":true,"sensor_ph":true,"thermal_jacket":true,"sensor_pressure":true,"sensor_temperature":true},"volume_m3":1.5,"volume_unit":"L","vessel_shape":"capsule"}}"#, 647, 117),
        (2, "pipe_fitting", "Nitrate NO₃-N", #"{"tag":{"area":"101","full":"101-AT-103","type":"AT","number":"103"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":0,"lineMedia":"water","sensorKind":"nitrate"}"#, 738, -216),
        (3, "pipe_fitting", "Nitrate NO₃-N", #"{"tag":{"area":"101","full":"101-AT-106","type":"AT","number":"106"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":0,"lineMedia":"water","sensorKind":"nitrate"}"#, 1350, 715),
        (4, "pipe_fitting", "Ammonia NH₄-N", #"{"tag":{"area":"101","full":"101-AT-104","type":"AT","number":"104"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":0,"lineMedia":"water","sensorKind":"ammonia"}"#, 846, -216),
        (5, "pipe_fitting", "Ammonia NH₄-N", #"{"tag":{"area":"101","full":"101-AT-105","type":"AT","number":"105"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":0,"lineMedia":"water","sensorKind":"ammonia"}"#, 1242, 715),
        (6, "pipe_fitting", "Dissolved oxygen", #"{"tag":{"area":"101","full":"101-AT-102","type":"AT","number":"102"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":0,"lineMedia":"water","sensorKind":"dissolvedOxygen"}"#, 1134, 715),
        (7, "pipe_fitting", "Control valve", #"{"tag":{"area":"101","full":"101-FCV-101A","type":"FCV","number":"101","suffix":"A"},"bore":"wide","kind":"valve","open":true,"position":100,"rotation":0}"#, 486, -252),
        (8, "pipe_fitting", "Membrane cell", #"{"tag":{"area":"101","full":"101-MC-101","type":"MC","number":"101"},"bore":"wide","flip":false,"kind":"membrane_cell","open":true,"rotation":0}"#, 1584, 679),
        (9, "pipe_fitting", "Dosing pump", #"{"tag":{"area":"101","full":"101-DP-103","type":"DP","number":"103"},"kind":"dose_utility","open":true,"rotation":0}"#, 1296, 864),
        (10, "pipe_fitting", "Control valve", #"{"tag":{"area":"101","full":"101-FCV-103B","type":"FCV","number":"103","suffix":"B"},"bore":"wide","kind":"valve","open":true,"position":100,"rotation":0}"#, 1422, 679),
        (11, "pipe_fitting", "Water source", #"{"tag":{"area":"101","full":"101-WS-101A","type":"WS","number":"101","suffix":"A"},"bore":"wide","flip":false,"kind":"water_source","open":true,"rotation":0}"#, 162, -252),
        (12, "pipe_fitting", "Control valve", #"{"tag":{"area":"101","full":"101-FCV-104D","type":"FCV","number":"104","suffix":"D"},"bore":"wide","kind":"valve","open":true,"position":100,"rotation":0}"#, 1944, 679),
        (13, "pipe_fitting", "Turbidity", #"{"tag":{"area":"101","full":"101-AT-101","type":"AT","number":"101"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":0,"lineMedia":"water","sensorKind":"turbidity"}"#, 1026, 715),
        (14, "pipe_fitting", "Temperature", #"{"tag":{"area":"101","full":"101-TT-101","type":"TT","number":"101"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":0,"lineMedia":"water","sensorKind":"temperature"}"#, 1800, 432),
        (15, "pipe_fitting", "Float level switch", #"{"tag":{"area":"101","full":"101-LS-101","type":"LS","number":"101"},"bore":"wide","flip":false,"kind":"sensor","lineOd":30,"rotation":90,"lineMedia":"water","sensorKind":"floatLevel"}"#, 932, -72),
        (16, "pipe_fitting", "Air compressor", #"{"tag":{"area":"101","full":"101-EQ-101","type":"EQ","number":"101"},"kind":"air_compressor","running":true,"rotation":0}"#, 342, 864),
        (17, "pipe_fitting", "Heat exchanger", #"{"tag":{"area":"101","full":"101-EQ-102","type":"EQ","number":"102"},"flip":false,"kind":"jacket_utility","open":true,"rotation":0}"#, 864, 864),
        (18, "pipe_fitting", "Control valve", #"{"tag":{"area":"101","full":"101-FCV-102C","type":"FCV","number":"102","suffix":"C"},"bore":"wide","kind":"valve","open":true,"position":100,"rotation":0}"#, 1944, 396),
        (19, "pipe_fitting", "Water sink", #"{"tag":{"area":"101","full":"101-DR-101","type":"DR","number":"101"},"bore":"wide","flip":false,"kind":"water_sink","rotation":0}"#, 2268, 396),
        (20, "pipe_fitting", "Water sink", #"{"tag":{"area":"101","full":"101-DR-102","type":"DR","number":"102"},"bore":"wide","flip":false,"kind":"water_sink","rotation":0}"#, 2268, 679),
    ]
    private static let testPlantPipes: [(Int, String, Int, String)] = [
        (11, "outlet", 7, "inlet"),
        (15, "outlet", 1, "inlet"),
        (16, "outlet", 1, "air"),
        (17, "outlet", 1, "jacket_in"),
        (1, "jacket_out", 17, "inlet"),
        (9, "outlet", 1, "dose"),
        (10, "outlet", 8, "inlet"),
        (18, "outlet", 19, "inlet"),
        (12, "outlet", 20, "inlet"),
        (1, "outlet", 13, "inlet"),
        (13, "outlet", 6, "inlet"),
        (7, "outlet", 2, "inlet"),
        (4, "outlet", 15, "inlet"),
        (2, "outlet", 4, "inlet"),
        (6, "outlet", 5, "inlet"),
        (3, "outlet", 10, "inlet"),
        (5, "outlet", 3, "inlet"),
        (8, "outlet", 12, "inlet"),
        (8, "retentate", 14, "inlet"),
        (14, "outlet", 18, "inlet"),
    ]
    /// Transfer from fermenter A's outlet to fermenter B's inlet through a pump and a valve.
    private static let transferUnits: [(Int, String, String, String, Double, Double)] = [
        (30, "pipe_fitting", "Transfer pump", #"{"kind":"pump","tag":{"type":"P","number":"110","full":"P-110"}}"#, 1200, 560),
        (31, "pipe_fitting", "Transfer valve", #"{"kind":"valve","position":0,"tag":{"type":"XV","number":"110","full":"XV-110"}}"#, 1350, 560),
    ]

    private static let transferPipes: [(Int, String, Int, String)] = [
        (1, "outlet", 30, "inlet"),
        (30, "outlet", 31, "inlet"),
        (31, "outlet", 2, "inlet"),
    ]

    /// Third fermenter fed through a second feed split; air header gains a branch.
    private static let thirdReactorUnits: [(Int, String, String, String, Double, Double)] = [
        (18, "bioreactor", "Fermenter C", #"{"tag":{"type":"BR","number":"103","full":"BR-103","service":"Fermenter C"},"volume_m3":1}"#, 2300, 0),
        (19, "pipe_fitting", "Feed split 2", #"{"kind":"fork2"}"#, 1000, 330),
        (20, "pipe_fitting", "Feed valve C", #"{"kind":"valve","position":35,"tag":{"type":"FCV","number":"105","full":"FCV-105"}}"#, 2000, 120),
        (21, "pipe_fitting", "Air split 2", #"{"kind":"fork2"}"#, 1300, 640),
        (22, "pipe_fitting", "Drain valve C", #"{"kind":"valve","position":100,"tag":{"type":"FCV","number":"106","full":"FCV-106"}}"#, 2700, 520),
        (23, "pipe_fitting", "Drain C", #"{"kind":"water_sink","tag":{"type":"DR","number":"103","full":"DR-103"}}"#, 2850, 640),
    ]

    private static let thirdReactorPipes: [(Int, String, Int, String)] = [
        (15, "b2", 19, "stem"),
        (19, "b1", 14, "inlet"),
        (19, "b2", 20, "inlet"),
        (20, "outlet", 18, "inlet"),
        (9, "b2", 21, "stem"),
        (21, "b1", 2, "air"),
        (21, "b2", 18, "air"),
        (18, "outlet", 22, "inlet"),
        (22, "outlet", 23, "inlet"),
    ]

    /// (number, type, name, config JSON, web top-left x, y)
    private static let twoReactorUnits: [(Int, String, String, String, Double, Double)] = [
        (1, "bioreactor", "Fermenter A", #"{"tag":{"type":"BR","number":"101","full":"BR-101","service":"Fermenter A"},"volume_m3":1}"#, 700, 0),
        (2, "bioreactor", "Fermenter B", #"{"tag":{"type":"BR","number":"102","full":"BR-102","service":"Fermenter B"},"volume_m3":1}"#, 1500, 0),
        (3, "pipe_fitting", "Water supply", #"{"kind":"water_source","tag":{"type":"WS","number":"101","full":"WS-101"}}"#, 0, 300),
        (4, "pipe_fitting", "Feed pump", #"{"kind":"pump","tag":{"type":"P","number":"101","full":"P-101"}}"#, 200, 300),
        (15, "pipe_fitting", "Feed split", #"{"kind":"fork2"}"#, 400, 330),
        (5, "pipe_fitting", "Feed valve A", #"{"kind":"valve","position":100,"tag":{"type":"FCV","number":"101","full":"FCV-101"}}"#, 520, 120),
        (14, "pipe_fitting", "Feed valve B", #"{"kind":"valve","position":60,"tag":{"type":"FCV","number":"103","full":"FCV-103"}}"#, 1200, 120),
        (6, "pipe_fitting", "Drain valve A", #"{"kind":"valve","position":0,"tag":{"type":"FCV","number":"102","full":"FCV-102"}}"#, 1100, 520),
        (7, "pipe_fitting", "Drain A", #"{"kind":"water_sink","tag":{"type":"DR","number":"101","full":"DR-101"}}"#, 1250, 640),
        (16, "pipe_fitting", "Drain valve B", #"{"kind":"valve","position":100,"tag":{"type":"FCV","number":"104","full":"FCV-104"}}"#, 1900, 520),
        (17, "pipe_fitting", "Drain B", #"{"kind":"water_sink","tag":{"type":"DR","number":"102","full":"DR-102"}}"#, 2050, 640),
        (8, "pipe_fitting", "Compressor", #"{"kind":"air_compressor","tag":{"type":"K","number":"101","full":"K-101"}}"#, 300, 620),
        (9, "pipe_fitting", "Air split", #"{"kind":"fork2"}"#, 560, 640),
        (10, "pipe_fitting", "Heat exchanger A", #"{"kind":"jacket_utility","tag":{"type":"TCU","number":"101","full":"TCU-101"}}"#, 760, 760),
        (11, "pipe_fitting", "Heat exchanger B", #"{"kind":"jacket_utility","tag":{"type":"TCU","number":"102","full":"TCU-102"}}"#, 1560, 760),
        (12, "pipe_fitting", "Dosing A", #"{"kind":"dose_utility","tag":{"type":"DP","number":"101","full":"DP-101"}}"#, 980, -260),
        (13, "pipe_fitting", "Dosing B", #"{"kind":"dose_utility","tag":{"type":"DP","number":"102","full":"DP-102"}}"#, 1780, -260),
    ]

    /// (source, source handle, target, target handle)
    private static let twoReactorPipes: [(Int, String, Int, String)] = [
        (3, "outlet", 4, "inlet"),
        (4, "outlet", 15, "stem"),
        (15, "b1", 5, "inlet"),
        (15, "b2", 14, "inlet"),
        (5, "outlet", 1, "inlet"),
        (14, "outlet", 2, "inlet"),
        (1, "outlet", 6, "inlet"),
        (6, "outlet", 7, "inlet"),
        (2, "outlet", 16, "inlet"),
        (16, "outlet", 17, "inlet"),
        (8, "outlet", 9, "stem"),
        (9, "b1", 1, "air"),
        (9, "b2", 2, "air"),
        (10, "outlet", 1, "jacket_in"),
        (1, "jacket_out", 10, "inlet"),
        (11, "outlet", 2, "jacket_in"),
        (2, "jacket_out", 11, "inlet"),
        (12, "outlet", 1, "dose"),
        (13, "outlet", 2, "dose"),
    ]

    private static func rowsJSON() -> (devices: Data, layouts: Data, pipes: Data) {
        let now = "2026-01-01T00:00:00Z"
        let devices = units.map { n, type, name, config, _, _ in
            #"{"id":"\#(id(n).uuidString)","owner_id":"\#(ownerId)","plant_id":"\#(plantId.uuidString)","type":"\#(type)","name":"\#(name)","created_at":"\#(now)","updated_at":"\#(now)","config":\#(config)}"#
        }
        let layouts = units.map { n, _, _, _, x, y in
            #"{"device_id":"\#(id(n).uuidString)","x":\#(x),"y":\#(y)}"#
        }
        let conns = pipes.enumerated().map { i, p in
            #"{"id":"\#(id(900 + i).uuidString)","source_device_id":"\#(id(p.0).uuidString)","target_device_id":"\#(id(p.2).uuidString)","source_handle":"\#(p.1)","target_handle":"\#(p.3)"}"#
        }
        func array(_ items: [String]) -> Data { Data("[\(items.joined(separator: ","))]".utf8) }
        return (array(devices), array(layouts), array(conns))
    }

    static func deviceRows() -> [DeviceRow] {
        (try? JSONDecoder().decode([DeviceRow].self, from: rowsJSON().devices)) ?? []
    }

    static func accessibleDevices() -> [AccessibleDevice] {
        deviceRows().map { row in
            AccessibleDevice(
                id: row.id,
                ownerId: row.ownerId,
                plantId: row.plantId,
                plantName: plantName,
                type: row.type,
                name: row.name,
                createdAt: row.createdAt,
                updatedAt: row.updatedAt,
                role: "owner",
                isOwner: true,
                tankCapacityLiters: 1000,
                tag: DeviceConfigParser.parseTag(from: row.config),
                architectureTitle: nil,
                pipingSummary: nil,
                controllerPlatform: nil,
                controllerModules: [],
                wiringCount: 0,
                enabledEquipment: []
            )
        }
    }

    static func overviews() -> [UUID: DeviceOverview] {
        var a = DeviceOverview()
        a.temperature = 31.2
        a.ph = 6.9
        // Same level as the reactor in the landing page's plant film.
        a.waterLevelPercent = variant == "test" ? 62 : 64
        a.rotorRpm = 120
        a.aeratorPercent = 40
        a.jacketOn = true
        a.doseOn = true
        var b = DeviceOverview()
        b.temperature = 28.5
        b.ph = 7.2
        b.waterLevelPercent = 38
        var c = DeviceOverview()
        c.temperature = 47.2
        c.ph = 5.4
        c.waterLevelPercent = 91
        c.rotorRpm = 200
        c.aeratorPercent = 70
        return [id(1): a, id(2): b, id(18): c]
    }
}

extension BlueprintGraphService {
    static func demoGraph() -> PlantBlueprintGraph {
        let json = BlueprintDemo.rowsJSONForBuilder()
        let decoder = JSONDecoder()
        return buildGraph(
            plantId: BlueprintDemo.plantId,
            deviceRows: BlueprintDemo.deviceRows(),
            layoutRows: (try? decoder.decode([LayoutRow].self, from: json.layouts)) ?? [],
            connRows: (try? decoder.decode([ConnectionRow].self, from: json.pipes)) ?? []
        )
    }
}

extension BlueprintDemo {
    static func rowsJSONForBuilder() -> (layouts: Data, pipes: Data) {
        let all = rowsJSON()
        return (all.layouts, all.pipes)
    }
    static let account = VaultAccount(
        id: UUID(uuidString: ownerId)!,
        email: "mate@bioversee.com",
        displayName: "Mate Melcher",
        avatarURL: nil,
        accessToken: "",
        refreshToken: "",
        expiresAt: nil,
        updatedAt: 0
    )
    /// An alarm and a share invite, worded the way the server writes them.
    static func inboxItems() -> [InboxItem] {
        let tag = variant == "test" ? "101-BR-101A" : "BR-101"
        let notes = [
            AppNotification(
                id: id(801),
                kind: "alarm",
                title: "\(tag): Temperature out of range",
                body: "31.2 °C · Warning",
                data: [:],
                readAt: nil,
                createdAt: "2026-12-27T21:41:08.512+00:00",
                inviteStatus: nil
            ),
            AppNotification(
                id: id(802),
                kind: "device_invite",
                title: "Device share invite",
                body: "Anna Kovács invited you to “\(tag)” as operator.",
                data: ["invite_id": .string(id(803).uuidString)],
                readAt: nil,
                createdAt: "2026-12-27T20:12:45.091+00:00",
                inviteStatus: "pending"
            ),
        ]
        return notes.map {
            InboxItem(
                accountId: account.id,
                accountEmail: account.email,
                accountName: account.displayName,
                accountAvatarURL: nil,
                notification: $0
            )
        }
    }
}
#endif
