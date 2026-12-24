import AVFoundation
import SwiftUI
import UIKit

/// In-app camera QR scanner for physical vessel & PLC cabinet stickers,
/// with torch toggle and manual tag/link entry fallback (also great on Simulator).
struct QRScannerView: View {
    @Environment(\.dismiss) private var dismiss

    let onRouteMatched: (DeepLinkRouter.Route) -> Void

    @State private var cameraAuth: AVAuthorizationStatus = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var torchOn = false
    @State private var manualEntry = ""
    @State private var feedbackError: String?
    @State private var didMatch = false
    @FocusState private var manualFocused: Bool

    private var cameraAvailable: Bool {
        AVCaptureDevice.default(for: .video) != nil
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if cameraAvailable && cameraAuth == .authorized {
                QRCameraPreviewRepresentable(
                    torchOn: torchOn,
                    onCodeScanned: handleScannedCode
                )
                .ignoresSafeArea()

                reticleOverlay
            } else {
                fallbackCameraState
            }

            VStack(spacing: 0) {
                topBar
                Spacer()
                bottomCard
            }
        }
        .task {
            await requestCameraIfNeeded()
        }
    }

    private var topBar: some View {
        HStack(spacing: 12) {
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 38, height: 38)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close scanner")

            Spacer()

            Text("Scan Equipment QR")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.white)

            Spacer()

            if cameraAvailable && cameraAuth == .authorized && hasTorch {
                Button {
                    torchOn.toggle()
                } label: {
                    Image(systemName: torchOn ? "flashlight.on.fill" : "flashlight.off.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(torchOn ? Color.yellow : Color.white)
                        .frame(width: 38, height: 38)
                        .background(.ultraThinMaterial, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Toggle flashlight")
            } else {
                Color.clear.frame(width: 38, height: 38)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
    }

    private var reticleOverlay: some View {
        GeometryReader { geo in
            let boxSize = min(geo.size.width * 0.66, 260)
            ZStack {
                Color.black.opacity(0.38)
                    .mask(
                        ZStack {
                            Rectangle().fill(.white)
                            RoundedRectangle(cornerRadius: 24, style: .continuous)
                                .fill(.black)
                                .frame(width: boxSize, height: boxSize)
                                .offset(y: -36)
                        }
                        .compositingGroup()
                        .luminanceToAlpha()
                    )

                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.85), lineWidth: 2.2)
                    .frame(width: boxSize, height: boxSize)
                    .offset(y: -36)
                    .overlay(
                        Image(systemName: "qrcode.viewfinder")
                            .font(.system(size: 32, weight: .light))
                            .foregroundStyle(Color.white.opacity(0.35))
                            .offset(y: -36)
                    )
            }
        }
        .allowsHitTesting(false)
    }

    private var fallbackCameraState: some View {
        VStack(spacing: 14) {
            Image(systemName: "qrcode.viewfinder")
                .font(.system(size: 46, weight: .light))
                .foregroundStyle(Color.white.opacity(0.75))

            Text(cameraAvailable ? "Camera Access Needed" : "Camera Unavailable on Simulator")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(.white)

            Text(
                cameraAvailable
                    ? "Allow camera access in Settings to scan QR stickers on bioreactors and PLC cabinets, or enter a P&ID tag below."
                    : "Enter a P&ID tag (e.g. BR-101 or PLC-101) or paste a Bioversee QR link below to jump straight to Controls or Loop Check."
            )
            .font(.system(size: 13))
            .foregroundStyle(Color.white.opacity(0.72))
            .multilineTextAlignment(.center)
            .padding(.horizontal, 32)

            if cameraAvailable && (cameraAuth == .denied || cameraAuth == .restricted) {
                Button {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                } label: {
                    Text("Open iOS Settings")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.black)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 9)
                        .background(Color.white, in: Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .offset(y: -40)
    }

    private var bottomCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "bolt.horizontal.circle.fill")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(BVTheme.accent)
                Text("Point at a vessel sticker for Controls or a cabinet sticker for Loop Check.")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(BVTheme.text)
            }

            HStack(spacing: 8) {
                TextField("Or type tag / QR link (e.g. BR-101)", text: $manualEntry)
                    .font(.system(size: 13, weight: .medium, design: .monospaced))
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .focused($manualFocused)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 9)
                    .background(BVTheme.fill)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .onSubmit { submitManualEntry() }

                Button {
                    submitManualEntry()
                } label: {
                    Text("Open")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(BVTheme.accent)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                .buttonStyle(.plain)
                .disabled(manualEntry.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }

            if let feedbackError {
                Text(feedbackError)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(BVTheme.danger)
            }
        }
        .padding(16)
        .background(BVTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.horizontal, 14)
        .padding(.bottom, 14)
    }

    private var hasTorch: Bool {
        AVCaptureDevice.default(for: .video)?.hasTorch == true
    }

    private func requestCameraIfNeeded() async {
        guard cameraAvailable else { return }
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        cameraAuth = status
        if status == .notDetermined {
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            cameraAuth = granted ? .authorized : .denied
        }
    }

    private func handleScannedCode(_ raw: String) {
        guard !didMatch else { return }
        if let url = URL(string: raw), let route = DeepLinkRouter.parse(url: url) {
            completeMatch(route)
            return
        }
        if DeepLinkRouter.shared.handle(scannedText: raw),
           let route = DeepLinkRouter.shared.pendingRoute
        {
            DeepLinkRouter.shared.pendingRoute = nil
            completeMatch(route)
            return
        }
        feedbackError = "Unrecognized QR code. Scan a Bioversee vessel or PLC cabinet label."
    }

    private func submitManualEntry() {
        feedbackError = nil
        let raw = manualEntry.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return }
        if DeepLinkRouter.shared.handle(scannedText: raw),
           let route = DeepLinkRouter.shared.pendingRoute
        {
            DeepLinkRouter.shared.pendingRoute = nil
            completeMatch(route)
        } else {
            feedbackError = "Enter a valid P&ID tag (like BR-101) or Bioversee QR URL."
        }
    }

    private func completeMatch(_ route: DeepLinkRouter.Route) {
        didMatch = true
        torchOn = false
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        dismiss()
        onRouteMatched(route)
    }
}

// MARK: - AVFoundation Camera Preview Wrapper

private struct QRCameraPreviewRepresentable: UIViewControllerRepresentable {
    var torchOn: Bool
    var onCodeScanned: (String) -> Void

    func makeUIViewController(context: Context) -> QRCameraViewController {
        let controller = QRCameraViewController()
        controller.onCodeScanned = onCodeScanned
        return controller
    }

    func updateUIViewController(_ uiViewController: QRCameraViewController, context: Context) {
        uiViewController.onCodeScanned = onCodeScanned
        uiViewController.setTorch(torchOn)
    }
}

private final class QRCameraViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onCodeScanned: ((String) -> Void)?

    private let captureSession = AVCaptureSession()
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private let sessionQueue = DispatchQueue(label: "com.bioversee.qrscanner")
    private var lastReportedPayload: String?
    private var lastReportedTime: Date = .distantPast

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let layer = AVCaptureVideoPreviewLayer(session: captureSession)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.bounds
        view.layer.addSublayer(layer)
        previewLayer = layer

        sessionQueue.async { [weak self] in
            self?.configureSession()
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        sessionQueue.async { [weak self] in
            guard let self, !self.captureSession.isRunning else { return }
            self.captureSession.startRunning()
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        sessionQueue.async { [weak self] in
            guard let self, self.captureSession.isRunning else { return }
            self.captureSession.stopRunning()
        }
    }

    func setTorch(_ enabled: Bool) {
        guard let device = AVCaptureDevice.default(for: .video), device.hasTorch else { return }
        do {
            try device.lockForConfiguration()
            device.torchMode = enabled ? .on : .off
            device.unlockForConfiguration()
        } catch {
            // Ignore torch errors on unsupported hardware
        }
    }

    private func configureSession() {
        guard let videoDevice = AVCaptureDevice.default(for: .video),
              let videoInput = try? AVCaptureDeviceInput(device: videoDevice),
              captureSession.canAddInput(videoInput)
        else { return }

        captureSession.beginConfiguration()
        captureSession.addInput(videoInput)

        let metadataOutput = AVCaptureMetadataOutput()
        if captureSession.canAddOutput(metadataOutput) {
            captureSession.addOutput(metadataOutput)
            metadataOutput.setMetadataObjectsDelegate(self, queue: .main)
            if metadataOutput.availableMetadataObjectTypes.contains(.qr) {
                metadataOutput.metadataObjectTypes = [.qr]
            }
        }
        captureSession.commitConfiguration()
        captureSession.startRunning()
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard let readable = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              readable.type == .qr,
              let value = readable.stringValue,
              !value.isEmpty
        else { return }

        let now = Date()
        if value == lastReportedPayload && now.timeIntervalSince(lastReportedTime) < 1.8 {
            return
        }
        lastReportedPayload = value
        lastReportedTime = now
        onCodeScanned?(value)
    }
}
