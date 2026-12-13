import AVFoundation
import Observation
import Speech
import SwiftUI
import UIKit

struct RoomChatDictationButton: View {
    var inputPress: RoomDictationPressGesture.Event? = nil
    let isEnabled: Bool
    @Binding var isDictating: Bool
    let onTranscript: @MainActor (String) -> Void
    let onFailure: @MainActor (String) -> Void

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dictation = RoomChatDictation()
    @State private var press: RoomDictationPress?

    private var isCancelling: Bool { press?.isCancelling == true }
    private var offersLanguages: Bool {
        dictation.needsLanguageChoice || (press == nil && !dictation.isHeld && dictation.phase == .recording)
    }

    var body: some View {
        control
        .onChange(of: inputPress) { _, event in
            if let event { handlePress(event) }
        }
        .onChange(of: dictation.phase) { _, phase in
            isDictating = phase != .idle
            if phase == .idle { press = nil }
        }
        .onChange(of: isEnabled) { _, enabled in
            if !enabled { dictation.cancel() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                dictation.cancel()
            } else if phase == .inactive {
                dictation.interrupt()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification).receive(on: RunLoop.main)) { notice in
            guard let value = notice.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  AVAudioSession.InterruptionType(rawValue: value) == .began else { return }
            dictation.interrupt()
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.mediaServicesWereResetNotification).receive(on: RunLoop.main)) { _ in
            dictation.interrupt()
        }
        .onReceive(NotificationCenter.default.publisher(for: .AVAudioEngineConfigurationChange).receive(on: RunLoop.main)) { notice in
            if let engine = notice.object as? AVAudioEngine { dictation.handleConfigurationChange(engine) }
        }
        .onDisappear {
            dictation.cancel()
            isDictating = false
        }
    }

    private var control: some View {
        Button(action: toggle) {
            Group {
                switch dictation.phase {
                case .idle:
                    Image(systemName: "mic.fill")
                case .authorizing, .finishing:
                    ProgressView().tint(RoomTheme.accent)
                case .recording:
                    Image(systemName: isCancelling ? "xmark" : press == nil ? "stop.fill" : "waveform")
                }
            }
            .contentTransition(.symbolEffect(.replace))
            .font(.body.weight(.semibold))
            .frame(width: 44, height: 44)
            .foregroundStyle(isCancelling ? Color.white : dictation.phase == .recording ? RoomTheme.onAccent : RoomTheme.accent)
            .background {
                Circle().fill(dictation.phase == .recording
                    ? (isCancelling ? Color.red : RoomTheme.actionFill) : RoomTheme.secondarySurface)
                    .padding(dictation.phase == .recording ? 0 : 4)
            }
            .contentShape(.rect)
            .opacity(isEnabled ? 1 : 0.38)
        }
        .buttonStyle(RoomSendButtonStyle())
        .gesture(RoomDictationPressGesture(handlePress))
        .disabled(!isEnabled || scenePhase != .active || dictation.phase == .finishing)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityValue(dictation.phase == .idle ? Text("") : Text(statusTitle))
        .accessibilityHint("Touch and hold to speak, or activate to start and stop.")
        .accessibilityIdentifier("room-chat-dictation")
        .accessibilityAction(named: Text("Dictate in English")) { start(locale: Locale(identifier: "en-US")) }
        .accessibilityAction(named: Text("Dictate in Mandarin")) { start(locale: Locale(identifier: "zh-CN")) }
        .overlay(alignment: .topTrailing) {
            if dictation.phase != .idle || dictation.needsLanguageChoice {
                status
                    .alignmentGuide(.top) { $0[.bottom] + 10 }
                    .transition(reduceMotion ? .identity : .opacity.combined(with: .offset(y: 6)))
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.19), value: dictation.phase)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.19), value: dictation.needsLanguageChoice)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: isCancelling)
        .sensoryFeedback(trigger: dictation.phase) { _, phase in phase == .recording ? .impact(weight: .light) : nil }
        .sensoryFeedback(trigger: isCancelling) { _, cancelling in cancelling ? .selection : nil }
    }

    private var status: some View {
        HStack(spacing: 10) {
            Image(systemName: isCancelling ? "xmark.circle.fill" : "waveform")
                .font(.body.weight(.semibold))
                .foregroundStyle(isCancelling ? .red : RoomTheme.accent)
                .symbolEffect(.variableColor.iterative, isActive: !reduceMotion && dictation.phase == .recording && !isCancelling)
            VStack(alignment: .leading, spacing: 2) {
                Text(statusTitle).font(.subheadline.weight(.semibold))
                if press != nil, !isCancelling, dictation.phase == .recording {
                    Text("Slide up to cancel").font(.caption).foregroundStyle(.secondary)
                }
            }
            if offersLanguages {
                Menu {
                    Button("Dictate in English") { restart(locale: Locale(identifier: "en-US")) }
                    Button("Dictate in Mandarin") { restart(locale: Locale(identifier: "zh-CN")) }
                } label: {
                    Image(systemName: "globe")
                        .font(.body.weight(.medium))
                        .foregroundStyle(RoomTheme.accent)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel("Dictation language")
                .accessibilityIdentifier("room-dictation-language")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .background(.regularMaterial, in: .rect(cornerRadius: 17))
        .overlay { RoundedRectangle(cornerRadius: 17).strokeBorder(RoomTheme.incomingOutline) }
        .frame(maxWidth: 248)
        .fixedSize()
        .allowsHitTesting(offersLanguages)
        .accessibilityHidden(!offersLanguages)
        .accessibilityIdentifier("room-dictation-status")
    }

    private var statusTitle: LocalizedStringKey {
        switch dictation.phase {
        case .idle: "Dictation language"
        case .authorizing: "Checking microphone access…"
        case .finishing: "Preparing draft…"
        case .recording:
            if isCancelling { "Release to cancel" }
            else if press != nil { "Release to insert" }
            else { "Listening…" }
        }
    }

    private var accessibilityLabel: LocalizedStringKey {
        switch dictation.phase {
        case .idle: "Start dictation"
        case .authorizing: "Cancel dictation"
        case .recording: "Stop dictation"
        case .finishing: "Finishing dictation"
        }
    }

    private func toggle() {
        switch dictation.phase {
        case .idle: start(locale: Self.preferredLocale)
        case .authorizing: dictation.cancel()
        case .recording: dictation.stop()
        case .finishing: break
        }
    }

    private func start(locale: Locale, whilePressed: Bool = false) {
        guard isEnabled, scenePhase == .active else { return }
        dictation.start(locale: locale, mode: whilePressed ? .hold : .tap, onTranscript: onTranscript, onFailure: onFailure)
        isDictating = dictation.phase != .idle
    }

    private func restart(locale: Locale) {
        guard offersLanguages else { return }
        dictation.cancel()
        start(locale: locale)
    }

    private func handlePress(_ event: RoomDictationPressGesture.Event) {
        switch event {
        case .began(let y):
            guard isEnabled, scenePhase == .active, dictation.phase == .idle else { return }
            press = RoomDictationPress(startY: y)
            start(locale: Self.preferredLocale, whilePressed: true)
        case .changed(let y):
            guard var current = press else { return }
            if current.update(y: y) != press?.isCancelling { press = current }
        case .ended(let y):
            guard var current = press else { return }
            press = nil
            dictation.releaseHold(discard: current.update(y: y))
        case .cancelled:
            guard press != nil else { return }
            press = nil
            dictation.releaseHold(discard: true)
        }
    }

    private static var preferredLocale: Locale {
        let keyboard = UIApplication.shared.connectedScenes.lazy
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }
            .compactMap { $0.keyWindow?.dictationInputLanguage }
            .first
        if let keyboard, let code = Locale.Language(identifier: keyboard).languageCode?.identifier,
           (2...3).contains(code.count) {
            return Locale(identifier: keyboard)
        }
        return Locale.preferredLanguages.first.map { Locale(identifier: $0) } ?? .autoupdatingCurrent
    }
}

struct RoomDictationPressGesture: UIGestureRecognizerRepresentable {
    enum Event: Equatable {
        case began(Double), changed(Double), ended(Double), cancelled
    }

    let action: @MainActor (Event) -> Void

    init(_ action: @escaping @MainActor (Event) -> Void) {
        self.action = action
    }

    func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let recognizer = UILongPressGestureRecognizer()
        recognizer.minimumPressDuration = 0.22
        return recognizer
    }

    func handleUIGestureRecognizerAction(_ recognizer: UILongPressGestureRecognizer, context: Context) {
        let y = Double(recognizer.location(in: nil).y)
        switch recognizer.state {
        case .began: action(.began(y))
        case .changed: action(.changed(y))
        case .ended: action(.ended(y))
        case .cancelled, .failed: action(.cancelled)
        default: break
        }
    }
}

private extension UIView {
    var dictationInputLanguage: String? {
        if isFirstResponder { return textInputMode?.primaryLanguage }
        return subviews.lazy.compactMap { $0.dictationInputLanguage }.first
    }
}

@MainActor
@Observable
private final class RoomChatDictation {
    enum Phase {
        case idle, authorizing, recording, finishing
    }

    private enum Failure {
        case microphonePermission, speechPermission, unsupported, unavailable
        case languageUnavailable, noInput, interrupted, noSpeech, recognition

        var message: String {
            switch self {
            case .microphonePermission: String(localized: "Allow microphone access in Settings to dictate messages.")
            case .speechPermission: String(localized: "Allow speech recognition in Settings to dictate messages.")
            case .unsupported: String(localized: "On-device dictation is unavailable for this language.")
            case .unavailable, .languageUnavailable: String(localized: "On-device dictation is temporarily unavailable.")
            case .noInput: String(localized: "Couldn’t start the microphone.")
            case .interrupted: String(localized: "Dictation was interrupted.")
            case .noSpeech: String(localized: "No speech was recognized.")
            case .recognition: String(localized: "Couldn’t recognize speech on this device.")
            }
        }
    }

    private struct AudioConfiguration {
        let category: AVAudioSession.Category
        let mode: AVAudioSession.Mode
        let policy: AVAudioSession.RouteSharingPolicy
        let options: AVAudioSession.CategoryOptions
    }

    private static weak var activeCapture: RoomChatDictation?
    private(set) var phase: Phase = .idle
    private(set) var needsLanguageChoice = false
    @ObservationIgnored private var sessionID: UUID?
    @ObservationIgnored private var onTranscript: (@MainActor (String) -> Void)?
    @ObservationIgnored private var onFailure: (@MainActor (String) -> Void)?
    @ObservationIgnored private var latestTranscript = ""
    @ObservationIgnored private(set) var isHeld = false
    @ObservationIgnored private var completionWhileHeld: Failure?
    @ObservationIgnored private var authorization: Task<Void, Never>?
    @ObservationIgnored private var finishDeadline: Task<Void, Never>?
    @ObservationIgnored private var recognizer: SFSpeechRecognizer?
    @ObservationIgnored private var recognition: SFSpeechRecognitionTask?
    @ObservationIgnored private var input: RoomDictationAudioInput?
    @ObservationIgnored private var engine: AVAudioEngine?
    @ObservationIgnored private var previousAudioConfiguration: AudioConfiguration?
    @ObservationIgnored private var activatedAudioSession = false

    isolated deinit { releaseResources() }

    func start(locale: Locale, mode: RoomDictationStart, onTranscript: @escaping @MainActor (String) -> Void,
               onFailure: @escaping @MainActor (String) -> Void) {
        guard phase == .idle else { return }
        let id = UUID()
        sessionID = id
        needsLanguageChoice = false
        isHeld = mode == .hold
        self.onTranscript = onTranscript
        self.onFailure = onFailure
        phase = .authorizing
        if AVAudioApplication.shared.recordPermission == .granted, SFSpeechRecognizer.authorizationStatus() == .authorized {
            beginCapture(id, locale: locale, mode: mode, afterPermissionPrompt: false)
            return
        }
        authorization = Task { [weak self] in
            let microphoneAllowed = await AVAudioApplication.requestRecordPermission()
            guard !Task.isCancelled, self?.sessionID == id else { return }
            guard microphoneAllowed else {
                self?.complete(id, failure: .microphonePermission)
                return
            }
            let speechStatus = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { @Sendable status in
                    continuation.resume(returning: status)
                }
            }
            guard !Task.isCancelled, self?.sessionID == id else { return }
            guard speechStatus == .authorized else {
                self?.complete(id, failure: .speechPermission)
                return
            }
            self?.beginCapture(id, locale: locale, mode: mode, afterPermissionPrompt: true)
        }
    }

    func releaseHold(discard: Bool) {
        guard isHeld, phase == .recording else { return }
        if discard {
            cancel()
        } else {
            stop()
        }
    }

    func stop() {
        guard phase == .recording, let sessionID else { return }
        if let completionWhileHeld {
            complete(sessionID, failure: completionWhileHeld)
            return
        }
        phase = .finishing
        stopMicrophone()
        recognition?.finish()
        finishDeadline = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            self?.complete(sessionID, failure: .noSpeech)
        }
    }

    func interrupt() {
        guard phase == .recording, let sessionID else { return }
        if isHeld { cancel() }
        else { complete(sessionID, failure: .interrupted) }
    }

    func handleConfigurationChange(_ engine: AVAudioEngine) {
        if engine === self.engine, !engine.isRunning { interrupt() }
    }

    func cancel() {
        sessionID = nil
        releaseResources()
        latestTranscript = ""
        isHeld = false
        needsLanguageChoice = false
        completionWhileHeld = nil
        onTranscript = nil
        onFailure = nil
        phase = .idle
    }

    private func releaseResources() {
        authorization?.cancel()
        authorization = nil
        finishDeadline?.cancel()
        finishDeadline = nil
        stopMicrophone()
        recognition?.cancel()
        recognition = nil
        recognizer = nil
        if Self.activeCapture === self { Self.activeCapture = nil }
    }

    private func beginCapture(_ id: UUID, locale: Locale, mode: RoomDictationStart, afterPermissionPrompt: Bool) {
        // An authorization sheet can take over the original touch. A new hold is required once it closes.
        guard mode.permitsCapture(afterPermissionPrompt: afterPermissionPrompt,
                                  isForeground: UIApplication.shared.applicationState == .active) else {
            cancel()
            if mode == .hold, afterPermissionPrompt {
                AccessibilityNotification.Announcement(String(localized: "Microphone ready. Hold again to speak.")).post()
            }
            return
        }
        guard Self.activeCapture == nil else {
            complete(id, failure: .unavailable)
            return
        }
        Self.activeCapture = self
        let language = locale.language.languageCode
        let fallback: String?
        switch language?.identifier {
        case "en": fallback = "en-US"
        case "zh": fallback = locale.language.script?.identifier == "Hant" ? "zh-TW" : "zh-CN"
        default: fallback = nil
        }
        let requested = locale.identifier(.bcp47)
        let candidates = [requested, fallback == requested ? nil : fallback].compactMap { $0 }
            .compactMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) }
            .filter { $0.supportsOnDeviceRecognition && $0.locale.language.languageCode == language }
        guard let recognizer = candidates.first(where: \.isAvailable) else {
            complete(id, failure: candidates.isEmpty ? .unsupported : .languageUnavailable)
            return
        }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        let input = RoomDictationAudioInput(request: request)
        do {
            try configureAudioSession()
            let engine = AVAudioEngine()
            let node = engine.inputNode
            let format = node.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else {
                complete(id, failure: .noInput)
                return
            }
            let bufferSize = AVAudioFrameCount(format.sampleRate / 5)
            if #available(iOS 27, *) {
                try node.installAudioTap(onBus: 0, bufferSize: bufferSize, format: nil) { buffer, _ in
                    input.append(AVAudioPCMBuffer(copying: buffer))
                }
            } else {
                node.installTap(onBus: 0, bufferSize: bufferSize, format: nil) { @Sendable buffer, _ in
                    input.append(buffer)
                }
            }
            self.recognizer = recognizer
            self.input = input
            self.engine = engine
            recognition = recognizer.recognitionTask(with: request) { @Sendable [weak self] result, error in
                let transcript = result?.bestTranscription.formattedString
                let isFinal = result?.isFinal ?? false
                let failed = error != nil
                DispatchQueue.main.async { self?.receive(id, transcript: transcript, isFinal: isFinal, failed: failed) }
            }
            try engine.start()
            phase = .recording
        } catch {
            complete(id, failure: .noInput)
        }
    }

    private func configureAudioSession() throws {
        let audio = AVAudioSession.sharedInstance()
        let previous = AudioConfiguration(category: audio.category, mode: audio.mode, policy: audio.routeSharingPolicy, options: audio.categoryOptions)
        try audio.setCategory(.record, mode: .measurement)
        previousAudioConfiguration = previous
        try audio.setActive(true)
        activatedAudioSession = true
    }

    private func stopMicrophone() {
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            self.engine = nil
        }
        input?.finish()
        input = nil
        if let previousAudioConfiguration {
            let audio = AVAudioSession.sharedInstance()
            if activatedAudioSession { try? audio.setActive(false, options: .notifyOthersOnDeactivation) }
            try? audio.setCategory(previousAudioConfiguration.category, mode: previousAudioConfiguration.mode,
                                   policy: previousAudioConfiguration.policy, options: previousAudioConfiguration.options)
            self.previousAudioConfiguration = nil
            activatedAudioSession = false
        }
    }

    private func receive(_ id: UUID, transcript: String?, isFinal: Bool, failed: Bool) {
        guard id == sessionID else { return }
        if let transcript = transcript?.trimmingCharacters(in: .whitespacesAndNewlines), !transcript.isEmpty {
            latestTranscript = transcript
        }
        if isFinal || failed {
            let failure: Failure = isFinal ? .noSpeech : .recognition
            if isHeld, phase == .recording {
                completionWhileHeld = failure
                stopMicrophone()
            } else {
                complete(id, failure: failure)
            }
        }
    }

    private func complete(_ id: UUID, failure: Failure) {
        guard id == sessionID else { return }
        let transcript = latestTranscript
        let onTranscript = onTranscript
        let onFailure = onFailure
        cancel()
        if transcript.isEmpty {
            needsLanguageChoice = failure == .unsupported || failure == .languageUnavailable
            onFailure?(failure.message)
        } else {
            onTranscript?(transcript)
        }
    }
}

// The tap runs on an audio thread. Stop accepting buffers before telling Speech that audio has ended.
private final class RoomDictationAudioInput: @unchecked Sendable {
    private let request: SFSpeechAudioBufferRecognitionRequest
    private let lock = NSLock()
    private var acceptingAudio = true

    init(request: SFSpeechAudioBufferRecognitionRequest) { self.request = request }

    func append(_ buffer: AVAudioPCMBuffer) {
        lock.withLock {
            if acceptingAudio { request.append(buffer) }
        }
    }

    func finish() {
        lock.withLock {
            acceptingAudio = false
            request.endAudio()
        }
    }
}
