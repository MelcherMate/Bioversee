import ActivityKit
import SwiftUI
import WidgetKit

private enum WidgetPalette {
    static let emerald = Color(red: 0.05, green: 0.58, blue: 0.53)
    static let emeraldSoft = Color(red: 0.05, green: 0.58, blue: 0.53).opacity(0.16)
    static let danger = Color(red: 0.86, green: 0.18, blue: 0.18)
    static let dangerSoft = Color(red: 0.86, green: 0.18, blue: 0.18).opacity(0.18)
    static let ink = Color(red: 0.07, green: 0.08, blue: 0.09)
    static let muted = Color(red: 0.40, green: 0.44, blue: 0.49)
    static let cardFill = Color(red: 0.96, green: 0.97, blue: 0.98)
}

struct BatchLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: BatchActivityAttributes.self) { context in
            BatchLockScreenBannerView(
                attributes: context.attributes,
                state: context.state
            )
            .widgetURL(deepLinkURL(deviceId: context.attributes.deviceId))
            .activityBackgroundTint(Color.white.opacity(0.94))
            .activitySystemActionForegroundColor(WidgetPalette.ink)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Text(context.attributes.tag)
                            .font(.system(size: 11, weight: .heavy, design: .monospaced))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.white.opacity(0.16))
                            .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                        Text(context.attributes.unitName)
                            .font(.system(size: 13, weight: .semibold))
                            .lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(context.state.hasAlert ? WidgetPalette.danger : WidgetPalette.emerald)
                            .frame(width: 7, height: 7)
                        Text(context.state.hasAlert ? "ALARM" : "NOMINAL")
                            .font(.system(size: 10, weight: .heavy, design: .monospaced))
                            .foregroundStyle(context.state.hasAlert ? Color.red : Color.mint)
                    }
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(
                        (context.state.hasAlert ? Color.red : Color.mint).opacity(0.18)
                    )
                    .clipShape(Capsule())
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            islandMetricPill(title: "TEMP", value: context.state.formattedTemp)
                            islandMetricPill(title: "pH", value: context.state.formattedPh)
                            islandMetricPill(
                                title: context.state.formattedLevelOrTmpLabel,
                                value: context.state.formattedLevelOrTmpValue
                            )
                        }
                        HStack(spacing: 6) {
                            if let alert = context.state.alertSummary, context.state.hasAlert {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(.red)
                                Text(alert)
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(.red)
                                    .lineLimit(1)
                            } else {
                                Text(context.state.activeOutputsSummary)
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 4)
                            Text(context.state.updatedAt, style: .relative)
                                .font(.system(size: 10, weight: .medium).monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.top, 2)
                }
            } compactLeading: {
                HStack(spacing: 5) {
                    Circle()
                        .fill(context.state.hasAlert ? Color.red : Color.mint)
                        .frame(width: 7, height: 7)
                    Text(context.attributes.tag)
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .lineLimit(1)
                }
            } compactTrailing: {
                Text("\(context.state.formattedCompactTemp) · \(context.state.formattedPh)")
                    .font(.system(size: 11, weight: .semibold).monospacedDigit())
                    .foregroundStyle(context.state.hasAlert ? Color.red : Color.primary)
            } minimal: {
                ZStack {
                    Circle()
                        .strokeBorder(
                            context.state.hasAlert ? Color.red : Color.mint,
                            lineWidth: 2
                        )
                    Image(systemName: context.state.hasAlert ? "exclamationmark.triangle.fill" : "drop.fill")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(context.state.hasAlert ? Color.red : Color.mint)
                }
            }
            .widgetURL(deepLinkURL(deviceId: context.attributes.deviceId))
        }
    }

    private func deepLinkURL(deviceId: String) -> URL? {
        URL(string: "com.bioversee.app://open?device=\(deviceId)&target=controls")
    }

    private func islandMetricPill(title: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(.secondary)
            Text(value)
                .font(.system(size: 13, weight: .bold).monospacedDigit())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .background(Color.white.opacity(0.11))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}

private struct BatchLockScreenBannerView: View {
    let attributes: BatchActivityAttributes
    let state: BatchActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text(attributes.tag)
                    .font(.system(size: 11, weight: .heavy, design: .monospaced))
                    .foregroundStyle(WidgetPalette.ink)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2.5)
                    .background(WidgetPalette.cardFill)
                    .overlay(
                        RoundedRectangle(cornerRadius: 5, style: .continuous)
                            .stroke(WidgetPalette.ink.opacity(0.28), lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))

                VStack(alignment: .leading, spacing: 1) {
                    Text(attributes.unitName)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(WidgetPalette.ink)
                        .lineLimit(1)
                    Text("\(attributes.plantName) · \(attributes.unitTypeTitle)")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(WidgetPalette.muted)
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                HStack(spacing: 5) {
                    Circle()
                        .fill(state.hasAlert ? WidgetPalette.danger : WidgetPalette.emerald)
                        .frame(width: 7, height: 7)
                    Text(state.hasAlert ? "ALARM" : "LIVE")
                        .font(.system(size: 10, weight: .heavy, design: .monospaced))
                        .foregroundStyle(state.hasAlert ? WidgetPalette.danger : WidgetPalette.emerald)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(state.hasAlert ? WidgetPalette.dangerSoft : WidgetPalette.emeraldSoft)
                .clipShape(Capsule())
            }

            HStack(spacing: 8) {
                metricTile(label: "TEMP", value: state.formattedTemp, alert: tempOutOfBand)
                metricTile(label: "pH", value: state.formattedPh, alert: phOutOfBand)
                levelOrTmpTile
            }

            HStack(spacing: 6) {
                if let alert = state.alertSummary, state.hasAlert {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(WidgetPalette.danger)
                    Text(alert)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(WidgetPalette.danger)
                        .lineLimit(1)
                } else {
                    Image(systemName: "waveform.path.ecg")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(WidgetPalette.emerald)
                    Text(state.activeOutputsSummary)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(WidgetPalette.muted)
                        .lineLimit(1)
                }
                Spacer(minLength: 6)
                Text(state.updatedAt, style: .time)
                    .font(.system(size: 10.5, weight: .medium).monospacedDigit())
                    .foregroundStyle(WidgetPalette.muted)
            }
        }
        .padding(14)
    }

    private var tempOutOfBand: Bool {
        guard let t = state.temperatureC else { return false }
        return t > 45 || t < 5
    }

    private var phOutOfBand: Bool {
        guard let p = state.ph, p > 0 else { return false }
        return p < 4.0 || p > 9.5
    }

    private func metricTile(label: String, value: String, alert: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.system(size: 9.5, weight: .bold))
                .foregroundStyle(alert ? WidgetPalette.danger : WidgetPalette.muted)
            Text(value)
                .font(.system(size: 15, weight: .bold).monospacedDigit())
                .foregroundStyle(alert ? WidgetPalette.danger : WidgetPalette.ink)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(alert ? WidgetPalette.dangerSoft : WidgetPalette.cardFill)
        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
    }

    private var levelOrTmpTile: some View {
        let tmpAlert = (state.tmpKpa ?? 0) > 60
        return VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text(state.formattedLevelOrTmpLabel)
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(tmpAlert ? WidgetPalette.danger : WidgetPalette.muted)
                Spacer(minLength: 2)
                if state.levelPercent != nil {
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.black.opacity(0.08))
                            Capsule()
                                .fill(WidgetPalette.emerald)
                                .frame(width: geo.size.width * state.clampedLevelFraction)
                        }
                    }
                    .frame(width: 26, height: 5)
                }
            }
            Text(state.formattedLevelOrTmpValue)
                .font(.system(size: 15, weight: .bold).monospacedDigit())
                .foregroundStyle(tmpAlert ? WidgetPalette.danger : WidgetPalette.ink)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(tmpAlert ? WidgetPalette.dangerSoft : WidgetPalette.cardFill)
        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
    }
}

// MARK: - Lock Screen & Home Screen Field Operator Quick Widget

private struct FieldQuickEntry: TimelineEntry {
    let date: Date
}

private struct FieldQuickProvider: TimelineProvider {
    func placeholder(in context: Context) -> FieldQuickEntry {
        FieldQuickEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (FieldQuickEntry) -> Void) {
        completion(FieldQuickEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<FieldQuickEntry>) -> Void) {
        let entry = FieldQuickEntry(date: Date())
        let next = Calendar.current.date(byAdding: .hour, value: 4, to: Date()) ?? Date()
        completion(Timeline(entries: [entry], policy: .after(next)))
    }
}

struct BioverseeFieldQuickWidget: Widget {
    let kind = "BioverseeFieldQuickWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FieldQuickProvider()) { _ in
            FieldQuickWidgetView()
        }
        .configurationDisplayName("Bioversee Field Operator")
        .description("Quick Lock Screen & Home Screen access to QR vessel scanning and Plant Blueprint.")
        .supportedFamilies([
            .accessoryRectangular,
            .accessoryCircular,
            .systemSmall,
        ])
    }
}

private struct FieldQuickWidgetView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: "qrcode.viewfinder")
                    .font(.system(size: 20, weight: .semibold))
            }
            .widgetURL(URL(string: "com.bioversee.app://open?action=scan"))
            .containerBackground(.fill.tertiary, for: .widget)

        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Image(systemName: "qrcode.viewfinder")
                        .font(.system(size: 11, weight: .bold))
                    Text("BIOVERSEE FIELD")
                        .font(.system(size: 10, weight: .heavy, design: .monospaced))
                }
                Text("Scan QR · Loop Check")
                    .font(.system(size: 12, weight: .semibold))
                Text("Tap to scan vessel or PLC")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(URL(string: "com.bioversee.app://open?action=scan"))
            .containerBackground(.fill.tertiary, for: .widget)

        default:
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    Circle()
                        .fill(WidgetPalette.emerald)
                        .frame(width: 8, height: 8)
                    Text("Bioversee")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(WidgetPalette.ink)
                }

                Spacer(minLength: 0)

                Link(destination: URL(string: "com.bioversee.app://open?action=scan")!) {
                    HStack(spacing: 6) {
                        Image(systemName: "qrcode.viewfinder")
                            .font(.system(size: 13, weight: .semibold))
                        Text("Scan QR Tag")
                            .font(.system(size: 12.5, weight: .semibold))
                    }
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(WidgetPalette.ink)
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                }

                Link(destination: URL(string: "com.bioversee.app://open?action=blueprint")!) {
                    HStack(spacing: 6) {
                        Image(systemName: "point.3.connected.trianglepath.dotted")
                            .font(.system(size: 12, weight: .semibold))
                        Text("Blueprint Map")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(WidgetPalette.ink)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 7)
                    .background(WidgetPalette.cardFill)
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                }
            }
            .padding(12)
            .containerBackground(.white, for: .widget)
        }
    }
}
