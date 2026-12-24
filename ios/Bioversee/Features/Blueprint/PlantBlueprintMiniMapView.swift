import SwiftUI

/// Read-only plant map for iPhone and iPad. Reactors are stacked top to bottom,
/// each with its own valves, pumps and skids in fixed places around it; tank
/// levels are live and flowing pipes animate. Drag to pan, pinch to zoom, tap a
/// unit for details.
struct PlantBlueprintMiniMapView: View {
    let plantId: UUID
    let plantName: String
    let accessibleDevices: [AccessibleDevice]
    let overviews: [UUID: DeviceOverview]
    var isFullScreenModal: Bool = false
    let onOpenControls: (AccessibleDevice) -> Void
    let onOpenLoopCheck: (AccessibleDevice) -> Void
    var onRequestExpand: (() -> Void)? = nil
    var onCloseFullScreen: (() -> Void)? = nil

    @State private var graph: PlantBlueprintGraph?
    @State private var loading = true
    @State private var errorMessage: String?
    @State private var selectedId: UUID?
    @State private var focusedReactorId: UUID?

    // Pan and pinch-to-zoom on top of the fitted view.
    @State private var zoom: CGFloat = 1.0
    @State private var committedZoom: CGFloat = 1.0
    @State private var pan: CGSize = .zero
    @State private var committedPan: CGSize = .zero
    @State private var dragOrigin: CGSize?
    @State private var pinching = false
    /// Home-indicator room below the card. The map itself ignores it in full screen, and
    /// views that ignore the safe area read a zero inset, so it is measured out here.
    @State private var safeBottom: CGFloat = 0

    static let canvasColor = Color(red: 0.958, green: 0.968, blue: 0.978)

    private var accessibleById: [UUID: AccessibleDevice] {
        Dictionary(uniqueKeysWithValues: accessibleDevices.map { ($0.id, $0) })
    }

    private var selectedNode: BlueprintNode? {
        guard let selectedId else { return nil }
        return graph?.nodes.first { $0.id == selectedId }
    }

    var body: some View {
        if isFullScreenModal {
            content
        } else {
            content
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .stroke(BVTheme.line, lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.06), radius: 14, y: 6)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            topToolbar

            ZStack(alignment: .bottom) {
                canvasViewport
                    // Full screen: the map runs on under the Home indicator; legend and card stay above it.
                    .ignoresSafeArea(.container, edges: isFullScreenModal ? .bottom : [])

                if let node = selectedNode {
                    nodeInspectorCard(node)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 12)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                } else if let graph, !graph.nodes.isEmpty {
                    legendBar(for: graph)
                        .padding(.horizontal, 12)
                        .padding(.bottom, 10)
                        .allowsHitTesting(false)
                }
            }
        }
        .background(BVTheme.card)
        .background {
            GeometryReader { g in
                Color.clear
                    .onAppear { safeBottom = g.safeAreaInsets.bottom }
                    .onChange(of: g.safeAreaInsets.bottom) { _, inset in safeBottom = inset }
            }
        }
        .task(id: plantId) {
            await loadGraph(silent: false)
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                guard !Task.isCancelled else { break }
                await loadGraph(silent: true)
            }
        }
    }

    // MARK: - Toolbar and reactor focus chips

    private var topToolbar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                ZStack {
                    Circle()
                        .fill(BVTheme.accentSoft)
                        .frame(width: 28, height: 28)
                    Image(systemName: "point.3.connected.trianglepath.dotted")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(BVTheme.accent)
                }

                VStack(alignment: .leading, spacing: 1) {
                    Text(plantName)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(BVTheme.text)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(BVTheme.textSecondary)
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                Button {
                    withAnimation(.spring(response: 0.36, dampingFraction: 0.86)) {
                        focusedReactorId = nil
                        resetCamera()
                    }
                } label: {
                    Image(systemName: "viewfinder")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BVTheme.textSecondary)
                        .frame(width: 30, height: 30)
                        .background(BVTheme.fill, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Fit entire plant")

                if let onRequestExpand, !isFullScreenModal {
                    Button {
                        onRequestExpand()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.up.left.and.arrow.down.right")
                                .font(.system(size: 10.5, weight: .bold))
                            Text("Full")
                                .font(.system(size: 11.5, weight: .semibold))
                        }
                        .foregroundStyle(BVTheme.accent)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(BVTheme.accentSoft, in: Capsule())
                        .overlay(Capsule().stroke(BVTheme.accentBorder, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }

                if let onCloseFullScreen, isFullScreenModal {
                    Button {
                        onCloseFullScreen()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(BVTheme.text)
                            .frame(width: 32, height: 32)
                            .background(BVTheme.fill, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Close full-screen blueprint")
                }
            }

            if let reactors = graph?.reactorNodes, reactors.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        focusChip(title: "All Units", active: focusedReactorId == nil) {
                            focus(on: nil)
                        }
                        ForEach(reactors) { reactor in
                            focusChip(
                                title: reactor.displayTag,
                                active: focusedReactorId == reactor.id,
                                hasAlert: overviews[reactor.id]?.hasAlert == true
                            ) {
                                focus(on: reactor.id)
                            }
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(BVTheme.card)
        .overlay(alignment: .bottom) {
            Rectangle().fill(BVTheme.line).frame(height: 1)
        }
    }

    private var subtitle: String {
        guard let graph else { return "Read-only P&ID alignment & flow map" }
        return "\(graph.connections.count) pipes · \(Self.formatValveSummary(graph.valveSummary))"
    }

    private func focus(on reactorId: UUID?) {
        withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) {
            focusedReactorId = reactorId
            resetCamera()
        }
    }

    private func focusChip(
        title: String,
        active: Bool,
        hasAlert: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if hasAlert {
                    Circle()
                        .fill(BVTheme.danger)
                        .frame(width: 6, height: 6)
                }
                Text(title)
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
            }
            .foregroundStyle(active ? .white : BVTheme.textSecondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(active ? BVTheme.cta : BVTheme.fill, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    /// Only the media this plant actually has.
    private func legendBar(for graph: PlantBlueprintGraph) -> some View {
        let present = Set(graph.connections.map(\.medium))
        let media = BlueprintPipeMedium.allCases.filter { present.contains($0) }
        let hasShut = graph.nodes.contains(where: \.blocksFlow)
        return HStack(spacing: 10) {
            ForEach(media, id: \.self) { medium in
                legendItem(color: Self.pipeColor(for: medium), label: medium.label)
            }
            if hasShut {
                legendItem(color: BVTheme.danger, label: "Shut")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(.ultraThinMaterial, in: Capsule())
        .overlay(Capsule().stroke(Color.black.opacity(0.07), lineWidth: 1))
    }

    private func legendItem(color: Color, label: String) -> some View {
        HStack(spacing: 4) {
            Capsule()
                .fill(color)
                .frame(width: 10, height: 3.5)
            Text(label)
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(BVTheme.textSecondary)
        }
    }

    // MARK: - Map canvas

    @ViewBuilder
    private var canvasViewport: some View {
        if loading && graph == nil {
            ProgressView()
                .tint(BVTheme.accent)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .frame(minHeight: 240)
                .background(Self.canvasColor)
        } else if let graph, !graph.nodes.isEmpty {
            GeometryReader { geo in
                let fit = MapCamera.fitting(
                    graph: graph,
                    focus: focusedReactorId,
                    in: geo.size,
                    // Legend (or inspector edge) plus, in full screen, the Home indicator.
                    bottomReserve: 46 + (isFullScreenModal ? safeBottom : 0)
                )
                let camera = fit.moved(zoom: zoom, pan: pan)
                let flows = graph.evaluateEdgeFlows(overviews: overviews)
                ZStack {
                    MapGridLayer(camera: camera)
                    TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !Self.isMoving(graph, flows, overviews))) { timeline in
                        PlantMapCanvas(
                            graph: graph,
                            flows: flows,
                            overviews: overviews,
                            selectedId: selectedId,
                            time: timeline.date.timeIntervalSinceReferenceDate,
                            camera: camera
                        )
                    }
                }
                .contentShape(Rectangle())
                .gesture(mapGestures(fit: fit))
                .onTapGesture(coordinateSpace: .local) { location in
                    let hit = PlantMapPainter.hitTest(location, graph: graph, camera: camera)
                    if hit != nil { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
                    withAnimation(.spring(response: 0.28, dampingFraction: 0.84)) {
                        selectedId = (hit == nil || hit == selectedId) ? nil : hit
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(plantName) map")
                .accessibilityValue("\(graph.reactorNodes.count) reactors, \(graph.nodes.count - graph.reactorNodes.count) inline units, \(graph.connections.count) pipes")
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Self.canvasColor)
            .clipped()
        } else {
            VStack(spacing: 8) {
                Image(systemName: "point.3.connected.trianglepath.dotted")
                    .font(.system(size: 26, weight: .light))
                    .foregroundStyle(BVTheme.textTertiary)
                Text(errorMessage ?? "No plant nodes laid out on this Blueprint yet.")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(BVTheme.textSecondary)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(20)
        }
    }

    private static func isMoving(
        _ graph: PlantBlueprintGraph,
        _ flows: [UUID: BlueprintFlowState],
        _ overviews: [UUID: DeviceOverview]
    ) -> Bool {
        if flows.values.contains(.flowing) { return true }
        if graph.nodes.contains(where: { $0.fittingKind == .pump && ($0.isRunning ?? true) }) { return true }
        return graph.reactorNodes.contains { node in
            let ov = overviews[node.id]
            return (ov?.rotorRpm ?? 0) > 0 || (ov?.aeratorPercent ?? 0) > 0
        }
    }

    private func mapGestures(fit: MapCamera) -> some Gesture {
        let drag = DragGesture(minimumDistance: 6)
            .onChanged { value in
                guard !pinching else {
                    dragOrigin = nil
                    return
                }
                let origin = dragOrigin ?? CGSize(
                    width: pan.width - value.translation.width,
                    height: pan.height - value.translation.height
                )
                dragOrigin = origin
                pan = CGSize(
                    width: origin.width + value.translation.width,
                    height: origin.height + value.translation.height
                )
            }
            .onEnded { _ in
                dragOrigin = nil
                committedPan = pan
            }
        let pinch = MagnifyGesture()
            .onChanged { value in
                if !pinching {
                    pinching = true
                    committedPan = pan
                    committedZoom = zoom
                }
                let next = min(4, max(0.6, committedZoom * value.magnification))
                // Keep the point between the fingers where it is.
                let a = value.startLocation
                let c = fit.viewCenter
                let f = next / committedZoom
                pan = CGSize(
                    width: a.x - c.x - (a.x - c.x - committedPan.width) * f,
                    height: a.y - c.y - (a.y - c.y - committedPan.height) * f
                )
                zoom = next
            }
            .onEnded { _ in
                committedZoom = zoom
                committedPan = pan
                pinching = false
            }
        return SimultaneousGesture(drag, pinch)
    }

    private func resetCamera() {
        zoom = 1.0
        committedZoom = 1.0
        pan = .zero
        committedPan = .zero
    }

    static func pipeColor(for medium: BlueprintPipeMedium) -> Color {
        switch medium {
        case .water:
            return Color(red: 0.10, green: 0.50, blue: 0.88)
        case .permeate:
            return Color(red: 0.05, green: 0.63, blue: 0.57)
        case .air:
            return Color(red: 0.28, green: 0.67, blue: 0.92)
        case .thermal:
            return Color(red: 0.91, green: 0.41, blue: 0.16)
        case .dose:
            return Color(red: 0.56, green: 0.34, blue: 0.86)
        }
    }

    // MARK: - Unit inspector card

    private func nodeInspectorCard(_ node: BlueprintNode) -> some View {
        let accessible = accessibleById[node.id]
        let ov = overviews[node.id]

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text(node.tag)
                    .font(.system(size: 11, weight: .heavy, design: .monospaced))
                    .foregroundStyle(BVTheme.text)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2.5)
                    .background(BVTheme.fill)
                    .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))

                VStack(alignment: .leading, spacing: 1) {
                    Text(node.serviceTitle)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(BVTheme.text)
                        .lineLimit(1)
                    Text(node.fittingKind?.title ?? node.type.title)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(BVTheme.textSecondary)
                }

                Spacer()

                if let badge = node.alignmentBadgeText {
                    Text(badge)
                        .font(.system(size: 10.5, weight: .heavy, design: .monospaced))
                        .foregroundStyle(node.blocksFlow ? BVTheme.danger : BVTheme.accent)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(
                            node.blocksFlow
                                ? BVTheme.danger.opacity(0.12)
                                : BVTheme.accentSoft
                        )
                        .clipShape(Capsule())
                }

                Button {
                    withAnimation(.easeOut(duration: 0.18)) {
                        selectedId = nil
                    }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(BVTheme.textSecondary)
                        .frame(width: 26, height: 26)
                        .background(BVTheme.fill, in: Circle())
                }
                .buttonStyle(.plain)
            }

            if let ov, node.isReactorOrUnit {
                HStack(spacing: 8) {
                    if let t = ov.temperature {
                        inspectorMetric("TEMP", String(format: "%.1f°C", t))
                    }
                    if let p = ov.ph {
                        inspectorMetric("pH", String(format: "%.2f", p))
                    }
                    if let lvl = ov.waterLevelPercent {
                        inspectorMetric("LEVEL", String(format: "%.0f%%", lvl))
                    } else if let tmp = ov.tmpKpa {
                        inspectorMetric("TMP", String(format: "%.1f kPa", tmp))
                    }
                }
            } else if let kind = node.fittingKind {
                Text(alignmentDescription(for: node, kind: kind))
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(BVTheme.textSecondary)
            }

            if let accessible {
                HStack(spacing: 8) {
                    Button {
                        onOpenControls(accessible)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "slider.horizontal.3")
                                .font(.system(size: 12, weight: .semibold))
                            Text("Unit Controls")
                                .font(.system(size: 12.5, weight: .semibold))
                        }
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background(BVTheme.accent)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(.plain)

                    Button {
                        onOpenLoopCheck(accessible)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "cable.connector")
                                .font(.system(size: 12, weight: .semibold))
                            Text("Loop Check")
                                .font(.system(size: 12.5, weight: .semibold))
                        }
                        .foregroundStyle(BVTheme.text)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background(BVTheme.fill)
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .stroke(BVTheme.line, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(13)
        .background(.ultraThinMaterial)
        .background(BVTheme.card.opacity(0.94))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(BVTheme.line, lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.12), radius: 14, y: 4)
    }

    private func inspectorMetric(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(BVTheme.textTertiary)
            Text(value)
                .font(.system(size: 13, weight: .bold).monospacedDigit())
                .foregroundStyle(BVTheme.text)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .background(BVTheme.fill)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func alignmentDescription(for node: BlueprintNode, kind: BlueprintFittingKind) -> String {
        let connCount = (graph?.connections ?? []).filter {
            $0.sourceDeviceId == node.id || $0.targetDeviceId == node.id
        }.count

        switch kind {
        case .valve:
            let pct = Int((node.valvePercent ?? 0).rounded())
            return pct == 0
                ? "Valve shut (0% opening) — blocking downstream line (\(connCount) connected pipes)."
                : "Valve aligned open at \(pct)% (\(connCount) connected pipes)."
        case .pump, .airCompressor:
            let running = node.isRunning ?? true
            return running
                ? "Drive active and energizing connected line (\(connCount) pipes)."
                : "Drive stopped — downstream flow paused (\(connCount) pipes)."
        case .jacketUtility:
            let outlet = node.hxOutletSide ?? (node.flip ? .right : .left)
            let flowDir = outlet == .right ? "Right OUT · Left IN" : "Left OUT · Right IN"
            return "Thermal jacket heat exchanger skid (\(flowDir), \(connCount) connected pipes)."
        default:
            let spec = node.specSummary.map { " · \($0)" } ?? ""
            return "Read-only inline alignment (\(connCount) connected pipes\(spec))."
        }
    }

    private func loadGraph(silent: Bool) async {
        if !silent { loading = true }
        do {
            let fetched = try await BlueprintGraphService.fetchPlantGraph(plantId: plantId)
            if fetched != graph { graph = fetched }
            if let selectedId, !fetched.nodes.contains(where: { $0.id == selectedId }) {
                self.selectedId = nil
            }
            errorMessage = nil
        } catch {
            if graph == nil {
                errorMessage = "Could not load plant blueprint."
            }
        }
        loading = false
    }

    private static func formatValveSummary(
        _ summary: (openCount: Int, closedCount: Int, activePumpCount: Int)
    ) -> String {
        if summary.openCount == 0 && summary.closedCount == 0 {
            return "\(summary.activePumpCount) active drives"
        }
        if summary.closedCount > 0 {
            return "\(summary.openCount) open, \(summary.closedCount) shut"
        }
        return "\(summary.openCount) valves open"
    }
}

// MARK: - Camera

/// Schematic points → screen points: `screen = viewCenter + (p - worldCenter) * scale`.
private struct MapCamera: Equatable {
    var worldCenter: CGPoint
    var viewCenter: CGPoint
    var scale: CGFloat

    typealias AnimatableData = AnimatablePair<AnimatablePair<CGPoint.AnimatableData, CGPoint.AnimatableData>, CGFloat>

    var animatableData: AnimatableData {
        get { AnimatablePair(AnimatablePair(worldCenter.animatableData, viewCenter.animatableData), scale) }
        set {
            worldCenter.animatableData = newValue.first.first
            viewCenter.animatableData = newValue.first.second
            scale = newValue.second
        }
    }

    func screen(_ p: CGPoint) -> CGPoint {
        CGPoint(x: viewCenter.x + (p.x - worldCenter.x) * scale, y: viewCenter.y + (p.y - worldCenter.y) * scale)
    }

    func world(_ p: CGPoint) -> CGPoint {
        CGPoint(x: worldCenter.x + (p.x - viewCenter.x) / scale, y: worldCenter.y + (p.y - viewCenter.y) / scale)
    }

    func moved(zoom: CGFloat, pan: CGSize) -> MapCamera {
        MapCamera(
            worldCenter: worldCenter,
            viewCenter: CGPoint(x: viewCenter.x + pan.width, y: viewCenter.y + pan.height),
            scale: scale * zoom
        )
    }

    /// Fits the whole plant, or one reactor with its own units, into the viewport.
    static func fitting(graph: PlantBlueprintGraph, focus: UUID?, in size: CGSize, bottomReserve: CGFloat) -> MapCamera {
        let framed = focus.map { id in graph.nodes.filter { $0.id == id || $0.ownerReactorId == id } } ?? []
        var box = CGRect.null
        for node in framed.isEmpty ? graph.nodes : framed {
            box = box.union(BlueprintGraphService.footprint(of: node).offsetBy(dx: node.position.x, dy: node.position.y))
        }
        guard !box.isNull, size.width > 20, size.height > 20 else {
            return MapCamera(worldCenter: .zero, viewCenter: CGPoint(x: size.width / 2, y: size.height / 2), scale: 1)
        }
        let padX: CGFloat = 12
        let padTop: CGFloat = 12
        let availW = max(60, size.width - padX * 2)
        let availH = max(60, size.height - padTop - bottomReserve)
        let scale = min(1.15, max(0.3, min(availW / max(box.width, 1), availH / max(box.height, 1))))
        return MapCamera(
            worldCenter: CGPoint(x: box.midX, y: box.midY),
            viewCenter: CGPoint(x: size.width / 2, y: padTop + availH / 2),
            scale: scale
        )
    }
}

/// Dot grid that moves and scales with the plant.
private struct MapGridLayer: View, Animatable {
    var camera: MapCamera

    var animatableData: MapCamera.AnimatableData {
        get { camera.animatableData }
        set { camera.animatableData = newValue }
    }

    var body: some View {
        Canvas { ctx, size in
            let step = max(14, 28 * camera.scale)
            let origin = camera.screen(.zero)
            var x = origin.x - (origin.x / step).rounded(.down) * step
            var dots = Path()
            while x < size.width {
                var y = origin.y - (origin.y / step).rounded(.down) * step
                while y < size.height {
                    dots.addEllipse(in: CGRect(x: x - 0.8, y: y - 0.8, width: 1.6, height: 1.6))
                    y += step
                }
                x += step
            }
            ctx.fill(dots, with: .color(Color.black.opacity(0.07)))
        }
        .allowsHitTesting(false)
    }
}

/// Pipes, symbols, reactors and tags, drawn in one pass.
private struct PlantMapCanvas: View, Animatable {
    let graph: PlantBlueprintGraph
    let flows: [UUID: BlueprintFlowState]
    let overviews: [UUID: DeviceOverview]
    let selectedId: UUID?
    let time: TimeInterval
    var camera: MapCamera

    var animatableData: MapCamera.AnimatableData {
        get { camera.animatableData }
        set { camera.animatableData = newValue }
    }

    var body: some View {
        Canvas { ctx, _ in
            PlantMapPainter(
                graph: graph,
                flows: flows,
                overviews: overviews,
                selectedId: selectedId,
                time: time,
                camera: camera
            ).paint(ctx)
        }
        .allowsHitTesting(false)
    }
}

// MARK: - Painter

/// Main actor: the accent color follows the user's web preference.
@MainActor
private struct PlantMapPainter {
    let graph: PlantBlueprintGraph
    let flows: [UUID: BlueprintFlowState]
    let overviews: [UUID: DeviceOverview]
    let selectedId: UUID?
    let time: TimeInterval
    let camera: MapCamera

    private var s: CGFloat { camera.scale }
    /// Symbols never shrink below half size.
    private var k: CGFloat { max(0.5, camera.scale) }
    /// Tags, badges and readings stay readable when the plant is drawn small.
    private var ts: CGFloat { min(1.3, max(0.86, camera.scale / 0.62)) }

    private static let slate = Color(red: 0.30, green: 0.35, blue: 0.42)
    private static let steel = Color(red: 0.42, green: 0.48, blue: 0.56)

    func paint(_ ctx: GraphicsContext) {
        drawPipes(ctx)
        let units = graph.nodes.filter { !$0.isReactorOrUnit }
        for node in units { drawUnit(ctx, node) }
        for node in graph.reactorNodes { drawReactor(ctx, node) }
        guard s >= 0.28 else { return }
        for node in units { drawLabel(ctx, node) }
    }

    /// Reactor tile under the point, else the nearest unit within a finger's reach.
    static func hitTest(_ point: CGPoint, graph: PlantBlueprintGraph, camera: MapCamera) -> UUID? {
        let w = camera.world(point)
        let tile = BlueprintNode.reactorSize
        for node in graph.reactorNodes
        where abs(w.x - node.position.x) <= tile.width / 2 && abs(w.y - node.position.y) <= tile.height / 2 {
            return node.id
        }
        var best: (id: UUID, distance: CGFloat)?
        for node in graph.nodes where !node.isReactorOrUnit {
            let c = camera.screen(node.position)
            let d = hypot(c.x - point.x, c.y - point.y)
            let reach = max(22, max(node.schematicSize.width, node.schematicSize.height) / 2 * camera.scale)
            if d <= reach, d < (best?.distance ?? .infinity) { best = (node.id, d) }
        }
        return best?.id
    }

    private func resolved(_ string: String, size: CGFloat, weight: Font.Weight, design: Font.Design = .default, color: Color, _ ctx: GraphicsContext) -> GraphicsContext.ResolvedText {
        ctx.resolve(Text(string).font(.system(size: size, weight: weight, design: design)).foregroundColor(color))
    }

    /// Text cut with "…" until it fits `width`.
    private func fitted(_ string: String, size: CGFloat, weight: Font.Weight, design: Font.Design = .default, color: Color, width: CGFloat, _ ctx: GraphicsContext) -> GraphicsContext.ResolvedText {
        var text = string
        var r = resolved(text, size: size, weight: weight, design: design, color: color, ctx)
        while text.count > 1, r.measure(in: CGSize(width: 2000, height: 200)).width > width {
            text = String(text.dropLast(text.hasSuffix("…") ? 2 : 1)) + "…"
            r = resolved(text, size: size, weight: weight, design: design, color: color, ctx)
        }
        return r
    }

    // MARK: Pipes

    private func pipeWidth(_ medium: BlueprintPipeMedium) -> CGFloat {
        let base = max(2.4, 5.4 * s)
        switch medium {
        case .water, .permeate: return base
        case .thermal: return base * 0.9
        case .air: return base * 0.8
        case .dose: return base * 0.66
        }
    }

    private func drawPipes(_ ctx: GraphicsContext) {
        var drawn: [UUID: (path: Path, conn: BlueprintConnection)] = [:]
        let radius = max(3, 11 * s)
        for conn in BlueprintGraphService.drawOrder(graph.connections) {
            guard let pts = graph.routes[conn.id], pts.count > 1 else { continue }
            let path = Self.roundedPath(pts.map(camera.screen), radius: radius)
            drawn[conn.id] = (path, conn)
            strokePipe(ctx, path, conn)
        }
        // Where pipes cross, the later one passes over with a small gap in the earlier one.
        for crossing in graph.crossings {
            guard let over = drawn[crossing.over], let under = drawn[crossing.under] else { continue }
            let p = camera.screen(crossing.point)
            let wo = pipeWidth(over.conn.medium) + 1.6
            let wu = pipeWidth(under.conn.medium) + 1.6
            let gap: CGFloat = 2.2
            let rect = crossing.overIsHorizontal
                ? CGRect(x: p.x - wu / 2 - 1, y: p.y - wo / 2 - gap, width: wu + 2, height: wo + gap * 2)
                : CGRect(x: p.x - wo / 2 - gap, y: p.y - wu / 2 - 1, width: wo + gap * 2, height: wu + 2)
            var local = ctx
            local.clip(to: Path(rect))
            local.fill(Path(rect), with: .color(PlantBlueprintMiniMapView.canvasColor))
            strokePipe(local, over.path, over.conn)
        }
    }

    private func strokePipe(_ ctx: GraphicsContext, _ path: Path, _ conn: BlueprintConnection) {
        let state = flows[conn.id] ?? .idle
        let w = pipeWidth(conn.medium)
        let tint = PlantBlueprintMiniMapView.pipeColor(for: conn.medium)
        let round = StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round)
        let wall = state == .blocked ? BVTheme.danger.opacity(0.45) : Self.steel.opacity(0.55)
        ctx.stroke(path, with: .color(wall), style: StrokeStyle(lineWidth: w + 1.6, lineCap: .round, lineJoin: .round))
        switch state {
        case .blocked:
            ctx.stroke(path, with: .color(Color(red: 1, green: 0.95, blue: 0.95)), style: round)
            ctx.stroke(path, with: .color(BVTheme.danger.opacity(0.7)), style: StrokeStyle(lineWidth: w, lineCap: .butt, lineJoin: .round, dash: [w * 1.4, w * 1.2]))
        case .idle:
            ctx.stroke(path, with: .color(.white), style: round)
            ctx.stroke(path, with: .color(tint.opacity(0.4)), style: round)
        case .flowing:
            ctx.stroke(path, with: .color(tint), style: round)
            let cycle = max(12, 26 * s)
            let phase = -CGFloat((time * Double(cycle) * 1.3).truncatingRemainder(dividingBy: Double(cycle)))
            ctx.stroke(path, with: .color(.white.opacity(0.85)), style: StrokeStyle(
                lineWidth: max(1.1, w * 0.38), lineCap: .round, dash: [cycle * 0.3, cycle * 0.7], dashPhase: phase
            ))
        }
    }

    static func roundedPath(_ pts: [CGPoint], radius: CGFloat) -> Path {
        var path = Path()
        guard let first = pts.first else { return path }
        path.move(to: first)
        if pts.count > 2 {
            for i in 1..<(pts.count - 1) {
                let a = pts[i - 1], b = pts[i], c = pts[i + 1]
                let r = min(radius, hypot(b.x - a.x, b.y - a.y) / 2, hypot(c.x - b.x, c.y - b.y) / 2)
                if r < 1 {
                    path.addLine(to: b)
                } else {
                    path.addArc(tangent1End: b, tangent2End: c, radius: r)
                }
            }
        }
        path.addLine(to: pts[pts.count - 1])
        return path
    }

    // MARK: Inline units

    private func drawUnit(_ ctx: GraphicsContext, _ node: BlueprintNode) {
        let c = camera.screen(node.position)
        let selected = node.id == selectedId
        if selected {
            let r = max(node.schematicSize.width, node.schematicSize.height) / 2 * k + 5
            ctx.fill(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)), with: .color(BVTheme.accent.opacity(0.14)))
        }
        let half: CGSize
        switch node.fittingKind ?? .valve {
        case .cross, .fork2, .fork3:
            drawJunction(ctx, node, at: c, selected: selected)
            return
        case .valve: half = drawValve(ctx, node, at: c, selected: selected)
        case .pump: half = drawPump(ctx, node, at: c, selected: selected)
        case .airCompressor: half = drawCompressor(ctx, node, at: c, selected: selected)
        case .jacketUtility: half = drawExchanger(ctx, node, at: c, selected: selected)
        default: half = drawTile(ctx, node, at: c, selected: selected)
        }
        if let badge = node.mapBadge, s >= 0.28 {
            drawBadge(ctx, badge, alert: node.blocksFlow, at: c, half: half, below: node.labelSide == .above)
        }
    }

    private func drawJunction(_ ctx: GraphicsContext, _ node: BlueprintNode, at c: CGPoint, selected: Bool) {
        let medium = graph.connections.first { $0.sourceDeviceId == node.id || $0.targetDeviceId == node.id }?.medium ?? .water
        let tint = PlantBlueprintMiniMapView.pipeColor(for: medium)
        let r = max(3.4, 5.5 * s)
        let dot = Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
        ctx.fill(dot, with: .color(.white))
        ctx.stroke(dot, with: .color(selected ? BVTheme.accent : tint), lineWidth: selected ? 2.4 : 1.6)
        let ir = r * 0.42
        ctx.fill(Path(ellipseIn: CGRect(x: c.x - ir, y: c.y - ir, width: ir * 2, height: ir * 2)), with: .color(tint))
    }

    private func disc(_ ctx: GraphicsContext, at c: CGPoint, radius r: CGFloat, fill: Color, stroke: Color, width: CGFloat) {
        let path = Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
        ctx.fill(path, with: .color(fill))
        ctx.stroke(path, with: .color(stroke), lineWidth: width)
    }

    /// ISA control valve: bowtie with a diaphragm actuator, turned along vertical runs.
    private func drawValve(_ ctx: GraphicsContext, _ node: BlueprintNode, at c: CGPoint, selected: Bool) -> CGSize {
        let blocked = node.blocksFlow
        let r = 15 * k
        disc(ctx, at: c, radius: r,
             fill: blocked ? Color(red: 1, green: 0.94, blue: 0.94) : .white,
             stroke: selected ? BVTheme.accent : (blocked ? BVTheme.danger : Self.slate.opacity(0.7)),
             width: selected ? 2.4 : 1.3)
        let tint = blocked ? BVTheme.danger : BVTheme.accent
        let a = 8.5 * k, b = 5.6 * k
        var bow = Path()
        bow.move(to: CGPoint(x: -a, y: -b))
        bow.addLine(to: .zero)
        bow.addLine(to: CGPoint(x: -a, y: b))
        bow.closeSubpath()
        bow.move(to: CGPoint(x: a, y: -b))
        bow.addLine(to: .zero)
        bow.addLine(to: CGPoint(x: a, y: b))
        bow.closeSubpath()
        var stem = Path()
        stem.move(to: .zero)
        stem.addLine(to: CGPoint(x: 0, y: -7 * k))
        let actuator = Path(roundedRect: CGRect(x: -4.6 * k, y: -10.6 * k, width: 9.2 * k, height: 4 * k), cornerRadius: 2 * k)
        let vertical = node.innerSide == .top || node.innerSide == .bottom
        let t = CGAffineTransform(translationX: c.x, y: c.y).rotated(by: vertical ? .pi / 2 : 0)
        ctx.fill(bow.applying(t), with: .color(tint))
        ctx.stroke(stem.applying(t), with: .color(tint), style: StrokeStyle(lineWidth: max(1, 1.5 * k), lineCap: .round))
        ctx.fill(actuator.applying(t), with: .color(tint))
        return CGSize(width: r, height: r)
    }

    /// Centrifugal pump: impeller that turns while the pump runs.
    private func drawPump(_ ctx: GraphicsContext, _ node: BlueprintNode, at c: CGPoint, selected: Bool) -> CGSize {
        let running = node.isRunning ?? true
        let tint = running ? PlantBlueprintMiniMapView.pipeColor(for: .water) : Self.slate.opacity(0.55)
        let r = 15 * k
        disc(ctx, at: c, radius: r, fill: .white,
             stroke: selected ? BVTheme.accent : (running ? tint.opacity(0.8) : BVTheme.danger.opacity(0.8)),
             width: selected ? 2.4 : 1.4)
        let angle = running ? time * 5 : 0.3
        for i in 0..<3 {
            let blade = Path(ellipseIn: CGRect(x: 1.2 * k, y: -2.4 * k, width: 9 * k, height: 4.8 * k))
            let t = CGAffineTransform(translationX: c.x, y: c.y).rotated(by: CGFloat(angle) + CGFloat(i) * 2 * .pi / 3)
            ctx.fill(blade.applying(t), with: .color(tint))
        }
        ctx.fill(Path(ellipseIn: CGRect(x: c.x - 2.6 * k, y: c.y - 2.6 * k, width: 5.2 * k, height: 5.2 * k)), with: .color(tint))
        return CGSize(width: r, height: r)
    }

    /// Compressor: a casing that narrows toward the discharge.
    private func drawCompressor(_ ctx: GraphicsContext, _ node: BlueprintNode, at c: CGPoint, selected: Bool) -> CGSize {
        let running = node.isRunning ?? true
        let tint = running ? PlantBlueprintMiniMapView.pipeColor(for: .air) : Self.slate.opacity(0.55)
        let r = 15 * k
        disc(ctx, at: c, radius: r, fill: .white,
             stroke: selected ? BVTheme.accent : (running ? tint.opacity(0.85) : BVTheme.danger.opacity(0.8)),
             width: selected ? 2.4 : 1.4)
        var casing = Path()
        casing.move(to: CGPoint(x: -8.5 * k, y: -8.5 * k))
        casing.addLine(to: CGPoint(x: 8.5 * k, y: -4.2 * k))
        casing.addLine(to: CGPoint(x: 8.5 * k, y: 4.2 * k))
        casing.addLine(to: CGPoint(x: -8.5 * k, y: 8.5 * k))
        casing.closeSubpath()
        let rotation: CGFloat
        switch graph.outletSides[node.id] ?? .right {
        case .right: rotation = 0
        case .left: rotation = .pi
        case .bottom: rotation = .pi / 2
        case .top: rotation = -.pi / 2
        }
        let t = CGAffineTransform(translationX: c.x, y: c.y).rotated(by: rotation)
        ctx.fill(casing.applying(t), with: .color(tint.opacity(0.2)))
        ctx.stroke(casing.applying(t), with: .color(tint), style: StrokeStyle(lineWidth: max(1, 1.5 * k), lineJoin: .round))
        return CGSize(width: r, height: r)
    }

    /// Plate heat exchanger with OUT and IN printed at the ends they really are.
    private func drawExchanger(_ ctx: GraphicsContext, _ node: BlueprintNode, at c: CGPoint, selected: Bool) -> CGSize {
        let tint = node.isOpen ? PlantBlueprintMiniMapView.pipeColor(for: .thermal) : Self.slate.opacity(0.55)
        let w = 70 * k, h = 28 * k
        let rect = CGRect(x: c.x - w / 2, y: c.y - h / 2, width: w, height: h)
        let body = Path(roundedRect: rect, cornerRadius: 7 * k, style: .continuous)
        ctx.fill(body, with: .color(.white))
        ctx.stroke(body, with: .color(selected ? BVTheme.accent : tint), lineWidth: selected ? 2.4 : 1.5)
        var plates = Path()
        let x0 = c.x - 10 * k
        let step = 20 * k / 6
        plates.move(to: CGPoint(x: x0, y: c.y))
        for i in 1...6 {
            let y: CGFloat = i == 6 ? 0 : (i % 2 == 1 ? -6 : 6) * k
            plates.addLine(to: CGPoint(x: x0 + CGFloat(i) * step, y: c.y + y))
        }
        ctx.stroke(plates, with: .color(tint), style: StrokeStyle(lineWidth: max(1, 1.5 * k), lineCap: .round, lineJoin: .round))
        let outlet = node.hxOutletSide ?? (node.flip ? .right : .left)
        let size = max(6.2, 7.5 * k) * min(ts, 1.15)
        let outText = resolved("OUT", size: size, weight: .heavy, design: .monospaced, color: tint, ctx)
        let inText = resolved("IN", size: size, weight: .heavy, design: .monospaced, color: BVTheme.textSecondary, ctx)
        ctx.draw(outlet == .right ? inText : outText, at: CGPoint(x: rect.minX + 4 * k, y: c.y), anchor: .leading)
        ctx.draw(outlet == .right ? outText : inText, at: CGPoint(x: rect.maxX - 4 * k, y: c.y), anchor: .trailing)
        return CGSize(width: w / 2, height: h / 2)
    }

    /// Supply, drain, dosing skid, membrane, reducer: a rounded tile with a glyph.
    private func drawTile(_ ctx: GraphicsContext, _ node: BlueprintNode, at c: CGPoint, selected: Bool) -> CGSize {
        let kind = node.fittingKind ?? .waterSource
        let blocked = node.blocksFlow
        let tint: Color
        let glyph: String
        switch kind {
        case .waterSource: tint = PlantBlueprintMiniMapView.pipeColor(for: .water); glyph = "drop.fill"
        case .waterSink: tint = Color(red: 0.40, green: 0.45, blue: 0.52); glyph = "arrow.down.to.line"
        case .doseUtility: tint = PlantBlueprintMiniMapView.pipeColor(for: .dose); glyph = "eyedropper.halffull"
        case .membraneCell: tint = PlantBlueprintMiniMapView.pipeColor(for: .permeate); glyph = "line.3.horizontal.decrease"
        default: tint = BVTheme.accent; glyph = kind.systemImage
        }
        let color = blocked ? BVTheme.danger : tint
        let w = 32 * k, h = 28 * k
        let body = Path(roundedRect: CGRect(x: c.x - w / 2, y: c.y - h / 2, width: w, height: h), cornerRadius: 8 * k, style: .continuous)
        ctx.fill(body, with: .color(blocked ? Color(red: 1, green: 0.94, blue: 0.94) : .white))
        ctx.stroke(body, with: .color(selected ? BVTheme.accent : color.opacity(0.7)), lineWidth: selected ? 2.4 : 1.4)
        ctx.draw(Text(Image(systemName: glyph)).font(.system(size: 13 * k, weight: .bold)).foregroundColor(color), at: c)
        return CGSize(width: w / 2, height: h / 2)
    }

    /// State pill on the symbol's corner, away from its tag.
    private func drawBadge(_ ctx: GraphicsContext, _ text: String, alert: Bool, at c: CGPoint, half: CGSize, below: Bool) {
        let tint = alert ? BVTheme.danger : BVTheme.accent
        let r = resolved(text, size: 7.5 * ts, weight: .heavy, design: .monospaced, color: tint, ctx)
        let size = r.measure(in: CGSize(width: 300, height: 60))
        let rect = CGRect(
            x: c.x + half.width * 0.45,
            y: below ? c.y + half.height * 0.35 : c.y - half.height * 0.35 - size.height - 2,
            width: size.width + 7,
            height: size.height + 2
        )
        let pill = Path(roundedRect: rect, cornerRadius: rect.height / 2)
        ctx.fill(pill, with: .color(alert ? Color(red: 1, green: 0.93, blue: 0.93) : Color(red: 0.89, green: 0.97, blue: 0.95)))
        ctx.stroke(pill, with: .color(tint.opacity(0.35)), lineWidth: 0.8)
        ctx.draw(r, at: CGPoint(x: rect.midX, y: rect.midY))
    }

    private func drawLabel(_ ctx: GraphicsContext, _ node: BlueprintNode) {
        guard BlueprintGraphService.labelWorldSize(node) != .zero else { return }
        let c = camera.screen(node.position)
        let half = CGSize(width: node.schematicSize.width / 2 * k, height: node.schematicSize.height / 2 * k)
        let r = resolved(node.displayTag, size: 9 * ts, weight: .bold, design: .monospaced, color: BVTheme.textSecondary, ctx)
        let size = r.measure(in: CGSize(width: 400, height: 60))
        let w = size.width + 8, h = size.height + 3
        let rect: CGRect
        switch node.labelSide {
        case .below: rect = CGRect(x: c.x - w / 2, y: c.y + half.height + 2, width: w, height: h)
        case .above: rect = CGRect(x: c.x - w / 2, y: c.y - half.height - 2 - h, width: w, height: h)
        case .trailing: rect = CGRect(x: c.x + half.width + 3, y: c.y - h / 2, width: w, height: h)
        }
        let pill = Path(roundedRect: rect, cornerRadius: h / 2)
        ctx.fill(pill, with: .color(Color.white.opacity(0.92)))
        ctx.stroke(pill, with: .color(Color.black.opacity(0.07)), lineWidth: 0.7)
        ctx.draw(r, at: CGPoint(x: rect.midX, y: rect.midY))
    }

    // MARK: Reactors

    private func reactorHandles(_ id: UUID) -> Set<String> {
        var out: Set<String> = []
        for c in graph.connections {
            if c.sourceDeviceId == id { out.insert(c.sourceHandle) }
            if c.targetDeviceId == id { out.insert(c.targetHandle) }
        }
        return out
    }

    private func drawReactor(_ ctx: GraphicsContext, _ node: BlueprintNode) {
        let o = camera.screen(node.position)
        func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: o.x + x * s, y: o.y + y * s) }
        func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
            CGRect(x: o.x + x * s, y: o.y + y * s, width: w * s, height: h * s)
        }
        let ov = overviews[node.id]
        let alert = ov?.hasAlert == true
        let selected = node.id == selectedId
        let mixing = (ov?.rotorRpm ?? 0) > 0
        let aerating = (ov?.aeratorPercent ?? 0) > 0

        if selected {
            let halo = Path(roundedRect: box(-70, -74, 140, 154), cornerRadius: 28 * s, style: .continuous)
            ctx.fill(halo, with: .color(BVTheme.accent.opacity(0.12)))
        }
        // Nozzles where pipes are connected, from the shell wall out to the pipe.
        for handle in reactorHandles(node.id) {
            let a = node.portAnchor(handle: handle, isSource: true)
            let end = pt(a.offset.x, a.offset.y)
            let n = a.side.unitNormal
            var nozzle = Path()
            nozzle.move(to: CGPoint(x: end.x - n.dx * 12 * s, y: end.y - n.dy * 15 * s))
            nozzle.addLine(to: end)
            ctx.stroke(nozzle, with: .color(Self.steel), style: StrokeStyle(lineWidth: pipeWidth(.water) + 2.6, lineCap: .butt))
        }
        // Jacket around the lower part of the shell, orange while it runs.
        let jacket = Path(roundedRect: box(-69, -22, 138, 99), cornerRadius: 27 * s, style: .continuous)
        ctx.stroke(jacket, with: .color(ov?.jacketOn == true ? PlantBlueprintMiniMapView.pipeColor(for: .thermal) : Self.steel.opacity(0.35)),
                   lineWidth: max(1.6, 4.2 * s))
        let shell = box(-63, -64, 126, 140)
        let shellPath = Path(roundedRect: shell, cornerRadius: 22 * s, style: .continuous)
        ctx.fill(shellPath, with: .linearGradient(
            Gradient(colors: [.white, Color(red: 0.935, green: 0.95, blue: 0.965)]),
            startPoint: CGPoint(x: shell.minX, y: shell.midY),
            endPoint: CGPoint(x: shell.maxX, y: shell.midY)
        ))
        // Head space on top carries the tag and name; the liquid stays below it.
        let headerBottom = o.y - 8 * s
        let inner = shell.insetBy(dx: 3 * s, dy: 3 * s)
        let tank = CGRect(x: inner.minX, y: headerBottom, width: inner.width, height: inner.maxY - headerBottom)
        if let pct = ov?.waterLevelPercent {
            drawLiquid(ctx, clip: inner, region: tank, level: CGFloat(max(0, min(100, pct))) / 100,
                       mixing: mixing, aerating: aerating, centerX: o.x)
        }
        // Agitator: motor on the lid, shaft, impeller that flexes while it turns.
        var shaft = Path()
        shaft.move(to: CGPoint(x: o.x, y: headerBottom))
        shaft.addLine(to: pt(0, 42))
        ctx.stroke(shaft, with: .color(Color.black.opacity(mixing ? 0.28 : 0.15)), style: StrokeStyle(lineWidth: max(1, 2 * s), lineCap: .round))
        let bladeW = (mixing ? 8 + 20 * abs(CGFloat(cos(time * 7))) : 26) * s
        ctx.fill(Path(roundedRect: CGRect(x: o.x - bladeW / 2, y: o.y + 39.5 * s, width: bladeW, height: 5 * s), cornerRadius: 2 * s),
                 with: .color(Color.black.opacity(mixing ? 0.32 : 0.17)))
        ctx.fill(Path(roundedRect: box(-13, -77, 26, 12), cornerRadius: 3 * s),
                 with: .color(mixing ? BVTheme.accent : Color(red: 0.30, green: 0.34, blue: 0.40)))
        var rim = Path()
        rim.move(to: CGPoint(x: inner.minX + 6 * s, y: headerBottom))
        rim.addLine(to: CGPoint(x: inner.maxX - 6 * s, y: headerBottom))
        ctx.stroke(rim, with: .color(Color.black.opacity(0.06)), lineWidth: 1)
        let outline: Color = alert ? BVTheme.danger : (selected ? BVTheme.accent : Color(red: 0.24, green: 0.28, blue: 0.34))
        ctx.stroke(shellPath, with: .color(outline), lineWidth: (selected || alert) ? max(2, 3 * s) : max(1.4, 2.2 * s))
        drawReactorText(ctx, node, ov: ov, shell: shell, tank: tank, center: o, alert: alert)
    }

    /// Liquid filling `region` from the bottom, clipped to the rounded inside of the shell.
    private func drawLiquid(_ ctx: GraphicsContext, clip inner: CGRect, region: CGRect, level: CGFloat, mixing: Bool, aerating: Bool, centerX: CGFloat) {
        var tank = ctx
        tank.clip(to: Path(roundedRect: inner, cornerRadius: 19 * s, style: .continuous))
        let top = region.maxY - region.height * level
        let amp = (mixing ? 2.0 : 0.8) * s
        let phase = mixing ? time * 3.2 : 0
        var surface = Path()
        var x = region.minX
        surface.move(to: CGPoint(x: x, y: top + CGFloat(sin(phase)) * amp))
        while x < region.maxX {
            x = min(region.maxX, x + 3)
            surface.addLine(to: CGPoint(x: x, y: top + CGFloat(sin(Double((x - region.minX) / (13 * s)) + phase)) * amp))
        }
        var body = surface
        body.addLine(to: CGPoint(x: region.maxX, y: region.maxY))
        body.addLine(to: CGPoint(x: region.minX, y: region.maxY))
        body.closeSubpath()
        tank.fill(body, with: .linearGradient(
            Gradient(colors: [Color(red: 0.16, green: 0.60, blue: 0.95).opacity(0.26), Color(red: 0.08, green: 0.46, blue: 0.85).opacity(0.48)]),
            startPoint: CGPoint(x: 0, y: top),
            endPoint: CGPoint(x: 0, y: region.maxY)
        ))
        tank.stroke(surface, with: .color(Color(red: 0.10, green: 0.52, blue: 0.89).opacity(0.7)), lineWidth: max(1, 1.6 * s))
        guard aerating else { return }
        let travel = Double(region.maxY - top - 6 * s)
        guard travel > 4 else { return }
        for i in 0..<6 {
            let d = (time * 22 * Double(s) + Double(i) * travel / 6).truncatingRemainder(dividingBy: travel)
            let bx = centerX + (CGFloat(i) - 2.5) * 12 * s + CGFloat(sin(time * 2 + Double(i))) * 2 * s
            let by = region.maxY - 5 * s - CGFloat(d)
            let br = max(1.2, 2.2 * s)
            tank.fill(Path(ellipseIn: CGRect(x: bx - br, y: by - br, width: br * 2, height: br * 2)), with: .color(.white.opacity(0.85)))
        }
    }

    /// Tag and name in the head space; level riding on the liquid; temperature and pH at the bottom.
    private func drawReactorText(_ ctx: GraphicsContext, _ node: BlueprintNode, ov: DeviceOverview?, shell: CGRect, tank: CGRect, center o: CGPoint, alert: Bool) {
        let pad = max(4, 7 * s)
        let dot = max(2.6, 4 * s)
        // The tag shrinks before it gets cut: it is how people find the reactor.
        // Small tiles drop the status dot (the outline turns red on alarms anyway).
        let showDot = s >= 0.5
        let tagRoom = shell.width - pad * 2 - 8 - (showDot ? pad + dot * 2 : 0)
        var tagSize = 11 * ts
        let natural = resolved(node.displayTag, size: tagSize, weight: .heavy, design: .monospaced, color: BVTheme.text, ctx)
            .measure(in: CGSize(width: 2000, height: 200)).width
        if natural > tagRoom { tagSize = max(7, tagSize * tagRoom / natural) }
        let tag = fitted(node.displayTag, size: tagSize, weight: .heavy, design: .monospaced, color: BVTheme.text, width: tagRoom, ctx)
        let tagBox = tag.measure(in: CGSize(width: 400, height: 60))
        let tagRect = CGRect(x: shell.minX + pad, y: shell.minY + pad, width: tagBox.width + 8, height: tagBox.height + 3)
        ctx.fill(Path(roundedRect: tagRect, cornerRadius: 4), with: .color(Color.white.opacity(0.95)))
        ctx.draw(tag, at: CGPoint(x: tagRect.midX, y: tagRect.midY))
        if showDot {
            ctx.fill(Path(ellipseIn: CGRect(x: shell.maxX - pad - dot * 2, y: tagRect.midY - dot, width: dot * 2, height: dot * 2)),
                     with: .color(alert ? BVTheme.danger : BVTheme.accent))
        }
        if s >= 0.5, !node.serviceTitle.isEmpty, node.serviceTitle.uppercased() != node.displayTag.uppercased() {
            let name = fitted(node.serviceTitle, size: 9 * ts, weight: .semibold, color: BVTheme.textSecondary, width: shell.width - pad * 2, ctx)
            if tagRect.maxY + 1 + name.measure(in: CGSize(width: 400, height: 60)).height <= tank.minY + 2 {
                ctx.draw(name, at: CGPoint(x: shell.minX + pad + 1, y: tagRect.maxY + 1), anchor: .topLeading)
            }
        }

        var bottomLimit = tank.maxY - 2
        var parts: [String] = []
        if let t = ov?.temperature { parts.append(String(format: "%.1f°", t)) }
        if let p = ov?.ph { parts.append(String(format: "pH %.1f", p)) }
        if !parts.isEmpty, s >= 0.36 {
            // Temperature alone when both don't fit.
            let room = shell.width - pad * 2 - 10
            let both = resolved(parts.joined(separator: "  "), size: 7.8 * ts, weight: .semibold, color: BVTheme.text, ctx)
            let line = both.measure(in: CGSize(width: 2000, height: 200)).width <= room ? parts.joined(separator: "  ") : parts[0]
            let m = fitted(line, size: 7.8 * ts, weight: .semibold, color: BVTheme.text, width: room, ctx)
            let ms = m.measure(in: CGSize(width: 400, height: 60))
            let pill = CGRect(x: o.x - ms.width / 2 - 5, y: shell.maxY - pad - ms.height - 3, width: ms.width + 10, height: ms.height + 3)
            ctx.fill(Path(roundedRect: pill, cornerRadius: pill.height / 2), with: .color(Color.white.opacity(0.92)))
            ctx.draw(m, at: CGPoint(x: pill.midX, y: pill.midY))
            bottomLimit = pill.minY - 2
        }

        let reading = ov?.waterLevelPercent.map { "\(Int($0.rounded()))%" } ?? ov?.tmpKpa.map { String(format: "%.0f kPa", $0) }
        guard let reading else { return }
        let r = resolved(reading, size: 12 * ts, weight: .heavy, design: .rounded, color: Color(red: 0.04, green: 0.33, blue: 0.66), ctx)
        let rs = r.measure(in: CGSize(width: 400, height: 60))
        let h = rs.height + 3
        var y = tank.midY
        if let pct = ov?.waterLevelPercent {
            y = tank.maxY - tank.height * CGFloat(max(0, min(100, pct))) / 100
        }
        y = min(max(y, tank.minY + h / 2 + 1), bottomLimit - h / 2)
        let pill = CGRect(x: shell.minX + pad, y: y - h / 2, width: rs.width + 9, height: h)
        ctx.fill(Path(roundedRect: pill, cornerRadius: h / 2), with: .color(Color.white.opacity(0.9)))
        ctx.stroke(Path(roundedRect: pill, cornerRadius: h / 2), with: .color(Color(red: 0.10, green: 0.52, blue: 0.89).opacity(0.35)), lineWidth: 0.8)
        ctx.draw(r, at: CGPoint(x: pill.midX, y: pill.midY))
    }
}
