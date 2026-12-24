import Foundation
import Supabase
import SwiftUI
import UIKit

// MARK: - Loop Check Models & Cloud Service

struct LoopCheckChannelRow: Identifiable, Equatable {
    let id: String
    let deviceId: UUID?
    let unitTag: String
    let key: String
    let label: String
    let electricalClass: String // "do", "ao", "di", "ai", "rtd", "onewire"
    let symbol: String
    let terminal: String
    let moduleLabel: String
    let feedback: Bool

    var isOutput: Bool {
        electricalClass == "do" || electricalClass == "ao"
    }
}

struct LoopCheckIoStatus: Equatable {
    let measuredValue: LoopCheckScalar?
    let commandedValue: LoopCheckScalar?
    let ok: Bool?
    let note: String?
}

enum LoopCheckScalar: Equatable {
    case bool(Bool)
    case number(Double)

    var formatted: String {
        switch self {
        case let .bool(flag):
            return flag ? "ON" : "OFF"
        case let .number(num):
            if abs(num.rounded() - num) < 0.005 {
                return "\(Int(num.rounded()))"
            }
            return String(format: "%.2f", num)
        }
    }
}

struct LoopCheckSnapshot: Equatable {
    let anchorDeviceId: UUID
    let anchorName: String
    let plcTag: String
    let platformTitle: String
    let planActive: Bool
    let revision: Int
    let reportedAt: Date?
    let simulated: Bool
    let rows: [LoopCheckChannelRow]
    let statuses: [String: LoopCheckIoStatus]

    var isOnline: Bool {
        guard let reportedAt else { return false }
        return Date().timeIntervalSince(reportedAt) <= 45
    }
}

enum LoopCheckService {
    private struct ConfigDeviceRow: Decodable {
        let id: UUID
        let plantId: UUID?
        let name: String
        let config: JSONValue?

        enum CodingKeys: String, CodingKey {
            case id
            case plantId = "plant_id"
            case name
            case config
        }
    }

    private struct PlantTestPatch: Encodable {
        struct PiBody: Encodable {
            struct TestCommand: Encodable {
                let id: String
                let symbol: String
                let value: TestScalar
                let seconds: Int
            }
            let plant_test: TestCommand
        }

        enum TestScalar: Encodable {
            case bool(Bool)
            case number(Double)

            func encode(to encoder: Encoder) throws {
                var container = encoder.singleValueContainer()
                switch self {
                case let .bool(b): try container.encode(b)
                case let .number(n): try container.encode(n)
                }
            }
        }

        let p_device_id: UUID
        let p_config: PiWrapper

        struct PiWrapper: Encodable {
            let pi: PiBody
        }
    }

    /// Loads the active `plc_plan` + `pi.plant_io` for either a PLC anchor device
    /// or any vessel whose signals are wired into a controller in the same plant.
    static func fetchSnapshot(for device: AccessibleDevice) async throws -> LoopCheckSnapshot? {
        // 1. Check the target device directly first.
        let directRows: [ConfigDeviceRow] = try await SupabaseManager.client
            .from("devices")
            .select("id, plant_id, name, config")
            .eq("id", value: device.id.uuidString)
            .limit(1)
            .execute()
            .value

        if let direct = directRows.first,
           let parsed = parseSnapshot(from: direct)
        {
            return parsed
        }

        // 2. Otherwise search sibling devices in the same plant for a `plc_plan`
        //    that wires this device (or any plant controller fallback).
        guard let plantId = device.plantId else { return nil }
        let plantDevices: [ConfigDeviceRow] = try await SupabaseManager.client
            .from("devices")
            .select("id, plant_id, name, config")
            .eq("plant_id", value: plantId.uuidString)
            .execute()
            .value

        let candidates = plantDevices.compactMap { parseSnapshot(from: $0) }
        if let matchingUnit = candidates.first(where: { snap in
            snap.rows.contains { $0.deviceId == device.id }
        }) {
            return matchingUnit
        }
        return candidates.first
    }

    /// Requests a 5-second Loop Check output pulse on the edge controller (`pi.plant_test`).
    static func requestOutputTest(
        anchorDeviceId: UUID,
        row: LoopCheckChannelRow,
        seconds: Int = 5
    ) async throws {
        let token = "\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString.prefix(6))"
        let testValue: PlantTestPatch.TestScalar =
            row.electricalClass == "do" ? .bool(true) : .number(50)

        let params = PlantTestPatch(
            p_device_id: anchorDeviceId,
            p_config: .init(
                pi: .init(
                    plant_test: .init(
                        id: token,
                        symbol: row.symbol,
                        value: testValue,
                        seconds: seconds
                    )
                )
            )
        )
        _ = try await SupabaseManager.client
            .rpc("update_my_device_config", params: params)
            .execute()
    }

    private static func parseSnapshot(from row: ConfigDeviceRow) -> LoopCheckSnapshot? {
        guard let root = row.config?.objectValue,
              let planObj = root["plc_plan"]?.objectValue,
              let rawRows = planObj["rows"]?.arrayValue
        else { return nil }

        // Build terminal lookup from `plc_plan.modules`
        var terminalByModuleChannel: [String: (terminal: String, modLabel: String)] = [:]
        if let modules = planObj["modules"]?.arrayValue {
            for modVal in modules {
                guard let mod = modVal.objectValue,
                      let modKey = mod["key"]?.stringValue
                else { continue }
                let modLabel = mod["label"]?.stringValue ?? modKey
                let addr = mod["address"]?.stringValue
                let displayMod = addr != nil ? "\(modLabel) (\(addr!))" : modLabel
                for chVal in mod["channels"]?.arrayValue ?? [] {
                    guard let ch = chVal.objectValue,
                          let chId = ch["id"]?.stringValue
                    else { continue }
                    let term = ch["terminal"]?.stringValue ?? chId
                    terminalByModuleChannel["\(modKey)::\(chId)"] = (term, displayMod)
                }
            }
        }

        var parsedRows: [LoopCheckChannelRow] = []
        for item in rawRows {
            guard let obj = item.objectValue,
                  let signalId = obj["signal_id"]?.stringValue,
                  let symbol = obj["symbol"]?.stringValue
            else { continue }
            let devId = obj["device_id"]?.stringValue.flatMap(UUID.init(uuidString:))
            let key = obj["key"]?.stringValue ?? symbol
            let cls = (obj["cls"]?.stringValue ?? "ai").lowercased()
            let chId = obj["channel_id"]?.stringValue ?? ""
            let modObj = obj["module"]?.objectValue
            let modKey = modObj?["key"]?.stringValue ?? ""
            let modAddr = modObj?["address"]?.stringValue
            let modType = modObj?["type"]?.stringValue ?? modKey

            let resolved = terminalByModuleChannel["\(modKey)::\(chId)"]
            let terminal = resolved?.terminal ?? (modAddr != nil ? "\(modAddr!) · \(chId)" : chId)
            let moduleLabel = resolved?.modLabel ?? modType

            let unitTag = obj["tag"]?.stringValue
                ?? DeviceConfigParser.parseTag(from: row.config)?.full
                ?? row.name
            let rawLabel = obj["label"]?.stringValue ?? humanizeSignalKey(key)

            parsedRows.append(
                LoopCheckChannelRow(
                    id: signalId,
                    deviceId: devId,
                    unitTag: unitTag,
                    key: key,
                    label: rawLabel,
                    electricalClass: cls,
                    symbol: symbol,
                    terminal: terminal,
                    moduleLabel: moduleLabel,
                    feedback: obj["feedback"]?.boolValue ?? false
                )
            )
        }

        // Controller identity
        let ctrlInfo = DeviceConfigParser.parseController(from: row.config)
        let ctrlTagObj = root["controller"]?.objectValue?["tag"]
        let plcTag: String = {
            if let s = ctrlTagObj?.stringValue, !s.isEmpty { return s.uppercased() }
            if let full = ctrlTagObj?.objectValue?["full"]?.stringValue, !full.isEmpty {
                return full.uppercased()
            }
            if let unitId = root["controller"]?.objectValue?["plc_id"]?.stringValue, !unitId.isEmpty {
                return unitId.uppercased()
            }
            return "PLC-\(row.name.prefix(6).uppercased())"
        }()

        let rawPlatform = planObj["platform"]?.stringValue ?? ""
        let platformTitle = ctrlInfo.platform ?? {
            switch rawPlatform {
            case "raspberry_pi": return "Raspberry Pi"
            case "revpi_connect": return "RevPi Connect"
            case "revpi_core": return "RevPi Core"
            case "revpi_compact": return "RevPi Compact"
            default: return rawPlatform.isEmpty ? "Edge PLC" : rawPlatform
            }
        }()

        // Parse `pi.plant_io`
        var statuses: [String: LoopCheckIoStatus] = [:]
        var reportedAt: Date?
        var simulated = false

        if let piObj = root["pi"]?.objectValue {
            simulated = piObj["plant_sim"]?.boolValue ?? false
            if let atStr = piObj["plant_io_at"]?.stringValue {
                reportedAt = parseISO8601(atStr)
            }
            if let ioMap = piObj["plant_io"]?.objectValue {
                for (sym, rawVal) in ioMap {
                    guard let ch = rawVal.objectValue else { continue }
                    statuses[sym] = LoopCheckIoStatus(
                        measuredValue: parseScalar(ch["v"]),
                        commandedValue: parseScalar(ch["o"]),
                        ok: ch["ok"]?.boolValue,
                        note: ch["n"]?.stringValue
                    )
                }
            }
        }

        return LoopCheckSnapshot(
            anchorDeviceId: row.id,
            anchorName: row.name,
            plcTag: plcTag,
            platformTitle: platformTitle,
            planActive: planObj["active"]?.boolValue ?? false,
            revision: Int(planObj["revision"]?.numberValue ?? 0),
            reportedAt: reportedAt,
            simulated: simulated,
            rows: parsedRows,
            statuses: statuses
        )
    }

    private static func parseScalar(_ value: JSONValue?) -> LoopCheckScalar? {
        guard let value else { return nil }
        if let b = value.boolValue { return .bool(b) }
        if let n = value.numberValue { return .number(n) }
        return nil
    }

    private static func parseISO8601(_ raw: String) -> Date? {
        let f1 = ISO8601DateFormatter()
        f1.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f1.date(from: raw) { return d }
        let f2 = ISO8601DateFormatter()
        return f2.date(from: raw)
    }

    private static func humanizeSignalKey(_ key: String) -> String {
        let table: [String: String] = [
            "rotor": "Stirrer speed",
            "aerator": "Aeration",
            "warmPump": "Warm jacket pump",
            "coldPump": "Cold jacket pump",
            "acidPump": "Acid dosing pump",
            "basePump": "Base dosing pump",
            "temperature": "Temperature",
            "ph": "pH probe",
            "pressure": "Headspace pressure",
            "dissolvedOxygen": "Dissolved O₂",
            "turbidity": "Turbidity",
            "tmp": "Transmembrane pressure",
            "uvLamp": "UV lamp",
            "uvIntensity": "UV intensity",
            "permeatePump": "Permeate pump",
            "backwashValve": "Backwash valve",
            "level": "Liquid level",
            "position": "Valve position",
            "positionFb": "Valve feedback",
            "run": "Pump run command",
            "runFb": "Pump run feedback",
        ]
        if let exact = table[key] { return exact }
        return key
            .replacingOccurrences(
                of: #"([a-z])([A-Z])"#,
                with: "$1 $2",
                options: .regularExpression
            )
            .capitalized
    }
}

// MARK: - Loop Check SwiftUI Screen

struct LoopCheckView: View {
    @Environment(\.dismiss) private var dismiss

    let device: AccessibleDevice

    enum ChannelFilter: String, CaseIterable, Identifiable {
        case all = "All"
        case outputs = "Outputs"
        case inputs = "Inputs"
        case faults = "Alerts"

        var id: String { rawValue }
    }

    @State private var snapshot: LoopCheckSnapshot?
    @State private var loading = true
    @State private var errorMessage: String?
    @State private var filter: ChannelFilter = .all
    @State private var scopeUnitOnly = false
    @State private var testingSymbol: String?
    @State private var testFeedbackSymbol: String?

    private var canTestOutputs: Bool {
        device.role == "owner" || device.role == "admin"
    }

    private var unitFilteredRows: [LoopCheckChannelRow] {
        guard let snapshot else { return [] }
        let hasDedicatedUnitRows = snapshot.rows.contains { $0.deviceId == device.id }
        let base = (scopeUnitOnly && hasDedicatedUnitRows)
            ? snapshot.rows.filter { $0.deviceId == device.id }
            : snapshot.rows

        switch filter {
        case .all:
            return base
        case .outputs:
            return base.filter(\.isOutput)
        case .inputs:
            return base.filter { !$0.isOutput }
        case .faults:
            return base.filter { snapshot.statuses[$0.symbol]?.ok == false }
        }
    }

    private var hasMultipleUnitsInPlan: Bool {
        guard let snapshot else { return false }
        let distinct = Set(snapshot.rows.compactMap(\.deviceId))
        return distinct.count > 1 && distinct.contains(device.id)
    }

    var body: some View {
        ZStack(alignment: .top) {
            BVTheme.surface.ignoresSafeArea()

            if loading && snapshot == nil {
                ProgressView()
                    .tint(BVTheme.accent)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let snapshot {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        controllerStatusCard(snapshot)

                        filterStrip(snapshot)

                        if unitFilteredRows.isEmpty {
                            Text("No wired I/O channels match this filter.")
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(BVTheme.textSecondary)
                                .frame(maxWidth: .infinity)
                                .padding(24)
                                .bvCard()
                        } else {
                            VStack(spacing: 8) {
                                ForEach(unitFilteredRows) { row in
                                    channelCard(row: row, snapshot: snapshot)
                                }
                            }
                        }

                        if let errorMessage {
                            Text(errorMessage)
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(BVTheme.danger)
                                .padding(.horizontal, 4)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 74)
                    .padding(.bottom, MainTabView.tabBarClearance + 20)
                }
                .refreshable { await reload() }
            } else {
                BVEmptyState(
                    title: "No Active Wiring Plan",
                    systemImage: "cable.connector",
                    message: "Configure and send a PLC wiring plan from the Bioversee web dashboard first to run mobile Loop Checks."
                )
                .padding(.top, 64)
            }

            headerBar
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .task {
            await reload()
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard !Task.isCancelled else { break }
                await reload(silent: true)
            }
        }
    }

    private var headerBar: some View {
        HStack(spacing: 12) {
            Button {
                dismiss()
            } label: {
                Image(systemName: "chevron.left")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(BVTheme.text)
                    .frame(width: 36, height: 36)
                    .background(.ultraThinMaterial, in: Circle())
                    .overlay(Circle().stroke(Color.white.opacity(0.55), lineWidth: 1))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(snapshot?.plcTag ?? device.tag?.full ?? "PLC")
                        .font(.system(size: 11, weight: .heavy, design: .monospaced))
                        .foregroundStyle(BVTheme.text)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(BVTheme.fill)
                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                    Text("I/O Loop Check")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(BVTheme.text)
                }
                Text("\(device.plantName ?? "Plant") · \(snapshot?.platformTitle ?? device.displayTitle)")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(BVTheme.textSecondary)
                    .lineLimit(1)
            }
            Spacer()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background {
            ZStack {
                Rectangle().fill(.ultraThinMaterial)
                Rectangle().fill(BVTheme.surface.opacity(0.55))
            }
            .ignoresSafeArea(edges: .top)
        }
        .overlay(alignment: .bottom) {
            Rectangle().fill(BVTheme.line).frame(height: 1)
        }
    }

    private func controllerStatusCard(_ snap: LoopCheckSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                HStack(spacing: 5) {
                    Circle()
                        .fill(snap.isOnline ? BVTheme.accent : BVTheme.warning)
                        .frame(width: 8, height: 8)
                    Text(snap.isOnline ? "Controller Online" : "Telemetry Stale / Offline")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(snap.isOnline ? BVTheme.accent : BVTheme.warning)
                }

                if snap.simulated {
                    Text("SIMULATED")
                        .font(.system(size: 10, weight: .bold, design: .monospaced))
                        .foregroundStyle(BVTheme.textSecondary)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(BVTheme.fill)
                        .clipShape(Capsule())
                }

                Spacer()

                Text("Rev #\(snap.revision)")
                    .font(.system(size: 11, weight: .semibold, design: .monospaced))
                    .foregroundStyle(BVTheme.textTertiary)
            }

            HStack(spacing: 12) {
                statPill(label: "Channels", value: "\(snap.rows.count)")
                statPill(
                    label: "Outputs",
                    value: "\(snap.rows.filter(\.isOutput).count)"
                )
                statPill(
                    label: "Plan",
                    value: snap.planActive ? "Active" : "Paused"
                )
            }

            if !snap.planActive {
                Text("Plan run switch is paused — enable Active in the PLC Wizard to drive outputs.")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(BVTheme.warning)
            } else if !canTestOutputs {
                Text("Operator / viewer mode — live readbacks are visible; 5s output tests require Owner or Admin access.")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(BVTheme.textSecondary)
            }
        }
        .padding(14)
        .bvCard()
    }

    private func statPill(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label.uppercased())
                .font(.system(size: 9.5, weight: .bold))
                .foregroundStyle(BVTheme.textTertiary)
            Text(value)
                .font(.system(size: 14, weight: .bold).monospacedDigit())
                .foregroundStyle(BVTheme.text)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(BVTheme.fill)
        .clipShape(RoundedRectangle(cornerRadius: BVTheme.radiusSM, style: .continuous))
    }

    private func filterStrip(_ snap: LoopCheckSnapshot) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 7) {
                if hasMultipleUnitsInPlan {
                    Button {
                        scopeUnitOnly.toggle()
                    } label: {
                        Text(scopeUnitOnly ? "Only \(device.tag?.full ?? device.name)" : "All Units")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(scopeUnitOnly ? .white : BVTheme.text)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(scopeUnitOnly ? BVTheme.accent : BVTheme.card)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(BVTheme.line, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }

                ForEach(ChannelFilter.allCases) { item in
                    let active = filter == item
                    Button {
                        filter = item
                    } label: {
                        Text(item.rawValue)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(active ? BVTheme.accent : BVTheme.textSecondary)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 6)
                            .background(active ? BVTheme.accentSoft : BVTheme.card)
                            .overlay(
                                Capsule().stroke(
                                    active ? BVTheme.accentBorder : BVTheme.line,
                                    lineWidth: 1
                                )
                            )
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func channelCard(row: LoopCheckChannelRow, snapshot: LoopCheckSnapshot) -> some View {
        let status = snapshot.statuses[row.symbol]
        let isPulsing = testFeedbackSymbol == row.symbol

        return VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 8) {
                Text(row.electricalClass.uppercased())
                    .font(.system(size: 10, weight: .heavy, design: .monospaced))
                    .foregroundStyle(row.isOutput ? BVTheme.accent : BVTheme.textSecondary)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(row.isOutput ? BVTheme.accentSoft : BVTheme.fill)
                    .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(row.unitTag)
                            .font(.system(size: 11, weight: .bold, design: .monospaced))
                            .foregroundStyle(BVTheme.textSecondary)
                        Text(row.label)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(BVTheme.text)
                            .lineLimit(1)
                    }
                    Text("\(row.terminal) · \(row.moduleLabel)")
                        .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(BVTheme.textTertiary)
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                statusBadge(status)
            }

            HStack(spacing: 10) {
                if row.isOutput {
                    valueBox(title: "CMD", value: status?.commandedValue?.formatted ?? "—")
                }
                valueBox(
                    title: row.isOutput ? "READBACK" : "LIVE VALUE",
                    value: status?.measuredValue?.formatted ?? "—"
                )

                if row.isOutput && canTestOutputs {
                    Button {
                        Task { await triggerTest(row: row, anchorId: snapshot.anchorDeviceId) }
                    } label: {
                        HStack(spacing: 5) {
                            if testingSymbol == row.symbol {
                                ProgressView().scaleEffect(0.7)
                            } else {
                                Image(systemName: isPulsing ? "bolt.fill" : "play.fill")
                                    .font(.system(size: 10, weight: .bold))
                            }
                            Text(isPulsing ? "Testing 5s…" : "Test 5s")
                                .font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(isPulsing ? .white : BVTheme.accent)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(isPulsing ? BVTheme.accent : BVTheme.accentSoft)
                        .overlay(
                            RoundedRectangle(cornerRadius: 9, style: .continuous)
                                .stroke(BVTheme.accentBorder, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(!snapshot.planActive || testingSymbol != nil)
                }
            }

            if let note = status?.note, !note.isEmpty {
                Text(note)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(status?.ok == false ? BVTheme.danger : BVTheme.textSecondary)
            }
        }
        .padding(12)
        .bvCard()
    }

    private func valueBox(title: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(BVTheme.textTertiary)
            Text(value)
                .font(.system(size: 13, weight: .bold, design: .monospaced))
                .foregroundStyle(BVTheme.text)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .background(BVTheme.fill)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    @ViewBuilder
    private func statusBadge(_ status: LoopCheckIoStatus?) -> some View {
        if status?.ok == true {
            Text("OK")
                .font(.system(size: 10, weight: .heavy, design: .monospaced))
                .foregroundStyle(BVTheme.accent)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(BVTheme.accentSoft)
                .clipShape(Capsule())
        } else if status?.ok == false {
            Text("CHECK")
                .font(.system(size: 10, weight: .heavy, design: .monospaced))
                .foregroundStyle(BVTheme.danger)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(BVTheme.danger.opacity(0.12))
                .clipShape(Capsule())
        } else {
            Text("—")
                .font(.system(size: 11, weight: .bold, design: .monospaced))
                .foregroundStyle(BVTheme.textTertiary)
        }
    }

    private func reload(silent: Bool = false) async {
        if !silent { loading = true }
        do {
            let next = try await LoopCheckService.fetchSnapshot(for: device)
            snapshot = next
            errorMessage = nil
        } catch {
            if snapshot == nil {
                errorMessage = error.localizedDescription
            }
        }
        loading = false
    }

    private func triggerTest(row: LoopCheckChannelRow, anchorId: UUID) async {
        testingSymbol = row.symbol
        errorMessage = nil
        do {
            try await LoopCheckService.requestOutputTest(
                anchorDeviceId: anchorId,
                row: row,
                seconds: 5
            )
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            testFeedbackSymbol = row.symbol
            testingSymbol = nil
            Task {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                if testFeedbackSymbol == row.symbol {
                    testFeedbackSymbol = nil
                }
                await reload(silent: true)
            }
        } catch {
            testingSymbol = nil
            errorMessage = "Could not trigger output test: \(error.localizedDescription)"
        }
    }
}
