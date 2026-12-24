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
    @State private var tab: AppTab = .devices

    /// Space content needs so it isn't covered by the floating tab pill.
    static let tabBarClearance: CGFloat = 92

    var body: some View {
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
            // Keep list/detail content clear of the floating tab bar.
            .safeAreaPadding(.bottom, keyboard.isVisible ? 0 : Self.tabBarClearance)

            if !keyboard.isVisible {
                BVTabBar(selection: $tab, unread: inbox.unread)
                    .padding(.horizontal, 14)
                    // 8pt from the physical bottom edge (into the home-indicator area).
                    .padding(.bottom, 8)
                    .ignoresSafeArea(.container, edges: .bottom)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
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
        .padding(6)
        .background(.ultraThinMaterial)
        .overlay(
            RoundedRectangle(cornerRadius: BVTheme.radiusNav, style: .continuous)
                .stroke(Color.white.opacity(0.55), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: BVTheme.radiusNav, style: .continuous))
        .shadow(color: .black.opacity(0.10), radius: 16, y: 6)
    }

    private func tabButton(
        _ value: AppTab,
        title: String,
        systemImage: String,
        badge: Int = 0
    ) -> some View {
        let active = selection == value
        return Button {
            withAnimation(.easeInOut(duration: 0.38)) { selection = value }
        } label: {
            VStack(spacing: 4) {
                ZStack(alignment: .topTrailing) {
                    Image(systemName: systemImage)
                        .font(.system(size: 18, weight: .semibold))
                    if badge > 0 {
                        Text(badge > 9 ? "9+" : "\(badge)")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(BVTheme.accent)
                            .clipShape(Capsule())
                            .offset(x: 10, y: -8)
                    }
                }
                Text(title)
                    .font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(active ? BVTheme.accent : BVTheme.textSecondary)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background {
                if active {
                    RoundedRectangle(cornerRadius: BVTheme.radiusPanel, style: .continuous)
                        .fill(BVTheme.accentSoft)
                        .matchedGeometryEffect(id: "tabThumb", in: tabThumb)
                }
            }
        }
        .buttonStyle(.plain)
    }
}
