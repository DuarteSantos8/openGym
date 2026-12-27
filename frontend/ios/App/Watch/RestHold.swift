import SwiftUI
import WatchKit

/*
 * The rest and a hold, on the set page. Both are about one number, so that number is big and
 * nothing else competes with it:
 *
 *   rest   the time left in the accent, a bar draining under it, −15, Skip and +15 as outlined
 *          capsules, the effort of the set just done as five chips, then what is up next (and what
 *          to load); ‹ opens the set just done to fix it while the rest runs on
 *   hold   the seconds left, a bar in the hold's teal (orange for the last five), and Stop
 *
 * The buttons wait a second after the rest comes up (the thumb that hit Done is still there).
 * Always On: the time stays, the buttons go.
 */
struct RestView: View {
    @EnvironmentObject var store: SessionStore
    let end: Date
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    // CI's Always On, which the pager's pages don't get as an environment value (see ClipView)
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }
    @Environment(\.accent) private var accent
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The screen's height from which the effort label and 38 pt chips fit: 45, 46 and 49 mm (242, 248, 257 pt), not 41 or 44 mm (215, 224).
    private static let roomyHeight: CGFloat = 235

    var body: some View {
        GeometryReader { g in
            let roomy = g.size.height >= Self.roomyHeight && !typeSize.isAccessibilitySize
            let buttonHeight: CGFloat = roomy ? 38 : 36
            // Paused on the phone: only Skip (it ends the phone's rest too); −15 and +15 stand greyed out
            // until the phone's Resume brings the rest back.
            let paused = store.restPausedAt != nil
            // What fits on this case with this text and this name, tried in order: everything; without the line
            // over the chips; without "Up next" and the workout time; the name on one line; without the weight.
            // The countdown never gets less than its smallest digits need: with the chips and a long name it
            // was squeezed onto the bar and up against ‹ (#1584, a 40 mm at large text the worst).
            ViewThatFits(in: .vertical) {
                page(g.size, roomy: roomy, buttonHeight: buttonHeight, paused: paused, chipLabel: roomy, heading: true, twoLines: roomy, numbers: true)
                page(g.size, roomy: roomy, buttonHeight: buttonHeight, paused: paused, chipLabel: false, heading: true, twoLines: roomy, numbers: true)
                page(g.size, roomy: roomy, buttonHeight: buttonHeight, paused: paused, chipLabel: false, heading: false, twoLines: roomy, numbers: true)
                page(g.size, roomy: roomy, buttonHeight: buttonHeight, paused: paused, chipLabel: false, heading: false, twoLines: false, numbers: true)
                page(g.size, roomy: roomy, buttonHeight: buttonHeight, paused: paused, chipLabel: false, heading: false, twoLines: false, numbers: false)
            }
            .frame(width: g.size.width, height: g.size.height - 12, alignment: .top) // 12: the page dots
            .overlay(alignment: .bottomLeading) { // the toolbar badges are hidden here (SessionBadges)
                SyncPill().padding(.leading, 16).padding(.bottom, 14) // clear of the rounded bottom corner
            }
        }
        .ignoresSafeArea(edges: [.top, .bottom])
        .padding(.horizontal, 2)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        // The rest's end even if its timer never fired (the app was away then, #1101): the set page
        // comes back instead of a countdown standing at 0:00.
        .task(id: end) {
            let wait = end.timeIntervalSinceNow
            if wait > 0 { try? await Task.sleep(nanoseconds: UInt64(min(wait, 3600) * 1_000_000_000) + 50_000_000) }
            guard !Task.isCancelled else { return }
            store.restRanOutIfDue()
        }
    }

    /// The page with what is asked for (body picks the fullest that fits).
    private func page(_ size: CGSize, roomy: Bool, buttonHeight: CGFloat, paused: Bool,
                      chipLabel: Bool, heading: Bool, twoLines: Bool, numbers: Bool) -> some View {
        VStack(spacing: 3) {
            // Level with the system clock (the page has no title to push it down): the ‹ glass circle,
            // and the heart rate just left of the clock. The row is always there, so the first reading moves nothing.
            HStack(spacing: 4) {
                if store.lastLogged != nil {
                    Button { store.fixLast() } label: {
                        // The glass inside the button: the whole circle takes the tap and shows the press.
                        Image(systemName: "chevron.left").font(.system(size: 14, weight: .bold)).frame(width: 34, height: 34)
                            .glass(Circle(), fill: Theme.surface, dimmed: false)
                            .contentShape(Circle())
                    }
                    .buttonStyle(PressStyle())
                    .opacity(dimmed ? 0 : 1)
                    .accessibilityLabel(Text("Back"))
                    // In from the rounded corner: the row ignores the top safe area, and at the
                    // leading edge an Ultra's corner cut the circle (#1414).
                    .padding(.leading, roomy ? 12 : 8)
                }
                Spacer(minLength: 0)
                // First to be offered the room between ‹ and the clock (the spacer would take half of it).
                RestHeart(health: store.health).layoutPriority(1)
                Color.clear.frame(width: 72, height: 1) // the clock's corner: its time and the workout glyph the system puts before it (65 pt on a 42 mm)
            }
            .offset(y: roomy ? 9 : 4) // the clock sits lower the bigger the case
            .frame(height: 36)
            // The time left fills what the rest leaves: digits are 0.72 of the font size, so the slot is 0.78.
            GeometryReader { t in
                // The ±15 circle sits right of the digits, which step left for it: same size, nothing overlaps.
                HStack(spacing: 5) {
                    countdown
                        .font(.system(size: min(76, max(28, t.size.height / 0.78)), weight: .semibold, design: .rounded).monospacedDigit())
                        .foregroundStyle(accent.opacity(dimmed ? 0.75 : 1))
                        .lineLimit(1)
                        .minimumScaleFactor(typeSize.isAccessibilitySize ? 0.5 : 0.85)
                    if let label = RestMath.shift(store.restShift) {
                        RestShiftCircle(label: label, added: store.restShift > 0)
                    }
                }
                .frame(width: t.size.width, height: t.size.height)
                .animation(dimmed ? nil : .easeOut(duration: reduceMotion ? 0.15 : 0.25), value: store.restShift)
            }
            .frame(minHeight: 24) // the smallest digits (28 pt type), and what ViewThatFits counts for them
            if store.show.restRing && store.restPausedAt == nil {
                TimeBar(start: store.restStartedAt ?? end.addingTimeInterval(-90), end: end, color: accent)
                    .frame(height: 4)
                    .padding(.horizontal, 4)
                    .padding(.bottom, 2)
                    .opacity(dimmed ? 0.75 : 1)
            }
            HStack(spacing: 6) {
                Button { store.minusRest() } label: {
                    Text(verbatim: "−15").font(.system(.body, design: .rounded).weight(.bold)).frame(width: 40)
                }
                .buttonStyle(OutlineCapsule(height: buttonHeight))
                .accessibilityLabel(Text(verbatim: "−15 s"))
                .disabled(paused).opacity(paused ? 0.35 : 1)
                Button { store.skipRestAndGo() } label: {
                    // The word when it fits whole, else the symbol: "Überspringen" and "Пропустить" were
                    // cut to "Überspring…" between ±15 on a 40 mm.
                    ViewThatFits(in: .horizontal) {
                        Text("Skip").font(.system(.callout, design: .rounded).weight(.semibold)).lineLimit(1).fixedSize()
                        Text("Skip").font(.system(.footnote, design: .rounded).weight(.semibold)).lineLimit(1).fixedSize()
                        Image(systemName: "forward.end.fill").font(.system(.callout, design: .rounded).weight(.semibold))
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineCapsule(height: buttonHeight))
                .accessibilityLabel(Text("Skip"))
                Button { store.addRest(15) } label: {
                    Text(verbatim: "+15").font(.system(.body, design: .rounded).weight(.bold)).frame(width: 40)
                }
                .buttonStyle(OutlineCapsule(height: buttonHeight))
                .accessibilityLabel(Text(verbatim: "+15 s"))
                .disabled(paused).opacity(paused ? 0.35 : 1)
            }
            // In from the edges: with Up next off the row sits low, where the screen's corners round off.
            .padding(.horizontal, 4)
            .opacity(dimmed ? 0 : 1)
            // Always On hides the chips but keeps their place, so the screen is the same one
            if store.canRateLast {
                EffortChips(label: chipLabel, tall: roomy).opacity(dimmed ? 0 : 1).allowsHitTesting(!dimmed)
                    // In from the edges like the ±15 row: on a 42 mm Series 12 the first and last chips ran
                    // under the display's rounded edge (fine in a screenshot, cut on the wrist).
                    .padding(.horizontal, 4)
            }
            if store.show.showNext { upNext(roomy: roomy, heading: heading, twoLines: twoLines, showNumbers: numbers, bigCase: size.height >= Self.roomyHeight).padding(.top, 2) }
        }
    }

    /// The time left, counting down; standing still while the phone has the rest paused.
    @ViewBuilder private var countdown: some View {
        if let paused = store.restPausedAt {
            Text(verbatim: RestMath.clock(end.timeIntervalSince(paused)))
                .accessibilityLabel(Text("Rest"))
                .accessibilityValue(Text(verbatim: RestMath.clock(end.timeIntervalSince(paused))))
        } else {
            Text(timerInterval: SafeNum.timerRange(min(Date(), end), end), countsDown: true)
                .accessibilityLabel(Text("Rest"))
        }
    }

    private var upNextLabel: some View {
        Text("Up next").font(.system(.footnote, design: .rounded).weight(.bold)).foregroundStyle(accent)
            .lineLimit(1).minimumScaleFactor(0.7) // "Als Nächstes" gives way to the readouts on 41 mm
    }

    /// "Up next" in the accent, the set after it ("Bench Press, set 3/4 · Left") and what to load (#911).
    /// `heading`: the line with "Up next" and the workout time; without it the name says enough.
    @ViewBuilder private func upNext(roomy: Bool, heading: Bool, twoLines: Bool, showNumbers: Bool, bigCase: Bool) -> some View {
        if let e = store.entry, let si = store.setIndex {
            let place = SetNav.place(e, si) // the same count as the set pill: "set 2/4"
            VStack(alignment: .leading, spacing: 0) {
                if heading { HStack(spacing: 4) { upNextLabel; Spacer(minLength: 4); RestReadouts() } }
                Group {
                    if let side = store.sideUp {
                        Text("\(e.name), set \(Int64(place.n))/\(Int64(place.of))") + Text(verbatim: " · ")
                            + Text(side == "L" ? LocalizedStringKey("Left") : LocalizedStringKey("Right"))
                    } else {
                        Text("\(e.name), set \(Int64(place.n))/\(Int64(place.of))")
                    }
                }
                .font(.system(.footnote, design: .rounded))
                .foregroundStyle(Theme.label2)
                .lineLimit(twoLines ? 2 : 1)
                .truncationMode(.middle)
                .minimumScaleFactor(0.85)
                if showNumbers, let numbers = store.nextSetNumbers {
                    Text(verbatim: numbers)
                        .font(.system(roomy ? .callout : .footnote, design: .rounded).weight(.semibold).monospacedDigit())
                        .foregroundStyle(Theme.label2)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                        // The lowest line, where the 45-49 mm screens round off: "62.5 kg × 8" lost its 6 there.
                        .padding(.leading, bigCase ? 10 : 0) // by the case, not the text size (roomy is off at the largest sizes)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 4) // trailing too: the workout time sat on the right edge (42 mm Series 12)
        }
    }
}

/// The net change made with −15 and +15 in this rest, in seconds ("+30", "−15"), a circle right of the
/// countdown (there, not on the bar, where it met the buttons). The sign says which way.
struct RestShiftCircle: View {
    let label: String
    let added: Bool
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }

    var body: some View {
        let tint: Color = dimmed ? .clear : added ? accent.opacity(0.28) : Color.white.opacity(0.14)
        let stroke: Color = dimmed ? Color.white.opacity(0.55) : added ? accent.opacity(0.85) : Color.white.opacity(0.4)
        Text(verbatim: label)
            .font(.system(size: 12, weight: .bold, design: .rounded).monospacedDigit())
            .foregroundStyle(Color.white.opacity(dimmed ? 0.88 : 1))
            .contentTransition(.numericText())
            .lineLimit(1)
            .minimumScaleFactor(0.7) // "+105" still fits the circle
            .padding(3)
            .frame(width: 34, height: 34)
            .background(Circle().fill(tint))
            .overlay(Circle().strokeBorder(stroke, lineWidth: 1.5))
            .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.8)))
            .accessibilityLabel(Text(verbatim: label + " s"))
    }
}

/// The heart rate (when shown and measured) in the top row, left of the system clock.
struct RestHeart: View {
    @EnvironmentObject var store: SessionStore
    @ObservedObject var health: WorkoutManager // a nested object: the store does not republish it
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }

    var body: some View {
        if store.show.showHr, let hr = health.heartRate {
            let number = Text(verbatim: "\(SafeNum.rounded(hr))")
            let heart = Image(systemName: "heart.fill")
            // What fits beside ‹: at the text size, at the normal one, the heart over the number (a 40 mm).
            // Wider than its room it pushed ‹ off the screen's left edge.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 2) { heart.foregroundStyle(.red); number }
                    .fixedSize()
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge) // the clock's corner does not grow with the text
                HStack(spacing: 2) { heart.foregroundStyle(.red); number }
                    .fixedSize()
                    .dynamicTypeSize(...DynamicTypeSize.large)
                VStack(spacing: 0) { heart.font(.system(size: 10, weight: .bold)).foregroundStyle(.red); number }
                    .fixedSize()
                    .dynamicTypeSize(...DynamicTypeSize.large)
            }
            .font(.system(.callout, design: .rounded).weight(.bold).monospacedDigit())
            .foregroundStyle(.white)
            .opacity(dimmed ? 0.75 : 1)
            .lineLimit(1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("Heart rate"))
            .accessibilityValue(Text(verbatim: "\(SafeNum.rounded(hr))"))
        }
    }
}

/// The workout time on the Up next line: the Metrics page's, so it need not be opened mid-rest.
struct RestReadouts: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }

    var body: some View {
        if let start = store.workoutStart {
            Text(timerInterval: SafeNum.timerRange(start, Date.distantFuture), pauseTime: store.workoutPausedAt, countsDown: false)
                .font(.system(.footnote, design: .rounded).weight(.bold).monospacedDigit())
                .foregroundStyle(Theme.label2)
                .opacity(dimmed ? 0.75 : 1)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .fixedSize(horizontal: true, vertical: false)
        }
    }
}

/// The rest screen's buttons: a thin white outline, no fill, 38 pt tall (36 on a short screen; the look of the old Coaich app).
struct OutlineCapsule: ButtonStyle {
    var height: CGFloat = 38

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(.body, design: .rounded).weight(.semibold))
            .foregroundStyle(.white)
            .frame(height: height)
            .glass(Capsule(), fill: configuration.isPressed ? Theme.surface2 : Color.clear, dimmed: false)
            .overlay(Capsule().strokeBorder(.white.opacity(Theme.hasGlass ? 0 : 0.5), lineWidth: 1.5))
            .contentShape(Capsule())
            .opacity(configuration.isPressed && Theme.hasGlass ? 0.6 : 1)   // the glass ignores `fill`: the press shows here
    }
}

/// "RIR · Bench Press, set 2" and five round chips outlined in their effort colour; once rated,
/// the rating in a small capsule that opens the chips again.
struct EffortChips: View {
    @EnvironmentObject var store: SessionStore
    let label: Bool // the "RIR · exercise" line above the chips
    let tall: Bool // 38 pt chips; 34 where the screen is short
    @State private var again = false
    @Environment(\.decimalMark) private var mark
    /// The label's line grows with the text size (it is footnote, allowed up to accessibility2).
    @ScaledMetric(relativeTo: .footnote) private var labelHeight: CGFloat = 22

    /// The exercise and set the chips rate: the one just done.
    private var rated: Text? {
        guard let ref = store.lastLogged, let w = store.workout, w.entries.indices.contains(ref.entry) else { return nil }
        let e = w.entries[ref.entry]
        guard e.sets.indices.contains(ref.set) else { return nil }
        return Text("\(e.name), set \(Int64(SetNav.place(e, ref.set).n))")
    }

    var body: some View {
        content.frame(height: (label ? labelHeight : 0) + (tall ? 38 : 34)) // fixed: the rated capsule must not move what is below
    }

    @ViewBuilder private var content: some View {
        let kind = store.effortKind ?? "rir"
        if let rated = store.lastRated, !again {
            Button { again = true } label: {
                HStack(spacing: 4) {
                    Text(verbatim: "\(Effort.name(kind)) \(Effort.chipLabel(kind, rated, mark: mark))")
                    Image(systemName: "checkmark").font(.system(size: 10, weight: .bold))
                }
                .font(.system(.footnote, design: .rounded).weight(.bold).monospacedDigit())
                .foregroundStyle(Effort.color(kind, rated))
                .padding(.horizontal, 10)
                .frame(minHeight: tall ? 38 : 34)
                .glass(Capsule(), tint: Effort.color(kind, rated).opacity(0.35), fill: Effort.color(kind, rated).opacity(0.18), dimmed: false)
                .contentShape(Capsule())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(Text("Effort"))
            .accessibilityValue(Text(verbatim: "\(Effort.name(kind)) \(Effort.chipLabel(kind, rated, mark: mark))"))
            .accessibilityHint(Text("Tap to change it."))
        } else {
            VStack(spacing: 2) {
                if label {
                    (Text(verbatim: "\(Effort.name(kind)) · ") + (self.rated ?? Text("How hard was that set?")))
                        .font(.system(.footnote, design: .rounded).weight(.bold))
                        .foregroundStyle(Theme.label2)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .minimumScaleFactor(0.85)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.leading, 4)
                }
                HStack(spacing: 3) {
                    ForEach(Effort.chips(kind), id: \.self) { v in
                        Button {
                            store.rateLast(v)
                            again = false
                        } label: {
                            Text(verbatim: Effort.chipLabel(kind, v, mark: mark))
                                .font(.system(.body, design: .rounded).weight(.bold).monospacedDigit())
                                .foregroundStyle(.white)
                                .lineLimit(1)
                                .minimumScaleFactor(0.6) // five on a 40 mm leave each about 26 pt
                                .padding(.horizontal, 4) // "4+" ran into its own outline at large text
                                .frame(maxWidth: .infinity, minHeight: tall ? 38 : 34, maxHeight: tall ? 38 : 34)
                                .overlay(Capsule().strokeBorder(Effort.color(kind, v), lineWidth: 1.5))
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text(verbatim: "\(Effort.name(kind)) \(Effort.chipLabel(kind, v, mark: mark))"))
                    }
                }
            }
            .onChange(of: store.lastLogged) { _ in again = false }
        }
    }
}

/// A bar that empties from `start` to `end`, once a second while the wrist is up and paused
/// in Always On (no timeline ticks with the wrist down).
struct TimeBar: View {
    let start: Date
    let end: Date
    var color: Color
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }

    var body: some View {
        Group {
            if dimmed {
                bar(at: Date())
            } else {
                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    bar(at: ctx.date)
                }
            }
        }
        .accessibilityHidden(true)
    }

    private func bar(at now: Date) -> some View {
        let left = RestMath.left(start: start, end: end, now: now)
        return GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.surface2)
                Capsule().fill(color.opacity(dimmed ? 0.6 : 1)).frame(width: max(0, g.size.width * left))
            }
        }
    }
}

/// A timed set running: the seconds left big, the bar, Stop (done with the seconds it lasted).
struct HoldView: View {
    @EnvironmentObject var store: SessionStore
    let end: Date
    @Environment(\.isLuminanceReduced) private var dimmed
    @ScaledMetric(relativeTo: .largeTitle) private var timeSize: CGFloat = 52
    @State private var close = false

    var body: some View {
        let isClose = close || end.timeIntervalSinceNow <= 5
        VStack(spacing: 4) {
            HStack(spacing: 4) {
                Text(verbatim: store.entry?.name ?? "")
                    .font(.system(.footnote, design: .rounded).weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                if store.sideUp == "L" { Tag(text: Text("Left"), color: Theme.teal) }
                if store.sideUp == "R" { Tag(text: Text("Right"), color: Theme.teal) }
            }
            Spacer(minLength: 0)
            // The last five seconds in orange: nearly there.
            VStack(spacing: 4) {
                Text(timerInterval: SafeNum.timerRange(min(Date(), end), end), countsDown: true)
                    .font(.system(size: timeSize, weight: .semibold, design: .rounded).monospacedDigit())
                    .foregroundStyle(isClose ? Theme.orange : Color.white)
                    .opacity(dimmed ? 0.75 : 1)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                TimeBar(start: store.holdStartedAt ?? end, end: end, color: isClose ? Theme.orange : Theme.teal)
                    .frame(height: 5)
                    .padding(.horizontal, 8)
            }
            // A weighted hold says what is on it while it runs (#2195).
            (Text("Hold") + Text(verbatim: store.holdLoad.map { " · \($0)" } ?? ""))
                .font(.system(.caption2, design: .rounded)).foregroundStyle(Theme.label2)
                .lineLimit(1).minimumScaleFactor(0.7)
            Spacer(minLength: 0)
            Button { store.endHold(early: true) } label: {
                Label { Text("Stop") } icon: { Image(systemName: "stop.fill") }
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(RowButtonStyle())
            .opacity(dimmed ? 0 : 1)
        }
        .padding(.horizontal, 2)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .task(id: end) {
            let wait = end.timeIntervalSinceNow - 5
            close = wait <= 0
            if wait > 0 {
                try? await Task.sleep(nanoseconds: UInt64(min(wait, 3600) * 1_000_000_000))
                guard !Task.isCancelled else { return }
                close = true
            }
        }
    }
}
