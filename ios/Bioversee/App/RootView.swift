import SwiftUI

struct RootView: View {
    @EnvironmentObject private var session: AppSession

    var body: some View {
        Group {
            if session.isBootstrapping {
                ZStack {
                    BVScreenBackground()
                    VStack(spacing: 14) {
                        ProgressView()
                            .tint(BVTheme.accent)
                        Text("Loading Bioversee…")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(BVTheme.textSecondary)
                    }
                }
            } else if session.isAddingAccount || !session.isSignedIn {
                LoginView()
            } else {
                MainTabView()
            }
        }
        .animation(.easeInOut(duration: 0.2), value: session.isSignedIn)
        .animation(.easeInOut(duration: 0.2), value: session.isAddingAccount)
    }
}

enum AppTab: Hashable {
    case devices
    case inbox
    case account
}

struct MainTabView: View {
    @EnvironmentObject private var inbox: InboxStore
    @EnvironmentObject private var deepLinkRouter: DeepLinkRouter
    @ObservedObject private var keyboard = KeyboardObserver.shared
    @State private var tab: AppTab = Self.initialTab
    private static var initialTab: AppTab {
        #if DEBUG
        switch BlueprintDemo.isEnabled ? BlueprintDemo.initialTab : nil {
        case "inbox": return .inbox
        case "account": return .account
        default: return .devices
        }
        #else
        return .devices
        #endif
    }

    /// Room content keeps above the bottom safe area so it ends clear of the
    /// floating tab bar (Face ID iPhones; see `TabBarMetrics` for the rest).
    static let tabBarClearance: CGFloat = TabBarMetrics(safeBottom: 34).contentClearance

    var body: some View {
        GeometryReader { geo in
            tabContent(TabBarMetrics(safeBottom: geo.safeAreaInsets.bottom))
        }
        .animation(.easeOut(duration: 0.22), value: keyboard.isVisible)
        // Don't let the system also pad for the keyboard on tab roots.
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .task {
            await inbox.refresh(announceNew: false)
        }
        .onChange(of: deepLinkRouter.pendingRoute) { _, nextRoute in
            if nextRoute != nil && tab != .devices {
                withAnimation(.easeInOut(duration: 0.25)) {
                    tab = .devices
                }
            }
        }
    }

    private func tabContent(_ metrics: TabBarMetrics) -> some View {
        ZStack(alignment: .bottom) {
            BVTheme.surface.ignoresSafeArea()

            Group {
                switch tab {
                case .devices:
                    DeviceListView()
                case .inbox:
                    NotificationsView()
                case .account:
                    AccountView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // Keep content clear of the floating tab bar.
            .safeAreaPadding(.bottom, keyboard.isVisible ? 0 : metrics.contentClearance)
            .environment(\.tabBarClearance, keyboard.isVisible ? 0 : metrics.contentClearance)

            if !keyboard.isVisible {
                BVTabBar(selection: $tab, unread: inbox.unread)
                    .frame(maxWidth: 440)
                    .padding(.horizontal, metrics.sideInset)
                    // Measured from the glass edge, not the safe area: the capsule's ends
                    // then follow the screen's rounded corners.
                    .padding(.bottom, max(0, metrics.bottomInset - metrics.safeBottom))
                    .offset(y: max(0, metrics.safeBottom - metrics.bottomInset))
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
    }
}

/// Where the floating tab bar sits. On Face ID iPhones the display corners have a
/// radius of about 55–62 pt; a 62 pt capsule inset ~26 pt from the side and bottom
/// edges runs parallel to that curve instead of poking into it.
struct TabBarMetrics {
    static let barHeight: CGFloat = 62
    /// Gap between content and the top of the bar.
    static let gap: CGFloat = 12

    let safeBottom: CGFloat

    /// From the physical bottom edge.
    var bottomInset: CGFloat { safeBottom >= 20 ? max(12, safeBottom - 8) : 12 }
    var sideInset: CGFloat { max(16, bottomInset) }
    /// Room content keeps above the bottom safe area.
    var contentClearance: CGFloat { max(0, bottomInset + Self.barHeight + Self.gap - safeBottom) }
}

private struct TabBarClearanceKey: EnvironmentKey {
    static let defaultValue: CGFloat = 0
}

extension EnvironmentValues {
    /// Bottom room (above the safe area) that the floating tab bar takes; 0 outside the tab view.
    var tabBarClearance: CGFloat {
        get { self[TabBarClearanceKey.self] }
        set { self[TabBarClearanceKey.self] = newValue }
    }
}

private struct BVTabBar: View {
    @Binding var selection: AppTab
    let unread: Int
    @Namespace private var tabThumb

    private let tabs: [(AppTab, String, String)] = [
        (.devices, "Devices", "cpu"),
        (.inbox, "Inbox", "bell"),
        (.account, "Account", "person.crop.circle"),
    ]

    var body: some View {
        HStack(spacing: 6) {
            ForEach(tabs, id: \.0) { value, title, systemImage in
                tabButton(
                    value,
                    title: title,
                    systemImage: systemImage,
                    badge: value == .inbox ? unread : 0
                )
            }
        }
        .padding(5)
        .frame(height: TabBarMetrics.barHeight)
        .background(.ultraThinMaterial)
        .overlay(Capsule().stroke(Color.white.opacity(0.60), lineWidth: 1))
        .clipShape(Capsule())
        .shadow(color: .black.opacity(0.10), radius: 14, y: 5)
    }

    private func tabButton(
        _ value: AppTab,
        title: String,
        systemImage: String,
        badge: Int = 0
    ) -> some View {
        let active = selection == value
        return Button {
            withAnimation(.easeInOut(duration: 0.34)) { selection = value }
        } label: {
            VStack(spacing: 3) {
                ZStack(alignment: .topTrailing) {
                    Image(systemName: systemImage)
                        .font(.system(size: 17, weight: .semibold))
                    if badge > 0 {
                        Text(badge > 9 ? "9+" : "\(badge)")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(BVTheme.accent)
                            .clipShape(Capsule())
                            .offset(x: 10, y: -7)
                    }
                }
                Text(title)
                    .font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(active ? BVTheme.accent : BVTheme.textSecondary)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Capsule())
            .background {
                if active {
                    Capsule()
                        .fill(BVTheme.accentSoft)
                        .matchedGeometryEffect(id: "tabThumb", in: tabThumb)
                }
            }
        }
        .buttonStyle(.plain)
    }
}
