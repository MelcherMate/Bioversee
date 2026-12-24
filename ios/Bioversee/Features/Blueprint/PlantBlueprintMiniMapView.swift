import SwiftUI

/// Read-only interactive Plant Blueprint Mini-Map for iOS & iPadOS.
/// Displays reactor fill levels, inline valve % alignments, pump states, and
/// animated directional pipe flows across water, air, jacket, and dosing lines.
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
    @State private var selectedNode: BlueprintNode?

    // Pan & pinch-to-zoom state
    @State private var zoom: CGFloat = 1.0
    @State private var committedZoom: CGFloat = 1.0
    @State private var pan: CGSize = .zero
    @State private var committedPan: CGSize = .zero

    private var accessibleById: [UUID: AccessibleDevice] {
        Dictionary(uniqueKeysWithValues: accessibleDevices.map { ($0.id, $0) })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            topToolbar

            ZStack(alignment: .bottom) {
                canvasViewport

                if let selectedNode {
                    nodeInspectorCard(selectedNode)
                        .padding(12)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
        }
        .background(BVTheme.card)
        .clipShape(
            RoundedRectangle(
                cornerRadius: isFullScreenModal ? 0 : BVTheme.radiusLG,
                style: .continuous
            )
        )
        .overlay {
            if !isFullScreenModal {
                RoundedRectangle(cornerRadius: BVTheme.radiusLG, style: .continuous)
                    .stroke(BVTheme.line, lineWidth: 1)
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

    // MARK: - Header & Legend

    private var topToolbar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "point.3.connected.trianglepath.dotted")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(BVTheme.accent)

                VStack(alignment: .leading, spacing: 1) {
                    Text("\(plantName) · Blueprint")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(BVTheme.text)
                        .lineLimit(1)

                    if let graph {
                        let summary = graph.valveSummary
                        Text(
                            "\(graph.connections.count) lines · \(Self.formatValveSummary(summary)) · Read-only"
                        )
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(BVTheme.textSecondary)
                        .lineLimit(1)
                    } else {
                        Text("Read-only valve alignment & live pipe flow map")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(BVTheme.textSecondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 6)

                Button {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) {
                        resetCamera()
                    }
                } label: {
                    Image(systemName: "scope")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BVTheme.textSecondary)
                        .frame(width: 30, height: 30)
                        .background(BVTheme.fill, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Reset zoom")

                if let onRequestExpand, !isFullScreenModal {
                    Button {
                        onRequestExpand()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.up.left.and.arrow.down.right")
                                .font(.system(size: 11, weight: .bold))
                            Text("Expand")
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

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    legendDot(color: Self.pipeColor(for: .water), label: "Process")
                    legendDot(color: Self.pipeColor(for: .air), label: "Air")
                    legendDot(color: Self.pipeColor(for: .thermal), label: "Jacket")
                    legendDot(color: Self.pipeColor(for: .dose), label: "Dosing")
                    legendDot(color: BVTheme.danger, label: "Closed Valve / Stop")
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(BVTheme.card)
        .overlay(alignment: .bottom) {
            Rectangle().fill(BVTheme.line).frame(height: 1)
        }
    }

    private func legendDot(color: Color, label: String) -> some View {
        HStack(spacing: 5) {
            Capsule()
                .fill(color)
                .frame(width: 12, height: 4)
            Text(label)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(BVTheme.textSecondary)
        }
    }

    // MARK: - Interactive Schematic Viewport

    @ViewBuilder
    private var canvasViewport: some View {
        if loading && graph == nil {
            ProgressView()
                .tint(BVTheme.accent)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .frame(minHeight: 260)
        } else if let graph, !graph.nodes.isEmpty {
            GeometryReader { geo in
                let fitted = Self.computeWorldTransform(
                    nodes: graph.nodes,
                    viewport: geo.size
                )
                let edgeStates = graph.evaluateEdgeFlows(overviews: overviews)

                TimelineView(.animation(minimumInterval: 1.0 / 24.0)) { timeline in
                    let phaseSeconds = timeline.date.timeIntervalSinceReferenceDate

                    ZStack {
                        BlueprintGridBackground()
                            .contentShape(Rectangle())
                            .onTapGesture {
                                withAnimation(.easeOut(duration: 0.18)) {
                                    selectedNode = nil
                                }
                            }

                        // Pipe layer
                        Canvas { ctx, _ in
                            drawPipes(
                                context: &ctx,
                                graph: graph,
                                edgeStates: edgeStates,
                                transform: fitted,
                                phaseSeconds: phaseSeconds
                            )
                        }
                        .allowsHitTesting(false)

                        // Interactive equipment & reactor nodes
                        ForEach(graph.nodes) { node in
                            let pt = transformPoint(node.position, base: fitted)
                            nodeView(for: node, scale: min(1.25, max(0.72, fitted.scale * zoom)))
                                .position(pt)
                                .onTapGesture {
                                    withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                                        selectedNode = (selectedNode?.id == node.id) ? nil : node
                                    }
                                }
                        }
                    }
                    .gesture(panAndZoomGesture)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .frame(minHeight: isFullScreenModal ? 420 : 300)
            .background(Color(red: 0.965, green: 0.973, blue: 0.982))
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
            .frame(maxWidth: .infinity, minHeight: 220)
            .padding(20)
        }
    }

    private var panAndZoomGesture: some Gesture {
        SimultaneousGesture(
            DragGesture(minimumDistance: 6)
                .onChanged { value in
                    pan = CGSize(
                        width: committedPan.width + value.translation.width,
                        height: committedPan.height + value.translation.height
                    )
                }
                .onEnded { _ in
                    committedPan = pan
                },
            MagnificationGesture()
                .onChanged { scale in
                    zoom = min(3.2, max(0.55, committedZoom * scale))
                }
                .onEnded { _ in
                    committedZoom = zoom
                }
        )
    }

    private func resetCamera() {
        zoom = 1.0
        committedZoom = 1.0
        pan = .zero
        committedPan = .zero
    }

    // MARK: - World -> Screen Coordinate Mapping & Orthogonal Pipe Drawing

    private struct WorldTransform {
        let centerWorld: CGPoint
        let viewportCenter: CGPoint
        let scale: CGFloat
    }

    private static func computeWorldTransform(
        nodes: [BlueprintNode],
        viewport: CGSize
    ) -> WorldTransform {
        guard !nodes.isEmpty, viewport.width > 10, viewport.height > 10 else {
            return WorldTransform(centerWorld: .zero, viewportCenter: .zero, scale: 1)
        }
        var minX = CGFloat.greatestFiniteMagnitude
        var maxX = -CGFloat.greatestFiniteMagnitude
        var minY = CGFloat.greatestFiniteMagnitude
        var maxY = -CGFloat.greatestFiniteMagnitude

        for node in nodes {
            let padX: CGFloat = node.isReactorOrUnit ? 110 : 65
            let padY: CGFloat = node.isReactorOrUnit ? 85 : 55
            minX = min(minX, node.position.x - padX)
            maxX = max(maxX, node.position.x + padX)
            minY = min(minY, node.position.y - padY)
            maxY = max(maxY, node.position.y + padY)
        }

        let spanW = max(240, maxX - minX)
        let spanH = max(180, maxY - minY)
        let margin: CGFloat = 26
        let availW = max(80, viewport.width - margin * 2)
        let availH = max(80, viewport.height - margin * 2)
        let scale = min(1.15, min(availW / spanW, availH / spanH))

        return WorldTransform(
            centerWorld: CGPoint(x: (minX + maxX) / 2, y: (minY + maxY) / 2),
            viewportCenter: CGPoint(x: viewport.width / 2, y: viewport.height / 2),
            scale: scale
        )
    }

    private func transformPoint(_ world: CGPoint, base: WorldTransform) -> CGPoint {
        let effectiveScale = base.scale * zoom
        let dx = (world.x - base.centerWorld.x) * effectiveScale
        let dy = (world.y - base.centerWorld.y) * effectiveScale
        return CGPoint(
            x: base.viewportCenter.x + dx + pan.width,
            y: base.viewportCenter.y + dy + pan.height
        )
    }

    private func drawPipes(
        context: inout GraphicsContext,
        graph: PlantBlueprintGraph,
        edgeStates: [UUID: BlueprintFlowState],
        transform: WorldTransform,
        phaseSeconds: TimeInterval
    ) {
        let nodeById = Dictionary(uniqueKeysWithValues: graph.nodes.map { ($0.id, $0) })

        for conn in graph.connections {
            guard let srcNode = nodeById[conn.sourceDeviceId],
                  let dstNode = nodeById[conn.targetDeviceId]
            else { continue }

            let p0 = anchorPoint(
                for: srcNode,
                handle: conn.sourceHandle,
                isSource: true,
                transform: transform
            )
            let p1 = anchorPoint(
                for: dstNode,
                handle: conn.targetHandle,
                isSource: false,
                transform: transform
            )

            let path = Self.orthogonalRoundedPath(from: p0, to: p1)
            let state = edgeStates[conn.id] ?? .idle
            let mediumColor = Self.pipeColor(for: conn.medium)
            let pipeWidth: CGFloat = conn.medium == .dose ? 3.2 : (conn.medium == .air ? 4.2 : 5.4)

            // Outer stainless pipe casing
            context.stroke(
                path,
                with: .color(
                    state == .blocked
                        ? BVTheme.danger.opacity(0.32)
                        : Color(red: 0.56, green: 0.61, blue: 0.68).opacity(0.55)
                ),
                style: StrokeStyle(lineWidth: pipeWidth + 2.2, lineCap: .round, lineJoin: .round)
            )

            // Inner fluid core
            let coreOpacity: Double = {
                switch state {
                case .flowing: return 0.92
                case .idle: return 0.30
                case .blocked: return 0.18
                }
            }()
            context.stroke(
                path,
                with: .color(state == .blocked ? BVTheme.danger.opacity(0.45) : mediumColor.opacity(coreOpacity)),
                style: StrokeStyle(
                    lineWidth: pipeWidth,
                    lineCap: .round,
                    lineJoin: .round,
                    dash: state == .blocked ? [4, 5] : []
                )
            )

            // Animated live directional flow dashes
            if state == .flowing {
                let cycle: CGFloat = 22
                let dashPhase = -CGFloat((phaseSeconds * 34.0).truncatingRemainder(dividingBy: Double(cycle)))
                context.stroke(
                    path,
                    with: .color(Color.white.opacity(0.88)),
                    style: StrokeStyle(
                        lineWidth: max(1.8, pipeWidth * 0.45),
                        lineCap: .round,
                        lineJoin: .round,
                        dash: [7, 15],
                        dashPhase: dashPhase
                    )
                )
            }
        }
    }

    private func anchorPoint(
        for node: BlueprintNode,
        handle: String,
        isSource: Bool,
        transform: WorldTransform
    ) -> CGPoint {
        let center = transformPoint(node.position, base: transform)
        let s = min(1.25, max(0.72, transform.scale * zoom))
        let halfW: CGFloat = (node.isReactorOrUnit ? 56 : 26) * s
        let halfH: CGFloat = (node.isReactorOrUnit ? 38 : 20) * s
        let h = handle.lowercased()

        if h.contains("top") || h.contains("dose") || h.contains("acid") || h.contains("base") {
            return CGPoint(x: center.x, y: center.y - halfH)
        }
        if h.contains("bottom") || h.contains("drain") || h.contains("air") {
            return CGPoint(x: center.x, y: center.y + halfH * 0.65)
        }
        if h.contains("left") || (!isSource && !h.contains("right")) {
            return CGPoint(x: center.x - halfW, y: center.y)
        }
        return CGPoint(x: center.x + halfW, y: center.y)
    }

    private static func orthogonalRoundedPath(from p0: CGPoint, to p1: CGPoint) -> Path {
        var path = Path()
        path.move(to: p0)

        let dx = p1.x - p0.x
        let dy = p1.y - p0.y
        if abs(dy) < 6 || abs(dx) < 6 {
            path.addLine(to: p1)
            return path
        }

        let midX = p0.x + dx * 0.5
        let corner = min(14, abs(dx) * 0.25, abs(dy) * 0.35)
        let dirX: CGFloat = dx >= 0 ? 1 : -1
        let dirY: CGFloat = dy >= 0 ? 1 : -1

        if corner > 2 && dx > 16 {
            path.addLine(to: CGPoint(x: midX - dirX * corner, y: p0.y))
            path.addQuadCurve(
                to: CGPoint(x: midX, y: p0.y + dirY * corner),
                control: CGPoint(x: midX, y: p0.y)
            )
            path.addLine(to: CGPoint(x: midX, y: p1.y - dirY * corner))
            path.addQuadCurve(
                to: CGPoint(x: midX + dirX * corner, y: p1.y),
                control: CGPoint(x: midX, y: p1.y)
            )
            path.addLine(to: p1)
        } else {
            // Loop-around step when routing right-to-left
            let stub: CGFloat = 18
            let midY = (p0.y + p1.y) / 2
            path.addLine(to: CGPoint(x: p0.x + stub, y: p0.y))
            path.addLine(to: CGPoint(x: p0.x + stub, y: midY))
            path.addLine(to: CGPoint(x: p1.x - stub, y: midY))
            path.addLine(to: CGPoint(x: p1.x - stub, y: p1.y))
            path.addLine(to: p1)
        }
        return path
    }

    private static func pipeColor(for medium: BlueprintPipeMedium) -> Color {
        switch medium {
        case .water:
            return Color(red: 0.11, green: 0.52, blue: 0.88)
        case .permeate:
            return Color(red: 0.05, green: 0.64, blue: 0.58)
        case .air:
            return Color(red: 0.36, green: 0.69, blue: 0.91)
        case .thermal:
            return Color(red: 0.92, green: 0.44, blue: 0.18)
        case .dose:
            return Color(red: 0.58, green: 0.35, blue: 0.86)
        }
    }

    // MARK: - Node Views (Reactors vs Inline Valves/Pumps/Junctions)

    @ViewBuilder
    private func nodeView(for node: BlueprintNode, scale: CGFloat) -> some View {
        let isSelected = selectedNode?.id == node.id
        if node.isReactorOrUnit {
            reactorNodeTile(node: node, isSelected: isSelected)
                .scaleEffect(scale)
        } else if node.fittingKind?.isJunction == true && node.fittingKind != .reducer {
            junctionNodeDot(node: node, isSelected: isSelected)
                .scaleEffect(scale)
        } else {
            inlineFittingPill(node: node, isSelected: isSelected)
                .scaleEffect(scale)
        }
    }

    private func reactorNodeTile(node: BlueprintNode, isSelected: Bool) -> some View {
        let ov = overviews[node.id]
        let hasAlert = ov?.hasAlert == true
        let fillFraction = max(0, min(1, (ov?.waterLevelPercent ?? 0) / 100.0))

        return VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 4) {
                Text(node.tag)
                    .font(.system(size: 10, weight: .heavy, design: .monospaced))
                    .foregroundStyle(BVTheme.text)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1.5)
                    .background(BVTheme.fill)
                    .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))

                Spacer(minLength: 2)

                if hasAlert {
                    Circle()
                        .fill(BVTheme.danger)
                        .frame(width: 7, height: 7)
                } else if ov != nil {
                    Circle()
                        .fill(BVTheme.accent)
                        .frame(width: 6, height: 6)
                }
            }

            Text(node.serviceTitle)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(BVTheme.text)
                .lineLimit(1)

            if let ov {
                HStack(spacing: 6) {
                    if let t = ov.temperature {
                        Text(String(format: "%.1f°", t))
                            .font(.system(size: 9.5, weight: .bold).monospacedDigit())
                            .foregroundStyle(BVTheme.textSecondary)
                    }
                    if let p = ov.ph {
                        Text(String(format: "pH %.1f", p))
                            .font(.system(size: 9.5, weight: .bold).monospacedDigit())
                            .foregroundStyle(BVTheme.textSecondary)
                    }
                }
            }

            // Mini liquid level gauge
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(BVTheme.fill)
                    Capsule()
                        .fill(Color(red: 0.11, green: 0.52, blue: 0.88).opacity(0.82))
                        .frame(width: geo.size.width * fillFraction)
                }
            }
            .frame(height: 5)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 8)
        .frame(width: 116)
        .background(BVTheme.card)
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .stroke(
                    hasAlert
                        ? BVTheme.danger
                        : (isSelected ? BVTheme.accent : BVTheme.text.opacity(0.22)),
                    lineWidth: isSelected || hasAlert ? 2 : 1
                )
        )
        .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
    }

    private func inlineFittingPill(node: BlueprintNode, isSelected: Bool) -> some View {
        let blocked = node.blocksFlow
        let kind = node.fittingKind ?? .valve
        let badge = node.alignmentBadgeText

        return VStack(spacing: 2) {
            HStack(spacing: 4) {
                Image(systemName: kind.systemImage)
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(blocked ? BVTheme.danger : BVTheme.accent)

                if let badge {
                    Text(badge)
                        .font(.system(size: 9.5, weight: .heavy, design: .monospaced))
                        .foregroundStyle(blocked ? BVTheme.danger : BVTheme.text)
                }
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 5)
            .background(blocked ? Color(red: 1.0, green: 0.94, blue: 0.94) : BVTheme.card)
            .overlay(
                Capsule()
                    .stroke(
                        blocked
                            ? BVTheme.danger
                            : (isSelected ? BVTheme.accent : BVTheme.text.opacity(0.25)),
                        lineWidth: isSelected || blocked ? 1.8 : 1
                    )
            )
            .clipShape(Capsule())
            .shadow(color: .black.opacity(0.06), radius: 4, y: 1)

            Text(node.tag)
                .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                .foregroundStyle(BVTheme.textSecondary)
                .lineLimit(1)
        }
    }

    private func junctionNodeDot(node: BlueprintNode, isSelected: Bool) -> some View {
        ZStack {
            Circle()
                .fill(BVTheme.card)
                .frame(width: 18, height: 18)
            Circle()
                .stroke(
                    isSelected ? BVTheme.accent : Color(red: 0.45, green: 0.50, blue: 0.57),
                    lineWidth: isSelected ? 2.5 : 1.5
                )
                .frame(width: 18, height: 18)
            Circle()
                .fill(Color(red: 0.11, green: 0.52, blue: 0.88))
                .frame(width: 6, height: 6)
        }
    }

    // MARK: - Bottom Alignment & Unit Inspector Card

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
                        selectedNode = nil
                    }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(BVTheme.textSecondary)
                        .frame(width: 24, height: 24)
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
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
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
                            RoundedRectangle(cornerRadius: 9, style: .continuous)
                                .stroke(BVTheme.line, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(13)
        .background(.ultraThinMaterial)
        .background(BVTheme.card.opacity(0.92))
        .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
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
                ? "Drive active and energizing connected manifold (\(connCount) pipes)."
                : "Drive stopped — downstream flow paused (\(connCount) pipes)."
        default:
            let spec = node.specSummary.map { " · \($0)" } ?? ""
            return "Read-only inline alignment (\(connCount) connected pipes\(spec))."
        }
    }

    private func loadGraph(silent: Bool) async {
        if !silent { loading = true }
        do {
            let fetched = try await BlueprintGraphService.fetchPlantGraph(plantId: plantId)
            graph = fetched
            if let sel = selectedNode,
               let refreshed = fetched.nodes.first(where: { $0.id == sel.id })
            {
                selectedNode = refreshed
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
            return "\(summary.openCount) valves open, \(summary.closedCount) shut"
        }
        return "\(summary.openCount) valves open"
    }
}

private struct BlueprintGridBackground: View {
    var body: some View {
        Canvas { ctx, size in
            let step: CGFloat = 24
            var dotPath = Path()
            var x: CGFloat = 12
            while x < size.width {
                var y: CGFloat = 12
                while y < size.height {
                    dotPath.addEllipse(in: CGRect(x: x - 0.9, y: y - 0.9, width: 1.8, height: 1.8))
                    y += step
                }
                x += step
            }
            ctx.fill(dotPath, with: .color(Color.black.opacity(0.08)))
        }
    }
}
