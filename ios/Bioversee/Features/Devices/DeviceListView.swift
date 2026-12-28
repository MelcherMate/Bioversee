import SwiftUI

enum DeviceNavDestination: Hashable {
    case controls(AccessibleDevice)
    case loopCheck(AccessibleDevice)
}

struct DeviceListView: View {
    enum SurfaceMode: String, CaseIterable, Identifiable {
        case units = "Units"
        case blueprint = "Blueprint"

        var id: String { rawValue }
    }

    @EnvironmentObject private var devicesStore: DeviceStore
    @EnvironmentObject private var deepLinkRouter: DeepLinkRouter
    @EnvironmentObject private var liveActivities: LiveActivityManager

    @State private var path: [DeviceNavDestination] = []
    @State private var selectedPlantId: UUID?
    @State private var surfaceMode: SurfaceMode = Self.initialSurfaceMode
    @State private var showScanner = false
    @State private var showFullScreenBlueprint = Self.opensFullScreenBlueprint
    @State private var devicePendingRemoval: AccessibleDevice?
    @State private var removing = false
    @State private var deepLinkErrorToast: String?
    @Environment(\.tabBarClearance) private var tabBarClearance

    private static var initialSurfaceMode: SurfaceMode {
        #if DEBUG
        if BlueprintDemo.isEnabled { return BlueprintDemo.opensUnits ? .units : .blueprint }
        #endif
        return .units
    }

    private static var opensFullScreenBlueprint: Bool {
        #if DEBUG
        return BlueprintDemo.opensFullScreen
        #else
        return false
        #endif
    }

    private var allDevices: [AccessibleDevice] { devicesStore.devices }

    private var plants: [(id: UUID, name: String)] {
        var seen: [UUID: String] = [:]
        for dev in allDevices {
            if let pid = dev.plantId {
                seen[pid] = dev.plantName ?? "Plant"
            }
        }
        return seen
            .map { (id: $0.key, name: $0.value) }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    private var activeBlueprintPlant: (id: UUID, name: String)? {
        if let selectedPlantId,
           let match = plants.first(where: { $0.id == selectedPlantId })
        {
            return match
        }
        return plants.first
    }

    private var devices: [AccessibleDevice] {
        guard let selectedPlantId else { return allDevices }
        return allDevices.filter { $0.plantId == selectedPlantId }
    }

    private var loading: Bool { devicesStore.loading }
    private var errorMessage: String? { devicesStore.errorMessage ?? deepLinkErrorToast ?? liveActivities.lastErrorMessage }

    var body: some View {
        NavigationStack(path: $path) {
            ZStack {
                BVTheme.surface.ignoresSafeArea()

                VStack(spacing: 0) {
                    header

                    if plants.count > 1 || surfaceMode == .blueprint {
                        plantFilterStrip
                    }

                    Group {
                        if loading && allDevices.isEmpty {
                            ProgressView()
                                .tint(BVTheme.accent)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        } else if allDevices.isEmpty {
                            BVEmptyState(
                                title: "No devices yet",
                                systemImage: "cpu",
                                message: "Create a device on the web app, or accept a share invite from Inbox."
                            )
                        } else if surfaceMode == .blueprint, let bpPlant = activeBlueprintPlant {
                            PlantBlueprintMiniMapView(
                                plantId: bpPlant.id,
                                plantName: bpPlant.name,
                                accessibleDevices: allDevices.filter { $0.plantId == bpPlant.id },
                                overviews: devicesStore.overviews,
                                isFullScreenModal: false,
                                onOpenControls: { dev in
                                    path.append(.controls(dev))
                                },
                                onOpenLoopCheck: { dev in
                                    path.append(.loopCheck(dev))
                                },
                                onRequestExpand: {
                                    showFullScreenBlueprint = true
                                }
                            )
                            .padding(.horizontal, 16)
                            // The tab view's safe-area padding doesn't reach a non-scrolling view
                            // inside this NavigationStack, so the card keeps the bar's room itself.
                            .padding(.bottom, tabBarClearance)
                        } else {
                            List {
                                if let bpPlant = activeBlueprintPlant {
                                    blueprintMiniBanner(plant: bpPlant)
                                        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 6, trailing: 16))
                                        .listRowSeparator(.hidden)
                                        .listRowBackground(Color.clear)
                                }

                                ForEach(devices) { device in
                                    let isPinned = liveActivities.isPinned(device.id)
                                    Button {
                                        path.append(.controls(device))
                                    } label: {
                                        DeviceCard(
                                            device: device,
                                            overview: devicesStore.overviews[device.id],
                                            isLivePinned: isPinned
                                        )
                                    }
                                    .buttonStyle(.plain)
                                    .listRowInsets(EdgeInsets(top: 5, leading: 16, bottom: 5, trailing: 16))
                                    .listRowSeparator(.hidden)
                                    .listRowBackground(Color.clear)
                                    .swipeActions(edge: .leading, allowsFullSwipe: false) {
                                        if device.type == .bioreactor || device.type == .membraneBioreactor {
                                            Button {
                                                Task {
                                                    await liveActivities.togglePin(
                                                        device: device,
                                                        overview: devicesStore.overviews[device.id]
                                                    )
                                                }
                                            } label: {
                                                Label(
                                                    isPinned ? "Unpin Live" : "Lock Screen",
                                                    systemImage: isPinned ? "pin.slash.fill" : "iphone.radiowaves.left.and.right"
                                                )
                                            }
                                            .tint(BVTheme.accent)
                                        }

                                        Button {
                                            path.append(.loopCheck(device))
                                        } label: {
                                            Label("Loop Check", systemImage: "cable.connector")
                                        }
                                        .tint(.indigo)
                                    }
                                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                        Button(role: .destructive) {
                                            devicePendingRemoval = device
                                        } label: {
                                            Label("Delete", systemImage: "trash")
                                        }
                                    }
                                }
                            }
                            .listStyle(.plain)
                            .scrollContentBackground(.hidden)
                            .padding(.bottom, 12)
                            .refreshable { await devicesStore.refresh(silent: false) }
                        }
                    }
                }
            }
            .navigationDestination(for: DeviceNavDestination.self) { destination in
                switch destination {
                case let .controls(device):
                    DeviceControlsView(device: device)
                case let .loopCheck(device):
                    LoopCheckView(device: device)
                }
            }
            .overlay(alignment: .top) {
                if let errorMessage {
                    Text(errorMessage)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(BVTheme.danger)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(BVTheme.card)
                        .clipShape(Capsule())
                        .shadow(color: .black.opacity(0.08), radius: 8, y: 2)
                        .padding(.top, 8)
                        .onTapGesture {
                            deepLinkErrorToast = nil
                            liveActivities.lastErrorMessage = nil
                        }
                }
            }
            .sheet(isPresented: $showScanner) {
                QRScannerView { route in
                    applyDeepLink(route)
                }
            }
            .fullScreenCover(isPresented: $showFullScreenBlueprint) {
                if let bpPlant = activeBlueprintPlant {
                    PlantBlueprintMiniMapView(
                        plantId: bpPlant.id,
                        plantName: bpPlant.name,
                        accessibleDevices: allDevices.filter { $0.plantId == bpPlant.id },
                        overviews: devicesStore.overviews,
                        isFullScreenModal: true,
                        onOpenControls: { dev in
                            showFullScreenBlueprint = false
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                                path.append(.controls(dev))
                            }
                        },
                        onOpenLoopCheck: { dev in
                            showFullScreenBlueprint = false
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                                path.append(.loopCheck(dev))
                            }
                        },
                        onCloseFullScreen: {
                            showFullScreenBlueprint = false
                        }
                    )
                }
            }
            .confirmationDialog(
                removalTitle,
                isPresented: Binding(
                    get: { devicePendingRemoval != nil },
                    set: { if !$0 { devicePendingRemoval = nil } }
                ),
                titleVisibility: .visible
            ) {
                Button(removalConfirmLabel, role: .destructive) {
                    guard let device = devicePendingRemoval else { return }
                    Task { await confirmRemoval(device) }
                }
                Button("Cancel", role: .cancel) {
                    devicePendingRemoval = nil
                }
            } message: {
                Text(removalMessage)
            }
            .toolbar(.hidden, for: .navigationBar)
            .onAppear {
                consumePendingRouteIfPossible()
            }
            .onChange(of: deepLinkRouter.pendingRoute) { _, _ in
                consumePendingRouteIfPossible()
            }
            .onChange(of: allDevices) { _, _ in
                consumePendingRouteIfPossible()
            }
        }
    }

    // MARK: - Blueprint Mini-Map Banner inside Units List

    private func blueprintMiniBanner(plant: (id: UUID, name: String)) -> some View {
        Button {
            withAnimation(.easeInOut(duration: 0.22)) {
                surfaceMode = .blueprint
            }
        } label: {
            HStack(spacing: 11) {
                ZStack {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(BVTheme.accentSoft)
                        .frame(width: 38, height: 38)
                    Image(systemName: "point.3.connected.trianglepath.dotted")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(BVTheme.accent)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text("\(plant.name) · Blueprint Mini-Map")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(BVTheme.text)
                    Text("Inspect valve alignments, skids & live pipe flows")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(BVTheme.textSecondary)
                }

                Spacer(minLength: 4)

                Image(systemName: "arrow.up.right.circle.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(BVTheme.accent)
            }
            .padding(12)
            .bvCard()
        }
        .buttonStyle(.plain)
    }

    private var plantFilterStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                if surfaceMode == .units && plants.count > 1 {
                    Button {
                        selectedPlantId = nil
                    } label: {
                        OverviewChip(
                            text: "All Plants (\(allDevices.count))",
                            emphasized: selectedPlantId == nil
                        )
                    }
                    .buttonStyle(.plain)
                }

                ForEach(plants, id: \.id) { plant in
                    let isSelected = (surfaceMode == .blueprint)
                        ? (activeBlueprintPlant?.id == plant.id)
                        : (selectedPlantId == plant.id)
                    Button {
                        selectedPlantId = plant.id
                    } label: {
                        OverviewChip(
                            text: plant.name,
                            emphasized: isSelected
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
        }
    }

    private var removalTitle: String {
        guard let device = devicePendingRemoval else { return "Remove device" }
        return device.isOwner ? "Delete “\(device.name)”?" : "Remove “\(device.name)”?"
    }

    private var removalMessage: String {
        guard let device = devicePendingRemoval else { return "" }
        if device.isOwner {
            return "This permanently deletes the device and its data for everyone. This can’t be undone."
        }
        return "You’ll lose access to this shared device. The owner’s copy stays."
    }

    private var removalConfirmLabel: String {
        devicePendingRemoval?.isOwner == true ? "Delete Device" : "Remove Access"
    }

    private var header: some View {
        HStack(spacing: 10) {
            HStack(spacing: 9) {
                Circle()
                    .fill(BVTheme.accent)
                    .frame(width: 10, height: 10)
                    .shadow(color: BVTheme.accentMuted, radius: 4)
                Text("Bioversee")
                    .font(.system(size: 17, weight: .semibold))
                    .tracking(-0.4)
                    .foregroundStyle(BVTheme.text)
            }

            Spacer(minLength: 4)

            if !plants.isEmpty {
                HStack(spacing: 2) {
                    ForEach(SurfaceMode.allCases) { mode in
                        let active = surfaceMode == mode
                        Button {
                            withAnimation(.easeInOut(duration: 0.2)) {
                                surfaceMode = mode
                            }
                        } label: {
                            Text(mode.rawValue)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(active ? BVTheme.accent : BVTheme.textSecondary)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 5)
                                .background(
                                    active
                                        ? BVTheme.accentSoft
                                        : Color.clear,
                                    in: Capsule()
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(3)
                .background(BVTheme.fill, in: Capsule())
            } else {
                Text("\(devices.count) units")
                    .font(.system(size: 12, weight: .semibold).monospacedDigit())
                    .foregroundStyle(BVTheme.textSecondary)
            }

            Button {
                showScanner = true
            } label: {
                Image(systemName: "qrcode.viewfinder")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(BVTheme.text)
                    .frame(width: 34, height: 34)
                    .background(BVTheme.fill, in: Circle())
                    .overlay(Circle().stroke(BVTheme.line, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Scan equipment QR tag")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.ultraThinMaterial)
        .overlay(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .stroke(Color.white.opacity(0.60), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    // MARK: - Deep Link & QR Resolution

    private func consumePendingRouteIfPossible() {
        guard let route = deepLinkRouter.pendingRoute else { return }
        switch route {
        case .scanner:
            deepLinkRouter.pendingRoute = nil
            showScanner = true
        case .blueprint:
            guard !allDevices.isEmpty || !loading else { return }
            deepLinkRouter.pendingRoute = nil
            surfaceMode = .blueprint
        case .device, .deviceTag:
            guard !allDevices.isEmpty else {
                if !loading {
                    deepLinkRouter.pendingRoute = nil
                    showToast("No accessible units found on this account.")
                }
                return
            }
            deepLinkRouter.pendingRoute = nil
            applyDeepLink(route)
        }
    }

    private func applyDeepLink(_ route: DeepLinkRouter.Route) {
        deepLinkErrorToast = nil
        switch route {
        case .scanner:
            showScanner = true
        case .blueprint:
            withAnimation { surfaceMode = .blueprint }
        case let .device(id, target):
            if let match = allDevices.first(where: { $0.id == id }) {
                navigate(to: match, target: target)
            } else {
                showToast("Scanned unit is not shared with the active account.")
            }
        case let .deviceTag(tag, target):
            let upper = tag.uppercased()
            if let match = allDevices.first(where: {
                $0.tag?.full.uppercased() == upper
                    || $0.name.uppercased() == upper
            }) {
                navigate(to: match, target: target)
            } else if target == .loopcheck, let firstUnit = devices.first ?? allDevices.first {
                // PLC tag scanned (e.g. "PLC-101"): open Loop Check on the active plant's unit
                navigate(to: firstUnit, target: .loopcheck)
            } else {
                showToast("Could not find unit with tag \(upper).")
            }
        }
    }

    private func navigate(to device: AccessibleDevice, target: DeepLinkRouter.TargetScreen) {
        showFullScreenBlueprint = false
        path.removeAll()
        switch target {
        case .controls:
            path.append(.controls(device))
        case .loopcheck:
            path.append(.loopCheck(device))
        }
    }

    private func showToast(_ message: String) {
        deepLinkErrorToast = message
        Task {
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if deepLinkErrorToast == message {
                deepLinkErrorToast = nil
            }
        }
    }

    private func confirmRemoval(_ device: AccessibleDevice) async {
        removing = true
        defer {
            removing = false
            devicePendingRemoval = nil
        }
        do {
            if liveActivities.isPinned(device.id) {
                await liveActivities.stop(deviceId: device.id)
            }
            try await DeviceService.removeFromAccount(device)
            withAnimation {
                devicesStore.removeLocally(device.id)
            }
            path.removeAll {
                switch $0 {
                case let .controls(d), let .loopCheck(d):
                    return d.id == device.id
                }
            }
            await devicesStore.refresh(silent: true)
        } catch {
            devicesStore.errorMessage = error.localizedDescription
        }
    }
}

private struct DeviceCard: View {
    let device: AccessibleDevice
    var overview: DeviceOverview?
    var isLivePinned: Bool = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        if let tag = device.tag {
                            Text(tag.full)
                                .font(.system(size: 11, weight: .heavy, design: .monospaced))
                                .foregroundStyle(BVTheme.text)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(BVTheme.fill)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                                        .stroke(BVTheme.text.opacity(0.5), lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                        }
                        Text(device.displayTitle)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(BVTheme.text)
                            .lineLimit(1)
                    }

                    Text(subtitleLine)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(BVTheme.textSecondary)
                        .lineLimit(1)
                }

                Spacer()

                if isLivePinned {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(BVTheme.accent)
                            .frame(width: 6, height: 6)
                        Text("LIVE")
                            .font(.system(size: 9.5, weight: .heavy, design: .monospaced))
                            .foregroundStyle(BVTheme.accent)
                    }
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(BVTheme.accentSoft, in: Capsule())
                }

                if overview?.hasAlert == true {
                    Circle()
                        .fill(BVTheme.danger)
                        .frame(width: 8, height: 8)
                }

                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BVTheme.textTertiary)
            }

            if device.pipingSummary != nil || device.controllerPlatform != nil {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        if let plant = device.plantName {
                            OverviewChip(text: plant, emphasized: false)
                        }
                        if let piping = device.pipingSummary {
                            OverviewChip(text: piping, emphasized: false)
                        }
                        if let ctrl = device.controllerPlatform {
                            OverviewChip(text: ctrl, emphasized: ctrl.contains("RevPi"))
                        }
                    }
                }
            }

            if device.type == .bioreactor || device.type == .membraneBioreactor {
                reactorOverview
            }
        }
        .padding(14)
        .bvCard()
    }

    private var subtitleLine: String {
        let base = device.architectureTitle ?? device.type.title
        return "\(base) · \(device.role)"
    }

    @ViewBuilder
    private var reactorOverview: some View {
        if let overview {
            VStack(alignment: .leading, spacing: 8) {
                Rectangle()
                    .fill(BVTheme.line)
                    .frame(height: 1)

                let sensors = sensorChips(overview)
                if !sensors.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(sensors, id: \.self) { chip in
                                OverviewChip(text: chip, emphasized: false)
                            }
                        }
                    }
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        if overview.activePumps.isEmpty {
                            OverviewChip(text: "Outputs off", emphasized: false)
                        } else {
                            ForEach(overview.activePumps, id: \.self) { name in
                                OverviewChip(text: name, emphasized: true)
                            }
                        }
                        if overview.rotorRpm > 0 {
                            OverviewChip(
                                text: "\(Int(overview.rotorRpm.rounded())) rpm",
                                emphasized: true
                            )
                        }
                        if overview.aeratorPercent > 0 {
                            OverviewChip(
                                text: "\(Int(overview.aeratorPercent.rounded()))% air",
                                emphasized: true
                            )
                        }
                        if let level = overview.waterLevelPercent {
                            OverviewChip(
                                text: "\(Int(level.rounded()))% level",
                                emphasized: false
                            )
                        }
                    }
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Rectangle()
                    .fill(BVTheme.line)
                    .frame(height: 1)
                Text("Loading status…")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(BVTheme.textTertiary)
            }
        }
    }

    private func sensorChips(_ overview: DeviceOverview) -> [String] {
        var chips: [String] = []
        if let tmp = overview.tmpKpa {
            chips.append(String(format: "TMP %.1f kPa", tmp))
        }
        if let uv = overview.uvIrradiance {
            chips.append(String(format: "UV %.1f", uv))
        }
        if let turb = overview.turbidity {
            chips.append(String(format: "%.0f NTU", turb))
        }
        if let temperature = overview.temperature {
            chips.append(String(format: "%.1f°C", temperature))
        }
        if let ph = overview.ph {
            chips.append(String(format: "pH %.2f", ph))
        }
        if let pressure = overview.pressure {
            chips.append(String(format: "%.2f bar", pressure))
        }
        return chips
    }
}

private struct OverviewChip: View {
    let text: String
    var emphasized = false

    var body: some View {
        Text(text)
            .font(.system(size: 11, weight: .semibold).monospacedDigit())
            .foregroundStyle(emphasized ? BVTheme.accent : BVTheme.textSecondary)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(emphasized ? BVTheme.accentSoft : BVTheme.fill)
            .overlay(
                RoundedRectangle(cornerRadius: BVTheme.radiusSM, style: .continuous)
                    .stroke(emphasized ? BVTheme.accentBorder : BVTheme.line, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: BVTheme.radiusSM, style: .continuous))
    }
}
