import SwiftUI

@main
struct BioverseeApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var session = AppSession()
    @StateObject private var inbox = InboxStore()
    @StateObject private var devicesStore = DeviceStore()
    @ObservedObject private var deepLinkRouter = DeepLinkRouter.shared
    @ObservedObject private var liveActivities = LiveActivityManager.shared
    @ObservedObject private var appearance = AppearanceStore.shared
    @Environment(\.scenePhase) private var scenePhase

    @ViewBuilder
    private var rootView: some View {
        #if DEBUG
        if BlueprintDemo.isEnabled {
            // Sample plant, no login (simulator checks).
            MainTabView()
        } else {
            RootView()
        }
        #else
        RootView()
        #endif
    }

    var body: some Scene {
        WindowGroup {
            rootView
                .environmentObject(session)
                .environmentObject(inbox)
                .environmentObject(devicesStore)
                .environmentObject(deepLinkRouter)
                .environmentObject(liveActivities)
                .environmentObject(appearance)
                .tint(appearance.accentColor)
                .preferredColorScheme(.light)
                .id(appearance.accentHex)
                .onAppear {
                    #if DEBUG
                    if BlueprintDemo.isEnabled {
                        devicesStore.loadDemo()
                        inbox.loadDemo()
                        return
                    }
                    #endif
                    PushNotificationManager.shared.bind(session: session)
                    inbox.bind(session: session)
                    devicesStore.bind(session: session)
                    PushNotificationManager.shared.requestAuthorizationAndRegister()
                    Task { await appearance.loadFromCloud(userId: session.userId) }
                }
                .onOpenURL { url in
                    #if DEBUG
                    if BlueprintDemo.isEnabled { return }
                    #endif
                    Task { await session.handleIncomingURL(url) }
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL {
                        Task { await session.handleIncomingURL(url) }
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    #if DEBUG
                    if BlueprintDemo.isEnabled { return }
                    #endif
                    if phase == .active {
                        Task {
                            await session.refreshIfNeeded()
                            await inbox.refresh(announceNew: false)
                            await devicesStore.refresh(silent: true)
                            await appearance.loadFromCloud(userId: session.userId)
                        }
                    }
                }
                .onChange(of: session.accounts.count) { _, _ in
                    Task {
                        await PushNotificationManager.shared.uploadTokenToAllAccounts()
                        await inbox.refresh(announceNew: false)
                        await devicesStore.refresh(silent: true)
                    }
                }
                .onChange(of: session.userId) { _, userId in
                    Task { await appearance.loadFromCloud(userId: userId) }
                    inbox.restartRealtime()
                    devicesStore.restartRealtime()
                    Task {
                        await inbox.refresh(announceNew: false)
                        await devicesStore.refresh(silent: true)
                    }
                }
        }
    }
}
