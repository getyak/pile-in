import ActivityKit
import Foundation
import SwiftUI
import WidgetKit

@main
struct PileInActivities: WidgetBundle {
    var body: some Widget {
        AgentRunLiveActivity()
        SentRequestLiveActivity()
    }
}

struct AgentRunLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentRunActivityAttributes.self) { context in
            let phase = presentation(context)
            describePhase(phase) {
                HStack(spacing: 13) {
                    phaseGlyph(phase)
                        .font(.title3.weight(.semibold))
                        .frame(width: 44, height: 44)
                        .background(phase.tint.opacity(0.16), in: .rect(cornerRadius: 14))
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Agent run")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Color.white.opacity(0.68))
                        phaseTitle(phase)
                            .font(.headline)
                            .foregroundStyle(.white)
                    }
                    Spacer(minLength: 0)
                }
            }
            .padding(16)
            .activityBackgroundTint(Color(red: 0.09, green: 0.10, blue: 0.17))
            .activitySystemActionForegroundColor(.white)
            .widgetURL(context.attributes.url)
        } dynamicIsland: { context in
            let phase = presentation(context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label("Agent run", systemImage: "sparkles")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white.opacity(0.76))
                        .accessibilityHidden(true)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    phaseGlyph(phase)
                        .font(.headline)
                        .accessibilityHidden(true)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    describePhase(phase) {
                        phaseTitle(phase)
                            .font(.headline)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.top, 3)
                }
            } compactLeading: {
                Image(systemName: "sparkles")
                    .foregroundStyle(Color(red: 0.77, green: 0.76, blue: 1))
                    .accessibilityHidden(true)
            } compactTrailing: {
                describePhase(phase) {
                    phaseGlyph(phase).font(.body.weight(.semibold))
                }
            } minimal: {
                describePhase(phase) {
                    phaseGlyph(phase).font(.body.weight(.semibold))
                }
            }
            .keylineTint(phase.tint.opacity(0.7))
            .widgetURL(context.attributes.url)
        }
    }

    private func presentation(_ context: ActivityViewContext<AgentRunActivityAttributes>) -> Phase {
        Phase(state: context.state.phase, isStale: context.isStale)
    }

    private func phaseTitle(_ phase: Phase) -> some View {
        Text(phase.presentation.title)
            .modifier(PhaseContentTransition(transition: .opacity))
            .fixedSize(horizontal: false, vertical: true)
    }

    private func phaseGlyph(_ phase: Phase) -> some View {
        Image(systemName: phase.presentation.symbol)
            .foregroundStyle(phase.tint)
            .modifier(PhaseContentTransition(transition: .symbolEffect(.replace)))
    }

    private func describePhase(_ phase: Phase, content: () -> some View) -> some View {
        content()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("Agent run"))
            .accessibilityValue(Text(phase.presentation.title))
    }

    private struct Phase {
        let presentation: AgentRunActivityPresentation
        let tint: Color

        init(state: AgentRunPhase, isStale: Bool) {
            presentation = .init(phase: state, isStale: isStale)
            if isStale {
                tint = Color(red: 0.72, green: 0.74, blue: 0.84)
            } else {
                tint = switch state {
                case .running: Color(red: 0.74, green: 0.72, blue: 1)
                case .verifying: Color(red: 0.62, green: 0.78, blue: 1)
                case .waitingForInput: Color(red: 1, green: 0.81, blue: 0.49)
                case .blocked: Color(red: 1, green: 0.59, blue: 0.64)
                case .failed: Color(red: 1, green: 0.59, blue: 0.64)
                case .completed: Color(red: 0.62, green: 0.91, blue: 0.77)
                case .queued: Color(red: 0.78, green: 0.8, blue: 0.9)
                case .stopping, .cancelled: Color(red: 0.66, green: 0.68, blue: 0.78)
                default: Color(red: 0.72, green: 0.74, blue: 0.84)
                }
            }
        }
    }
}

private struct PhaseContentTransition: ViewModifier {
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let transition: ContentTransition

    func body(content: Content) -> some View {
        content.contentTransition(reduceMotion || luminanceReduced ? .identity : transition)
    }
}

private struct SentRequestLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SentRequestAttributes.self) { context in
            let view = RequestDisplay(context)
            HStack(spacing: 13) {
                view.icon
                VStack(alignment: .leading, spacing: 4) {
                    Text("Pile In · Agent request").font(.caption.weight(.medium)).foregroundStyle(.white.opacity(0.72))
                    view.label.font(.headline)
                }
                Spacer(minLength: 0)
                view.indicator
            }
            .padding(17)
            .activityBackgroundTint(Color(red: 0.075, green: 0.08, blue: 0.15))
            .activitySystemActionForegroundColor(.white)
            .widgetURL(SentRequestAttributes.url)
        } dynamicIsland: { context in
            let view = RequestDisplay(context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { view.icon }
                DynamicIslandExpandedRegion(.trailing) { view.indicator.padding(.top, 8) }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Pile In · Agent request").font(.caption).foregroundStyle(.secondary)
                        view.label.font(.headline)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 5)
                }
            } compactLeading: {
                Image(systemName: "paperplane.fill").foregroundStyle(view.tint).accessibilityHidden(true)
            } compactTrailing: {
                view.symbol
            } minimal: {
                view.symbol
            }
            .keylineTint(view.tint)
            .widgetURL(SentRequestAttributes.url)
        }
    }

    private struct RequestDisplay {
        let phase: SentRequestPhase
        let stale: Bool
        let date: Date

        init(_ context: ActivityViewContext<SentRequestAttributes>) {
            phase = context.state.phase
            stale = context.isStale && context.state.phase == .pending
            date = context.attributes.submitted
        }

        var tint: Color {
            if stale { return .gray }
            switch phase {
            case .pending: return Color(red: 0.70, green: 0.74, blue: 1)
            case .approved: return .mint
            case .denied: return .pink
            case .withdrawn, .expired: return .orange
            }
        }

        var label: some View {
            Text(stale ? LocalizedStringResource("Open to check status") : phase.title)
                .foregroundStyle(.white)
                .modifier(PhaseContentTransition(transition: .opacity))
        }

        var symbol: some View {
            Image(systemName: stale ? "clock.badge.questionmark" : phase.symbol)
                .foregroundStyle(tint)
                .modifier(PhaseContentTransition(transition: .symbolEffect(.replace)))
                .accessibilityLabel(Text(stale ? LocalizedStringResource("Open to check status") : phase.title))
        }

        var icon: some View {
            Image(systemName: "paperplane.fill")
                .font(.title3).foregroundStyle(tint)
                .frame(width: 40, height: 40)
                .background(tint.opacity(0.17), in: .circle)
                .accessibilityHidden(true)
        }

        @ViewBuilder var indicator: some View {
            if phase == .pending && !stale {
                Text(date, style: .timer).monospacedDigit().font(.subheadline.weight(.semibold))
                    .multilineTextAlignment(.trailing).frame(width: 78).foregroundStyle(tint)
            } else {
                symbol.font(.title3)
            }
        }
    }
}
