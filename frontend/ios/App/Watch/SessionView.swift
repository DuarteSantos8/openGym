import SwiftUI
import WatchKit

/*
 * A running workout, as one screen with pages side by side, like Apple's Workout:
 *
 *   Overview  ←  Set  →  …
 *
 * The set page is where the workout happens: the set up next, the rest after it, a hold while it
 * runs. Swipe right for the Overview: every exercise with its sets, a tap jumps there, and Finish
 * is a hold at its bottom, so a workout never ends on a stray tap. After the last set the Overview
 * comes up by itself, unless that set can still be rated: then it waits on the done panel. With
 * the wrist down the screen goes back to the set page.
 */
enum SessionTab: Hashable {
    case overview, set, metrics, music
}

struct SessionView: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        NavigationStack {
            TabView(selection: $store.tab) {
                OverviewPage().modifier(DemoEnvironment()).tag(SessionTab.overview)
                LivePage().modifier(DemoEnvironment()).tag(SessionTab.set)
                MetricsStack(health: store.health).tag(SessionTab.metrics)
                MusicPage().tag(SessionTab.music)
            }
            .tabViewStyle(.page)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { SessionBadges().environmentObject(store) }
            }
            .overlay(alignment: .bottom) {
                ZStack {
                    if store.prFlash && !dimmed {
                        HStack(spacing: 4) {
                            Image(systemName: "star.fill").font(.system(size: 10, weight: .bold))
                            Text("New record")
                                .font(.system(.caption2, design: .rounded).weight(.bold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                        }
                        .foregroundStyle(Theme.onGreen)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(Theme.yellow))
                        .shadow(color: .black.opacity(0.65), radius: 6, y: 2)
                        .padding(.bottom, 16)
                        .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.9)))
                        .allowsHitTesting(false)
                    }
                }
                .animation(Motion.fade(reduceMotion, dimmed), value: store.prFlash)
            }
        }
        .onChange(of: store.prFlash) { on in
            if #available(watchOS 10, *), on {
                AccessibilityNotification.Announcement(store.L("New record")).post()
            }
        }
        // Wrist down on the Overview: the set is what the next glance is for.
        .onChange(of: dimmed) { down in
            if down && (store.tab == .overview || store.tab == .music) { store.tab = .set }
        }
    }
}

/// Beside the clock: whether sets wait for the phone, and the heart rate. Not on the rest page:
/// it ignores the top safe area (the countdown sits there) and shows both itself.
struct SessionBadges: View {
    @EnvironmentObject var store: SessionStore

    var body: some View {
        if !(store.tab == .set && store.restPanel) {
            HStack(spacing: 4) {
                if store.tab == .set { SetPill() }
                SyncPill()
                // Metrics shows the heart rate big itself.
                if store.show.showHr && store.tab != .metrics { HeartRateBadge(health: store.health) }
            }
        }
    }
}

/// The set up next as Apple Workout shows it beside the clock: "2/4" in the accent, on a glass pill.
struct SetPill: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        if let ref = store.shownRef, let e = store.shownEntry, e.sets.indices.contains(ref.set) {
            let place = SetNav.place(e, ref.set)
            Text(verbatim: "\(place.n)/\(place.of)")
                .font(.system(size: 17, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(accent.opacity(dimmed ? 0.75 : 1))
                .lineLimit(1)
                .padding(.horizontal, 7).padding(.vertical, 3)
                // Its own size: squeezed beside the heart rate in one toolbar item, watchOS 26 cut it to "..." (#1414).
                .fixedSize()
                .background(Capsule().fill(dimmed ? Color.clear : accent.opacity(0.22)))
                .accessibilityLabel(Text("Set \(Int64(place.n)) of \(Int64(place.of))"))
        }
    }
}

/// Sets on their way to the iPhone: an arrow and how many, quiet but there; the phone crossed out
/// while it is out of reach. Nothing at all once everything arrived.
struct SyncPill: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.isLuminanceReduced) private var dimmed
    @State private var showWaiting = false

    var body: some View {
        let state = store.sync
        let visible = state.count > 0 && (store.isDemo || state == .away(state.count) || showWaiting)
        Group {
            if visible {
                HStack(spacing: 2) {
                    Image(systemName: state == .away(state.count) ? "iphone.slash" : "arrow.up")
                        .font(.system(size: 11, weight: .bold))
                    Text(verbatim: "\(state.count)").font(.system(size: 13, weight: .semibold, design: .rounded).monospacedDigit())
                }
                .foregroundStyle(Theme.orange)
                .padding(.horizontal, 5)
                .frame(minHeight: 16)
                .background(Capsule().fill(dimmed ? Color.clear : Theme.orange.opacity(0.18)))
                .overlay(Capsule().stroke(Theme.orange.opacity(0.6), lineWidth: dimmed ? 1 : 0))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text("Waiting to sync"))
                .accessibilityValue(Text(verbatim: "\(state.count)"))
            }
        }
        // Only surface waiting-to-sync after 1.8 s so normal fast acks on wrist taps never flash ↑ 1.
        .task(id: state) {
            if case .waiting = state, !store.isDemo {
                showWaiting = false
                try? await Task.sleep(nanoseconds: 1_800_000_000)
                if !Task.isCancelled { showWaiting = true }
            } else {
                showWaiting = false
            }
        }
    }
}

/// The same in words, for the Overview, the start screen and the summary: "All synced", or
/// "Waiting to sync 3" and, with the phone away, "iPhone out of reach". The count comes after the
/// words, so no language needs a plural for it.
struct SyncLine: View {
    @EnvironmentObject var store: SessionStore
    /// Say "All synced" too (the Overview, the summary); the start screen only speaks up when sets wait.
    var showSynced = true
    @Environment(\.accent) private var accent

    var body: some View {
        let state = store.sync
        if state.count > 0 {
            VStack(alignment: .leading, spacing: 0) {
                Label {
                    Text("Waiting to sync") + Text(verbatim: " \(state.count)")
                } icon: {
                    Image(systemName: "arrow.up.circle")
                }
                .foregroundStyle(Theme.orange)
                if state == .away(state.count) {
                    Text("iPhone out of reach").foregroundStyle(Theme.label2)
                }
            }
            .font(.system(.caption2, design: .rounded))
            .accessibilityElement(children: .combine)
        } else if showSynced && store.heardFromPhone {
            Label { Text("All synced") } icon: { Image(systemName: "checkmark.circle") }
                .font(.system(.caption2, design: .rounded))
                .foregroundStyle(Theme.label2)
        }
    }
}

/// The set page: the set up next, or the rest after one, or a hold while it runs. Each comes in
/// with a short fade (the rest is an entrance), never a cut.
struct LivePage: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var dimmed

    private enum Panel: Hashable { case count, hold, fix, rest, set, done }

    private var panel: Panel {
        if store.holdCountFrom != nil { return .count }
        if store.holdEndsAt != nil { return .hold }
        if store.viewing != nil { return .fix }
        if store.restPanel { return .rest }
        return store.entry != nil ? .set : .done
    }

    private var isWarmup: Bool {
        guard let ref = store.shownRef, let e = store.shownEntry, e.sets.indices.contains(ref.set) else { return false }
        return e.sets[ref.set].warmup
    }

    @ViewBuilder private var aura: some View {
        switch panel {
        case .hold:
            if !dimmed, store.tab == .set, let end = store.holdEndsAt {
                TimelineView(.periodic(from: store.holdStartedAt ?? end, by: 1)) { ctx in
                    let close = end.timeIntervalSince(ctx.date) <= 5
                    BezelAura(color: close ? Theme.orange : Theme.teal, opacity: close ? 0.40 : 0.34, mask: .full)
                }
            }
        case .rest:
            BezelAura(color: accent, opacity: 0.34, mask: .full)
        case .set, .fix:
            BezelAura(color: isWarmup ? Theme.warmup : accent, opacity: isWarmup ? 0.32 : 0.28, mask: .top)
        case .count:
            BezelAura(color: accent, opacity: 0.28, mask: .top)
        case .done:
            BezelAura(color: accent, opacity: 0.28, mask: .top)
        }
    }

    var body: some View {
        ZStack {
            aura
            switch panel {
            case .count:
                if let from = store.holdCountFrom {
                    CountdownView(from: from, label: Text("Start hold"), start: { store.startHold(auto: true) }, cancel: { store.stopHoldCount() })
                        .transition(.opacity)
                }
            case .hold:
                if let end = store.holdEndsAt { HoldView(end: end).transition(.opacity) }
            case .rest:
                if let end = store.restEndsAt { RestView(end: end).transition(.opacity) }
            case .fix, .set:
                SetPanel().transition(.opacity)
            case .done:
                AllDonePanel().transition(.opacity)
            }
        }
        .animation(Motion.fade(reduceMotion, dimmed), value: panel)
        .animation(Motion.fade(reduceMotion, dimmed), value: isWarmup)
    }
}

/// Past the last set: say so, and point at the Overview's Finish.
struct AllDonePanel: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }

    var body: some View {
        let rate = store.canRateLast
        VStack(spacing: rate ? 4 : 8) {
            Spacer(minLength: 4)
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: rate ? 28 : 40))
                .foregroundStyle(accent)
                .accessibilityHidden(true)
            Text("All sets done")
                .font(.system(.title3, design: .rounded).weight(.bold))
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
            // No rest follows the last set, so its effort is rated here, with the rest's own chips.
            if rate {
                EffortChips(label: true, tall: false).opacity(dimmed ? 0 : 1).allowsHitTesting(!dimmed)
            }
            Spacer(minLength: 4)
            Button { if store.touchAllowed { store.tab = .overview } } label: {
                Label { Text("Finish workout") } icon: { Image(systemName: "flag.checkered") }
            }
            .buttonStyle(PrimaryButtonStyle())
        }
        .padding(.horizontal, 6)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }
}

/* ---------- the Overview ---------- */

struct OverviewPage: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent
    @State private var confirmDiscard = false

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView {
            if let w = store.workout {
                VStack(alignment: .leading, spacing: 4) {
                    // The workout's name sits in the screen's top corner, where the round display bites
                    // (a Series 12 42 mm cut it, mail 11-12): the system's own inset for this case
                    // size, three lines, and a little smaller before it is cut.
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: w.name)
                            .font(.system(.headline, design: .rounded))
                            .lineLimit(3)
                            .minimumScaleFactor(0.8)
                            .fixedSize(horizontal: false, vertical: true)
                        let p = store.progress
                        if p.total > 0 {
                            Text("\(p.done) of \(p.total) sets").font(.caption2).foregroundStyle(Theme.label2)
                        }
                    }
                    .scenePadding(.horizontal)
                    ForEach(Overview.rows(w, current: store.entryIndex), id: \.index) { row in
                        if row.supersetStart {
                            Label { Text("Superset") } icon: { Image(systemName: "link") }
                                .font(.system(.caption2, design: .rounded).weight(.bold))
                                .foregroundStyle(Theme.purple)
                                .padding(.top, 6)
                                .padding(.leading, 4)
                        }
                        OverviewRowView(row: row)
                            .padding(.bottom, row.inSuperset && !isLastOfGroup(w, row.index) ? 0 : 2)
                    }
                    SyncLine()
                        .padding(.top, 6)
                        .padding(.leading, 4)
                    HealthOffHint(health: store.health)
                        .padding(.top, 4)
                        .padding(.leading, 4)
                    HoldToFinish { store.finish() }
                        .padding(.top, 6)
                    if store.canNote { NoteField().padding(.top, 8) }
                    Button(role: .destructive) { confirmDiscard = true } label: {
                        Text("Discard workout").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(RowButtonStyle(tint: Theme.red))
                    .padding(.top, 2)
                    HStack {
                        Spacer()
                        LockButton(health: store.health)
                        Spacer()
                    }
                    .padding(.top, 4)
                    .id("overview-end")
                }
                .padding(.horizontal, 2)
            }
        }
        // CI screenshots: "-OpenGymWatchScroll end" shows the bottom of the Overview (Finish, note, Discard).
        .onAppear { if SessionStore.argument("-OpenGymWatchScroll") == "end" { proxy.scrollTo("overview-end", anchor: .bottom) } }
        }
        .background(BezelAura(color: accent, opacity: 0.28, mask: .top))
        .confirmationDialog(Text("Discard workout?"), isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Discard workout", role: .destructive) { store.discard() }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func isLastOfGroup(_ w: ActiveWorkout, _ i: Int) -> Bool {
        i + 1 >= w.entries.count || w.entries[i + 1].group != w.entries[i].group
    }
}

/// The workout's own note, under Finish: "Add session note" to dictate one, or the note itself (two
/// lines) to say it again. The tap opens the system input (dictation, Scribble, keyboard); Cancel
/// changes nothing, and what is said replaces the note. Apart from Discard, a hold away from Finish.
struct NoteField: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.accent) private var accent

    var body: some View {
        let shown = store.noteShown
        let label = shown.isEmpty ? "Add session note" : "Edit session note"
        // TextFieldLink is the system's own button for text input: an invisible TextField laid over the row took no tap on a real watch.
        TextFieldLink(prompt: Text(LocalizedStringKey(label))) {
            HStack(alignment: .center, spacing: 8) {
                Image(systemName: shown.isEmpty ? "mic.fill" : "note.text")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(accent)
                    .frame(width: 20)
                Group {
                    if shown.isEmpty { Text(LocalizedStringKey(label)) } else { Text(verbatim: shown) }
                }
                .font(.system(.footnote, design: .rounded).weight(.semibold))
                .foregroundStyle(.white)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: Theme.tap, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).fill(Theme.surface))
            .contentShape(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
        } onSubmit: { store.saveNote($0) }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(LocalizedStringKey(label)))
        .accessibilityValue(Text(verbatim: shown))
        .opacity(dimmed ? 0 : 1)
    }
}

/// With Apple Health off no workout session runs, and watchOS treats openGym like any other app:
/// it may go back to the clock mid-rest or mid-hold (#883). Said once, quietly, on the Overview.
struct HealthOffHint: View {
    @ObservedObject var health: WorkoutManager // a nested object: the store does not republish it

    var body: some View {
        if !health.enabled {
            Label { Text("Turn on Apple Health on your iPhone and openGym stays on screen through rests and holds.") }
                icon: { Image(systemName: "heart.text.square") }
                .font(.system(.caption2, design: .rounded))
                .foregroundStyle(Theme.label2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// One exercise on the Overview: its mark (on now, done, still to do), its name and its sets.
struct OverviewRowView: View {
    @EnvironmentObject var store: SessionStore
    let row: OverviewRow
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        Button { store.jump(to: row.index) } label: {
            HStack(spacing: 8) {
                mark
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: row.name)
                        .font(.system(.footnote, design: .rounded).weight(.semibold))
                        .foregroundStyle(row.finished ? Theme.label2 : Color.white)
                        .lineLimit(4)
                        .minimumScaleFactor(0.75)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(verbatim: "\(row.done)/\(row.total)")
                        .font(.system(.caption2, design: .rounded).monospacedDigit())
                        .foregroundStyle(Theme.label2)
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 7)
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, minHeight: Theme.tap, alignment: .leading)
            .glass(RoundedRectangle(cornerRadius: 12, style: .continuous),
                   fill: dimmed ? Color.clear : (row.current ? Theme.surface2 : Theme.surface), dimmed: dimmed)
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(row.current ? accent : Theme.surface2, lineWidth: row.current ? 1.5 : (dimmed ? 1 : 0)))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(PressStyle())
        // Not while a hold runs: its seconds belong to the exercise on the set page.
        .disabled(store.holdEndsAt != nil)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: row.name))
        .accessibilityValue(Text("\(row.done) of \(row.total) sets"))
        .accessibilityAddTraits(row.current ? AccessibilityTraits([.isButton, .isSelected]) : AccessibilityTraits.isButton)
    }

    /// The exercise's still (the first frame of the animation the phone already sent for this
    /// workout, nothing new), with its state on the corner; without one, the state in a circle.
    /// Always On: no pictures (no large lit areas), only the outlined slot.
    @ViewBuilder private var mark: some View {
        let still = store.show.showClip && !dimmed ? store.clips[row.id]?.images.first : nil
        ZStack {
            if let image = still {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .brightness(-0.15)
                    .saturation(row.finished ? 0 : 1)
                    .opacity(row.finished ? 0.6 : 1)
                    .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                    .overlay(alignment: .bottomTrailing) { glyph(small: true).offset(x: 3, y: 3) }
            } else {
                RoundedRectangle(cornerRadius: 7, style: .continuous).fill(dimmed ? Color.clear : Theme.surface2)
                RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(Theme.surface2, lineWidth: dimmed ? 1 : 0)
                glyph(small: false)
            }
        }
        .frame(width: 30, height: 30)
        .accessibilityHidden(true)
    }

    @ViewBuilder private func glyph(small: Bool) -> some View {
        let symbol = row.current ? "play.fill" : (row.finished ? "checkmark" : "")
        if !symbol.isEmpty {
            Image(systemName: symbol)
                .font(.system(size: small ? 8 : 11, weight: .bold))
                .foregroundStyle(row.current ? accent : Theme.label2)
                .frame(width: small ? 14 : 30, height: small ? 14 : 30)
                .background(Circle().fill(small ? Color.black : Color.clear))
        }
    }
}

/*
 * Finish, held for a second: the accent fills the button from the left while the finger stays,
 * and lets go if it lifts early. One tick when it starts, the finish's own taps when it is done.
 * VoiceOver: a plain action (a double tap there is never a stray one).
 */
struct HoldToFinish: View {
    let action: () -> Void
    @State private var progress: CGFloat = 0
    @Environment(\.accent) private var accent
    @Environment(\.onAccent) private var onAccent
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    static let seconds: Double = 1

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Color.clear.glass(Capsule(), fill: dimmed ? Color.clear : Theme.surface2, dimmed: dimmed)
                Capsule().stroke(accent, lineWidth: 1.5)
                label(Color.white)
                // The filled part, with the label in the ink on top of it.
                ZStack(alignment: .leading) {
                    Capsule().fill(accent)
                    label(onAccent)
                }
                .mask(alignment: .leading) { Rectangle().frame(width: g.size.width * progress) }
            }
        }
        .frame(height: Theme.tap)
        .contentShape(Capsule())
        .onLongPressGesture(minimumDuration: HoldToFinish.seconds, maximumDistance: 30, perform: {
            progress = 1
            action()
        }, onPressingChanged: { pressing in
            if pressing { WKInterfaceDevice.current().play(.click) }
            withAnimation(pressing ? .linear(duration: HoldToFinish.seconds) : (reduceMotion ? nil : .easeOut(duration: 0.2))) {
                progress = pressing ? 1 : 0
            }
        })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("Finish workout"))
        .accessibilityHint(Text("Hold to finish"))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { action() }
    }

    private func label(_ color: Color) -> some View {
        Label { Text("Hold to finish") } icon: { Image(systemName: "flag.checkered") }
            .font(.system(.body, design: .rounded).weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .foregroundStyle(color)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 8)
    }
}
