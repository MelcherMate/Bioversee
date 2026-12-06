import SwiftUI

struct DeviceListView: View {
    @EnvironmentObject private var devicesStore: DeviceStore
    @State private var path: [AccessibleDevice] = []
    @State private var selectedPlantId: UUID?
    @State private var devicePendingRemoval: AccessibleDevice?
    @State private var removing = false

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

    private var devices: [AccessibleDevice] {
        guard let selectedPlantId else { return allDevices }
        return allDevices.filter { $0.plantId == selectedPlantId }
    }

    private var loading: Bool { devicesStore.loading }
    private var errorMessage: String? { devicesStore.errorMessage }

    var body: some View {
        NavigationStack(path: $path) {
            ZStack {
                BVTheme.surface.ignoresSafeArea()

                VStack(spacing: 0) {
                    header

                    if plants.count > 1 {
                        plantFilterStrip
                    }

                    Group {
                        if loading && allDevices.isEmpty {
                            ProgressView()
                                .tint(BVTheme.accent)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        } else if devices.isEmpty {
                            BVEmptyState(
                                title: "No devices yet",
                                systemImage: "cpu",
                                message: "Create a device on the web app, or accept a share invite from Inbox."
                            )
                        } else {
                            List {
                                ForEach(devices) { device in
                                    Button {
                                        path.append(device)
                                    } label: {
                                        DeviceCard(
                                            device: device,
                                            overview: devicesStore.overviews[device.id]
                                        )
                                    }
                                    .buttonStyle(.plain)
                                    .listRowInsets(EdgeInsets(top: 5, leading: 16, bottom: 5, trailing: 16))
                                    .listRowSeparator(.hidden)
                                    .listRowBackground(Color.clear)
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
            .navigationDestination(for: AccessibleDevice.self) { device in
                DeviceControlsView(device: device)
            }
            .overlay(alignment: .top) {
                if let errorMessage {
                    Text(errorMessage)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(BVTheme.danger)
                        .padding(10)
                        .background(BVTheme.card)
                        .clipShape(Capsule())
                        .padding(.top, 8)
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
        }
    }

    private var plantFilterStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Button {
                    selectedPlantId = nil
                } label: {
                    OverviewChip(text: "All Plants (\(allDevices.count))", emphasized: selectedPlantId == nil)
                }
                .buttonStyle(.plain)

                ForEach(plants, id: \.id) { plant in
                    Button {
                        selectedPlantId = plant.id
                    } label: {
                        OverviewChip(
                            text: plant.name,
                            emphasized: selectedPlantId == plant.id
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
        HStack(spacing: 12) {
            HStack(spacing: 10) {
                Circle()
                    .fill(BVTheme.accent)
                    .frame(width: 10, height: 10)
                    .shadow(color: BVTheme.accentMuted, radius: 4)
                Text("Bioversee")
                    .font(.system(size: 17, weight: .semibold))
                    .tracking(-0.4)
                    .foregroundStyle(BVTheme.text)
            }
            Spacer()
            Text("\(devices.count) units")
                .font(.system(size: 12, weight: .semibold).monospacedDigit())
                .foregroundStyle(BVTheme.textSecondary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.ultraThinMaterial)
        .overlay(
            RoundedRectangle(cornerRadius: BVTheme.radiusNav, style: .continuous)
                .stroke(Color.white.opacity(0.55), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: BVTheme.radiusNav, style: .continuous))
        .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
        .padding(.horizontal, 14)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    private func confirmRemoval(_ device: AccessibleDevice) async {
        removing = true
        defer {
            removing = false
            devicePendingRemoval = nil
        }
        do {
            try await DeviceService.removeFromAccount(device)
            withAnimation {
                devicesStore.removeLocally(device.id)
            }
            path.removeAll { $0.id == device.id }
            await devicesStore.refresh(silent: true)
        } catch {
            devicesStore.errorMessage = error.localizedDescription
        }
    }
}

private struct DeviceCard: View {
    let device: AccessibleDevice
    var overview: DeviceOverview?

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
