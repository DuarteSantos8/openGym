import SwiftUI
import WatchKit

/*
 * The set page, read top to bottom like Apple's Workout: the exercise, which set this is (Warm-up,
 * Left or Right beside it, the superset's partner under it), the numbers in boxes, last time, and
 * one wide button with ‹ and › either side of it.
 *
 * The Digital Crown edits the numbers: it turns the box that is outlined (the reps, or the weight
 * when the phone says so), in the exercise's own steps. A tap on the other box hands the crown to
 * it; a second tap on an outlined box opens a keypad for a value the steps don't land on. The
 * crown never pages exercises any more (the Overview does that).
 *
 * ‹ goes back to a set already done and opens it with what was logged: change a number and the
 * button says Save. › goes forward, past the set up next too (Done there logs it out of order).
 */
enum NumberField: String, Identifiable {
    case weight, reps, seconds
    var id: String { rawValue }
}

struct SetPanel: View {
    @EnvironmentObject var store: SessionStore
    @FocusState private var focus: NumberField?
    @State private var selected: NumberField?
    @State private var keypad: NumberField?
    @State private var confirmSkip = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }   // demoAOD: CI's Always On (the pager gives no environment value)

    var body: some View {
        page
            // A removed set: its own plain screen until Undo has passed. A set added: a toast.
            .overlay { if let r = store.removed { RemovedView(removed: r).transition(.opacity) } }
            .overlay(alignment: .top) {
                if let t = store.toast, store.removed == nil {
                    ZStack(alignment: .top) { Color.black.opacity(0.6); SetToast(text: t).padding(.top, 46) }
                        .ignoresSafeArea().transition(.opacity)
                }
            }
            .animation(Motion.fade(reduceMotion, dimmed), value: store.toast)
    }

    @ViewBuilder
    private var page: some View {
        if let w = store.workout, let ref = store.shownRef,
           w.entries.indices.contains(ref.entry), w.entries[ref.entry].sets.indices.contains(ref.set) {
            let entry = w.entries[ref.entry]
            let fixing = store.viewing != nil
            // What fits: on 41 mm the name takes one line and the extra lines go; on 45 mm and up
            // the superset's partner and last time come back.
            GeometryReader { g in
                layout(entry, ref: ref, unit: entry.weightUnit(w.unit), fixing: fixing, height: g.size.height)
                    .frame(width: g.size.width, height: g.size.height)
            }
            .padding(.horizontal, 2)
            // Down to the page dots on every case size: the system's inset (bigger on larger cases) left an
            // empty band under Done. The dots sit in the bottom 10 pt; 12 pt is kept clear above them.
            .padding(.bottom, 20)
            // The clock's row, drawn by the page so the set pill slides with it (SessionStore.ownTopRow).
            .overlay(alignment: .topLeading) {
                SessionBadges(pill: true).alignmentGuide(.top) { $0[.bottom] + 4 }.padding(.leading, 2)
            }
            .ignoresSafeArea(edges: .bottom)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .animation(Motion.fade(reduceMotion, dimmed), value: ref)
            .onAppear {
                pickCrown(entry)
                if SessionStore.demoScreen?.hasPrefix("menu") == true, store.menuFor == nil { store.lockTouches(); store.menuFor = ref }
            }
            .onChange(of: ref) { _ in pickCrown(entry) }
            .fullScreenCover(item: $keypad) { field in
                KeypadView(field: field, unit: entry.weightUnit(w.unit), start: value(field)) { set(field, $0) }
            }
            .confirmationDialog(Text("Skip this set?"), isPresented: $confirmSkip) {
                Button("Skip set") { store.skipSet() }
                Button("Cancel", role: .cancel) {}
            }
        } else {
            ExerciseDonePanel()
        }
    }

    @ViewBuilder
    private func layout(_ entry: Entry, ref: SetRef, unit: String, fixing: Bool, height: CGFloat) -> some View {
        let row = entry.sets[ref.set]
        // A tag row (side, warm-up, bands) under the name: the name gets two lines at most (SetPage name).
        let tagged = row.sideUp != nil || row.sides != nil || row.warmup || !(row.band ?? "").isEmpty
        let fit = room(entry, ref: ref, row: row, fixing: fixing, height: height)
        let partnerLine = fit.partner
        let lastLine = fit.last
        let twoLines = fit.twoLines
        VStack(spacing: 3) {
            // The set's lines move with ‹ › (Motion.nudge); the arrows and the button stay still.
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    // The exercise's animation, as the phone sent it for this workout (only the one on show moves).
                    if store.show.showClip, let clip = store.clips[entry.id] {
                        ClipView(clip: clip, animating: store.tab == .set).frame(width: 28, height: 28)
                    }
                    // Big and left-aligned, as Apple Workout names the exercise (the set number is in the top row).
                    // A long name is never cut with "…" (a German compound on a 42 mm, mail 11-12): on one
                    // line at 22 or 18 pt when it fits the width, else on up to three smaller lines, the
                    // boxes under it giving way (a 41-letter German compound beside the clip on a 40 mm
                    // was still cut on its second line); only past three lines does it shrink further.
                    // A third line only when no tag row (side, warm-up, bands) sits under the name: with one,
                    // three lines ran up into the set pill on a 40 mm.
                    ViewThatFits(in: .horizontal) {
                        exerciseName(entry.name, size: 22, lines: 1)
                        exerciseName(entry.name, size: 18, lines: 1)
                        exerciseName(entry.name, size: twoLines ? 18 : 16, lines: tagged ? 2 : 3)
                            .minimumScaleFactor(0.6)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.leading, 8) // in line with the set pill beside the clock
                // No trailing inset: 4 pt there sent "Bulgarian Split Squat with Dumbbells" onto a third
                // line on a 40 mm per-side set, where it ran up into the set pill.
                .frame(maxWidth: .infinity, alignment: .leading)
                placeLine(entry, ref: ref, row: row, fixing: fixing, partner: partnerLine ? nil : partnerNames(ref.entry))
                if partnerLine, let partners = partnerNames(ref.entry) {
                    Label { Text(verbatim: partners) } icon: { Image(systemName: "link") }
                        .font(TypeScale.second)
                        .foregroundStyle(Theme.purple)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .accessibilityLabel(Text("Superset") + Text(verbatim: ", \(partners)"))
                        .padding(.leading, 5)
                }
                if fixing, row.sides != nil { sideSwitch }
                if entry.isCardio {
                    Spacer(minLength: 2)
                    Text("Log this one on your iPhone.")
                        .font(TypeScale.second)
                        .foregroundStyle(Theme.label2)
                        .multilineTextAlignment(.center)
                        .minimumScaleFactor(0.7)
                } else {
                    numbers(entry, row: row, unit: unit).frame(maxHeight: .infinity)
                }
                if lastLine, !fixing, !row.warmup, store.show.showLast, let last = entry.last, !last.isEmpty {
                    Text("Last time: \(LastTime.compact(last))")
                        .font(TypeScale.second)
                        .foregroundStyle(Theme.label2)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8) // never under 12 pt
                        .dynamicTypeSize(...DynamicTypeSize.large)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .zIndex(1)
            .id(ref)
            .transition(Motion.nudge(store.lastStep, reduceMotion: reduceMotion))
            bottomRow(entry, fixing: fixing)
        }
    }

    /// "Set 2 of 4" and what kind of set: warm-up, the side up, done (when it is a fix).
    /// What fits, in order of use: the superset's partner on a line of its own, last time, a
    /// second line for a long name. The set's place line, the boxes and the button always do.
    private func room(_ entry: Entry, ref: SetRef, row: SetRow, fixing: Bool, height: CGFloat) -> (partner: Bool, last: Bool, twoLines: Bool) {
        guard !typeSize.isAccessibilitySize else { return (false, false, false) }
        var spare = height - 132   // the fixed lines and the boxes at their Apple-sized height
        // The tag line (band, side, Done) takes a line of its own when it shows.
        // (Warm-up, Failure and Drop are discs in the top row's set pill.)
        let tags = !(row.band ?? "").isEmpty || (!fixing && row.sideUp != nil) || fixing
        if tags { spare -= 24 }
        let partner = partnerNames(ref.entry) != nil && spare >= 15
        if partner { spare -= 15 }
        let hasLast = !fixing && !row.warmup && store.show.showLast && !(entry.last ?? "").isEmpty
        let last = hasLast && spare >= 14
        if last { spare -= 14 }
        return (partner, last, spare >= 20)
    }

    /// The exercise's name at one size; one line is used only when it fits whole (ViewThatFits).
    private func exerciseName(_ name: String, size: CGFloat, lines: Int) -> some View {
        Text(verbatim: name)
            .font(.system(size: size, weight: .bold, design: .rounded))
            .lineLimit(lines)
    }

    /// `partner`: on a small screen the superset's partner goes on this line instead of one of its own.
    private func placeLine(_ entry: Entry, ref: SetRef, row: SetRow, fixing: Bool, partner: String?) -> some View {
        let side = fixing ? store.fixSide : row.sideUp
        return tagLine(entry, ref: ref, row: row, fixing: fixing, side: side, partner: partner)
        .padding(.leading, 5)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    private func tagLine(_ entry: Entry, ref: SetRef, row: SetRow, fixing: Bool, side: String?, partner: String?) -> some View {
        HStack(spacing: 4) {
            // "Set 2 of 4" is the top row's pill now (SetPill).
            // Resistance bands (phone lib/bands.js): the band names, as the phone sent them.
            if let band = row.band, !band.isEmpty { Tag(text: Text(verbatim: band), color: Theme.yellow) }
            if !fixing, side == "L" { Tag(text: Text("Left"), color: Theme.teal) }
            if !fixing, side == "R" { Tag(text: Text("Right"), color: Theme.teal) }
            if fixing { Tag(text: Text("Done"), color: store.accent) }
            if let partner = partner, !fixing {
                Label { Text(verbatim: partner) } icon: { Image(systemName: "link") }
                    .font(TypeScale.second)
                    .foregroundStyle(Theme.purple)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .accessibilityLabel(Text("Superset") + Text(verbatim: ", \(partner)"))
            }
            if fixing, let end = store.restEndsAt, end > Date() {
                // The rest runs on while a set is fixed: its time stays in sight.
                Text(timerInterval: SafeNum.timerRange(min(Date(), end), end), countsDown: true)
                    .font(.system(.caption2, design: .rounded).weight(.semibold).monospacedDigit())
                    .foregroundStyle(store.accent)
                    .frame(maxWidth: 40)
            }
            // The effort of a set being fixed shares this line (owner 2026-11-11: no line of its own).
            if fixing, !row.warmup, !entry.isCardio, let kind = store.effortKind { fixEffort(kind) }
        }
    }

    /// The two sides of a per-side set being fixed: which one the numbers are.
    private var sideSwitch: some View {
        HStack(spacing: 4) {
            ForEach(["L", "R"], id: \.self) { side in
                Button { store.setFixSide(side) } label: {
                    Text(side == "L" ? LocalizedStringKey("Left") : LocalizedStringKey("Right"))
                        .font(TypeScale.label)
                        .textCase(.uppercase)
                        .foregroundStyle(store.fixSide == side ? Color.black : Theme.teal)
                        .padding(.horizontal, 8)
                        .frame(minHeight: 24)
                        .glass(Capsule(), tint: store.fixSide == side ? Theme.teal : nil, fill: store.fixSide == side ? Theme.teal : Theme.teal.opacity(0.18), dimmed: dimmed)
                        .contentShape(Capsule())
                }
                .buttonStyle(PressStyle())
                .accessibilityAddTraits(store.fixSide == side ? AccessibilityTraits.isSelected : AccessibilityTraits())
            }
        }
    }

    /// The effort on a set being fixed: a tap goes through the quick ratings and back to as it was.
    private func fixEffort(_ kind: String) -> some View {
        let v = store.fixEffort
        let color = v.map { Effort.color(kind, $0) } ?? Theme.label2
        return Button {
            let chips = Effort.chips(kind)
            if let cur = v, let i = chips.firstIndex(of: cur) {
                store.fixEffort = i + 1 < chips.count ? chips[i + 1] : nil
            } else {
                store.fixEffort = chips.first
            }
            WKInterfaceDevice.current().play(.click)
        } label: {
            Text(verbatim: "\(Effort.name(kind)) \(v.map { Effort.chipLabel(kind, $0) } ?? "–")")
                .font(TypeScale.label.monospacedDigit())
                .foregroundStyle(color)
                .padding(.horizontal, 10)
                .frame(minHeight: 24)
                .glass(Capsule(), tint: color.opacity(0.35), fill: color.opacity(0.18), dimmed: dimmed)
                .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(Text("Effort"))
        .accessibilityValue(v.map { Text(verbatim: "\(Effort.name(kind)) \(Effort.chipLabel(kind, $0))") } ?? Text("None"))
        .accessibilityHint(Text("Tap to change it."))
    }

    /// The boxes: weight and reps; reps and the added weight on a bodyweight set; a hold's seconds.
    @ViewBuilder private func numbers(_ entry: Entry, row: SetRow, unit: String) -> some View {
        let tint = row.warmup ? Theme.warmup : Color.white
        let shown: [(NumberField, String?, Text, Bool)] =
            entry.isTimed ? [(.seconds, "s", Text("Hold"), false)] + ((row.w ?? 0) > 0 ? [(.weight, unit, Text("Weight"), false)] : [])
            : entry.isBodyweight ? [(.reps, nil, Text("Reps"), false), (.weight, unit, Text("Added weight"), true)]
            : [(.weight, unit, Text("Weight"), false), (.reps, nil, Text("Reps"), false)]
        // Whatever the case size, the boxes take the height left and the digits as much of it as fits.
        GeometryReader { g in
            // Sized for the widest value the box can take, not the one on show: nothing jumps as the crown turns.
            let fit = digits(g.size, shown.map { (widest($0.0, plus: $0.3), $0.1) })
            HStack(spacing: 6) {
                ForEach(Array(shown.enumerated()), id: \.element.0) { i, f in
                    box(f.0, value: value(f.0), unit: f.1, label: f.2, tint: tint, plus: f.3, size: fit.size, compact: fit.compact)
                        .frame(width: fit.widths[i])
                }
            }
        }
    }

    /// "888.5" for a weight on a 2.5 step, "88" for reps, "888" for seconds: three digits, and the step's decimals.
    private func widest(_ field: NumberField, plus: Bool) -> String {
        let decimals = field == .weight ? formatNumber(step(.weight)).split(separator: ".").dropFirst().first.map { "." + $0 } ?? "" : ""
        return (plus ? "+" : "") + (field == .reps ? "88" : "888") + decimals
    }

    /// Apple Workout's boxes (watchOS 27): equal halves, one digit size for both, as big as the widest value
    /// each box can take lets it (and the room's height).
    private func digits(_ room: CGSize, _ values: [(String, String?)]) -> (size: CGFloat, widths: [CGFloat], compact: Bool) {
        let n = CGFloat(max(1, values.count))
        let width = (room.width - 6 * (n - 1)) / n
        // Rounded digits are 0.6 of the size wide, a point or comma 0.3; a unit is 14 pt text.
        let wide = values.map { v, u -> CGFloat in
            let ems = v.reduce(0) { $0 + (".,".contains($1) ? 0.3 : 0.6) } as CGFloat
            return (width - 16 - (u.map { CGFloat($0.count) * 8.5 + 2 } ?? 0)) / max(0.6, ems)
        }.min() ?? 40
        // Too short for the name line over the digits (40 mm with tags): the digits alone; VoiceOver still says the name.
        let compact = room.height < 48
        let tall = (room.height - 6 - (compact ? 0 : 16)) / 0.93
        let size = max(18, min(tall, wide, TypeScale.number))
        return (size, Array(repeating: width, count: values.count), compact)
    }

    @ViewBuilder private func box(_ field: NumberField, value: Double, unit: String?, label: Text, tint: Color, plus: Bool = false, size: CGFloat, compact: Bool) -> some View {
        // The tapped box takes the Crown one grid step per detent (Coaich G18). The raw Crown binding raced on
        // the wrist (owner 2026-11-09, again after #916); the system wheel drew a second square (owner, same day).
        if selected == field && !dimmed {
            CrownBox(field: field, choices: CrownWheel.choices(step: step(field), range: range(field), current: value),
                     value: value, unit: unit, label: label, tint: tint, plus: plus, size: size, compact: compact, focus: $focus,
                     apply: { set(field, $0) }, tap: { keypad = field })
                .modifier(BoxAccessibility(field: field, value: value, unit: unit, label: label, step: step(field),
                                           nudge: nudge, edit: { keypad = field }))
        } else {
            NumberBox(value: (plus && value > 0 ? "+" : "") + formatNumber(value), unit: unit, label: label, tint: tint, selected: false, size: size, compact: compact)
                .onTapGesture { selected = field; focus = field }
                .modifier(BoxAccessibility(field: field, value: value, unit: unit, label: label, step: step(field),
                                           nudge: nudge, edit: { keypad = field }))
        }
    }

    /// ‹ the button ›: Done (or Start hold) on the set up next, Save on a set being fixed.
    @ViewBuilder private func bottomRow(_ entry: Entry, fixing: Bool) -> some View {
        HStack(spacing: 4) {
            ArrowButton(left: true, enabled: store.canStep(-1)) { store.step(-1) }
            if fixing {
                Button { store.saveFix() } label: {
                    Label { Text("Save") } icon: { Image(systemName: "checkmark") }
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(!store.fixChanged)
            } else if entry.isTimed {
                Button { store.startHold() } label: {
                    Label { Text("Start hold") } icon: { Image(systemName: "play.fill") }
                        // As Done: the symbol alone at the largest text sizes (it was "Star…" on a 40 mm).
                        .labelStyle(typeSize.isAccessibilitySize ? AnyLabelStyle(.iconOnly) : AnyLabelStyle(.titleAndIcon))
                }
                .accessibilityLabel(Text("Start hold"))
                .buttonStyle(PrimaryButtonStyle())
            } else if entry.isCardio {
                Spacer()
            } else {
                Button { store.completeSet() } label: {
                    Label { Text("Done") } icon: { Image(systemName: "checkmark") }
                        .labelStyle(typeSize.isAccessibilitySize ? AnyLabelStyle(.iconOnly) : AnyLabelStyle(.titleAndIcon))
                }
                .buttonStyle(PrimaryButtonStyle())
                .background(GeometryReader { g in
                    Color.clear.onAppear { store.doneFrame = g.frame(in: .global) }
                        .onChange(of: g.frame(in: .global)) { _, f in store.doneFrame = f }
                })
                // A long press: skip this set instead (VoiceOver: an action of its own).
                .simultaneousGesture(LongPressGesture(minimumDuration: 0.8).onEnded { _ in confirmSkip = true })
                .accessibilityAction(named: Text("Skip set")) { store.skipSet() }
            }
            ArrowButton(left: false, enabled: store.canStep(1)) { store.step(1) }
        }
    }

    /* ---------- the numbers behind the boxes ---------- */

    private func value(_ field: NumberField) -> Double {
        let fixing = store.viewing != nil
        switch field {
        case .weight: return fixing ? store.fixW : store.weight
        case .reps: return fixing ? store.fixR : store.reps
        case .seconds: return fixing ? store.fixSec : store.seconds
        }
    }

    private func set(_ field: NumberField, _ v: Double) {
        let fixing = store.viewing != nil
        let r = range(field)
        let clean = min(r.upperBound, max(r.lowerBound, field == .weight ? v : v.rounded()))
        switch field {
        case .weight: if fixing { store.fixW = clean } else { store.weight = clean }
        case .reps: if fixing { store.fixR = clean } else { store.reps = clean }
        case .seconds: if fixing { store.fixSec = clean } else { store.seconds = clean }
        }
    }

    private func nudge(_ field: NumberField, by d: Double) {
        let s = step(field)
        set(field, ((value(field) + d) / s).rounded() * s)
        WKInterfaceDevice.current().play(.click)
    }

    private func step(_ field: NumberField) -> Double {
        switch field {
        case .weight:
            let unit = store.entry?.weightUnit(store.unit) ?? store.unit
            return store.shownEntry?.step.flatMap { $0 > 0 ? $0 : nil } ?? (unit == "lb" ? 5 : 2.5)
        case .reps: return 1
        case .seconds: return 5
        }
    }

    private func range(_ field: NumberField) -> ClosedRange<Double> {
        switch field {
        case .weight: return 0...((store.shownEntry?.weightUnit(store.unit) ?? store.unit) == "lb" ? 1500 : 700)
        case .reps: return 0...200
        case .seconds: return 1...3600
        }
    }

    /// The box the crown turns when a set comes up: the phone's choice (reps, or weight), a hold's seconds.
    private func pickCrown(_ entry: Entry) {
        let field: NumberField? = entry.isCardio ? nil
            : entry.isTimed ? .seconds
            : (store.crownStartsOnWeight && !entry.isBodyweight ? .weight : .reps)
        if SessionStore.demoScreen == "edit-weight" { selected = .weight } else { selected = field }
        // After the set's lines came back in (‹ › gives them a new identity), not before.
        DispatchQueue.main.async { focus = selected }
        if SessionStore.demoScreen == "keypad" { keypad = .weight }
    }

    private func partnerNames(_ ei: Int) -> String? {
        guard let w = store.workout else { return nil }
        let names = Overview.partners(w.entries, ei)
        return names.isEmpty ? nil : names.joined(separator: ", ")
    }
}

/// A number you can turn: big, in a soft rounded box, its unit small beside it and its name under
/// it. Outlined in the accent, with the crown's mark, when the crown turns it.
struct NumberBox: View {
    let value: String
    let unit: String?
    let label: Text
    var tint: Color = .white
    let selected: Bool
    /// The digits' size, from the room the page has (SetPanel.digits).
    var size: CGFloat = 40
    /// No name line: the box is too short for it.
    var compact = false
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.accent) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // Apple Workout's set boxes (watchOS 26): the name small and in capitals on top, the number big under
        // it, both in the box's colour (the accent; orange on a warm-up), on a tint of that colour.
        let color = tint == .white ? accent : tint
        VStack(alignment: .leading, spacing: 0) {
            if !compact {
                HStack(spacing: 3) {
                    label.textCase(.uppercase)
                    if selected { Image(systemName: "digitalcrown.arrow.clockwise.fill").font(.system(size: 10)) }
                }
                .font(TypeScale.label)
                .lineLimit(1).minimumScaleFactor(0.8)
                .dynamicTypeSize(...DynamicTypeSize.large)
            }
            Spacer(minLength: 0)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(verbatim: value)
                    .font(.system(size: size, weight: .semibold, design: .rounded).monospacedDigit())
                    .contentTransition(.numericText())
                    // The digits roll to the new value instead of snapping, also on a fast Crown spin (owner 2026-11-11).
                    .animation(reduceMotion || dimmed ? nil : .snappy(duration: 0.22), value: value)
                    // Momentum (Direction B): each step stretches the digits up a touch and they spring back; a fast spin keeps them taut.
                    .keyframeAnimator(initialValue: 1.0, trigger: reduceMotion || dimmed ? "" : value) { digits, s in
                        digits.scaleEffect(x: 1, y: s, anchor: .bottom)
                    } keyframes: { _ in
                        LinearKeyframe(1.07, duration: 0.06)
                        SpringKeyframe(1.0, duration: 0.32, spring: Spring(response: 0.28, dampingRatio: 0.5))
                    }
                if let u = unit {
                    Text(verbatim: u).font(TypeScale.label).textCase(.uppercase)
                }
            }
            .lineLimit(1)
            .padding(.vertical, -size * 0.13) // the digits' own line is taller than they are: the box need not pay for it
            .minimumScaleFactor(0.5) // a safety net: smaller digits, never "62…"
        }
        .foregroundStyle(color.opacity(dimmed ? 0.7 : 1))
        .padding(.horizontal, 8).padding(.vertical, 3)
        // As tall as the page lets it: the numbers are what a glance is for.
        .frame(maxWidth: .infinity, minHeight: compact ? 32 : Theme.tap, maxHeight: (compact ? 6 : 22) + size * 0.93 + 4, alignment: .leading)
        // Flat, as Apple's (glass is for the buttons): a dark tint of the colour, an outline only in Always On.
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(dimmed ? Color.clear : color.opacity(0.22)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
            .stroke(color, lineWidth: selected ? 2 : (dimmed ? 1 : 0)))
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// What VoiceOver gets on a number box, wheel or not: its name and value, up and down a step, Edit for the keypad.
private struct BoxAccessibility: ViewModifier {
    let field: NumberField
    let value: Double
    let unit: String?
    let label: Text
    let step: Double
    let nudge: (NumberField, Double) -> Void
    let edit: () -> Void

    func body(content: Content) -> some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityValue(Text(verbatim: unit.map { "\(formatNumber(value)) \($0)" } ?? formatNumber(value)))
            .accessibilityHint(Text("Turn the Digital Crown to change it."))
            .accessibilityAdjustableAction { d in
                switch d {
                case .increment: nudge(field, step)
                case .decrement: nudge(field, -step)
                @unknown default: break
                }
            }
            .accessibilityAction(named: Text("Edit"), edit)
    }
}

/// The box the Crown turns: one detent is one step of the grid (`CrownWheel.choices`), `sensitivity: .low`, a
/// haptic per detent, so a fast spin cannot race. Each step goes to the set at once: what Done saves is what shows.
/// One outline (the box's own), no system focus ring.
struct CrownBox: View {
    let field: NumberField
    let choices: [Double]
    let value: Double
    let unit: String?
    let label: Text
    let tint: Color
    let plus: Bool
    let size: CGFloat
    let compact: Bool
    var focus: FocusState<NumberField?>.Binding
    let apply: (Double) -> Void
    let tap: () -> Void
    @State private var index = 0

    var body: some View {
        NumberBox(value: (plus && value > 0 ? "+" : "") + formatNumber(value), unit: unit, label: label, tint: tint, selected: true, size: size, compact: compact)
            .focusable()
            .focusEffectDisabled()
            .focused(focus, equals: field)
            .digitalCrownRotation(detent: $index, from: 0, through: max(choices.count - 1, 0), by: 1,
                                  sensitivity: .low, isContinuous: false, isHapticFeedbackEnabled: true)
            .onTapGesture(perform: tap) // a second tap: the keypad, as before
            .onAppear { index = choices.firstIndex(of: value) ?? 0; focus.wrappedValue = field }
            .onChange(of: index) { i in if choices.indices.contains(i), choices[i] != value { apply(choices[i]) } }
            .onChange(of: value) { v in if let i = choices.firstIndex(of: v), i != index { index = i } } // the keypad typed over it
    }
}

/// ‹ or ›, as tall as the button between them.
struct ArrowButton: View {
    let left: Bool
    let enabled: Bool
    let action: () -> Void
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        Button(action: action) {
            Image(systemName: left ? "chevron.left" : "chevron.right")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Color.white.opacity(enabled ? (dimmed ? 0.6 : 1) : 0.25))
                .frame(width: 30, height: Theme.tap)
                .glass(RoundedRectangle(cornerRadius: 10, style: .continuous), fill: dimmed ? Color.clear : Theme.surface, dimmed: dimmed)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!enabled)
        .accessibilityLabel(left ? Text("Previous set") : Text("Next set"))
    }
}

/*
 * An exercise with nothing left to do on the set page: a tap on its Overview row, a swipe back to it,
 * or the phone moving on first. It says what was done (the sets, the top set, a PR, the
 * load of each set as a bar) and where to go on: the next exercise, or Finish after the last one.
 * A skipped set that still waits becomes the hero, with Do set N and Skip. The numbers come from
 * DoneSummary (WatchCore), nothing new is stored. A tap on the result (the big number and the bars)
 * opens the last set to correct it, as ‹ did. A cardio exercise has no result to show here. On a 41 or 42 mm the last-time line and the PR
 * delta are left out for room (owner 2026-11-30).
 */
struct ExerciseDonePanel: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    @Environment(\.dynamicTypeSize) private var typeSize
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }   // demoAOD: CI's Always On
    /// 45 mm and up (198 pt): room for the last-time line and the PR delta.
    private var wide: Bool { WKInterfaceDevice.current().screenBounds.width >= 198 }
    /// Larger text than the case size's usual (a 49 mm starts at xLarge): the ladder and the small lines go, the rest stays readable.
    private var big: Bool { typeSize > (wide ? .xLarge : .large) }

    var body: some View {
        if let e = store.entry, let w = store.workout {
            let sum = DoneSummary.of(e)
            let next = DoneSummary.next(store.state, after: store.entryIndex)   // the app's own rule: back to an earlier open exercise too
            let unit = e.weightUnit(w.unit)
            VStack(spacing: wide ? 4 : 3) {
                Text(verbatim: e.name)
                    .font(.system(size: 16, weight: .semibold, design: .rounded))
                    .lineLimit(2)
                    .minimumScaleFactor(0.7)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                if let wait = sum.waiting {
                    waiting(e, sum, wait, unit: unit, next: next)
                } else {
                    done(e, sum, unit: unit, next: next)
                }
            }
            .padding(.horizontal, 2)
            .padding(.top, 4)       // clear of the clock's row
            .padding(.bottom, 20)   // clear of the page dots, as the set layout is
            .frame(maxHeight: .infinity, alignment: .top)   // the name always starts at the top, the buttons sit at the bottom
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        }
    }

    /* ---------- every set done ---------- */

    @ViewBuilder
    private func done(_ e: Entry, _ sum: DoneSummary, unit: String, next: Int?) -> some View {
        let last = next == nil
        status(Label { Text("Sets: \(Int64(sum.done)) of \(Int64(sum.total))") } icon: { Image(systemName: "checkmark") })
        if !e.isCardio, let top = sum.top {
            // The whole result is one button: it opens the last set to correct it (the old ‹), 44 pt tall at least.
            Button {
                guard store.touchAllowed else { return }
                store.step(-1)
            } label: {
                VStack(spacing: wide ? 4 : 3) {
                    hero(e, top, unit: unit, tint: last ? .white : accent, chip: prText(sum))
                    if !big, !sum.bars.isEmpty { ladder(sum) }
                }
                .frame(maxWidth: .infinity, minHeight: Theme.tap)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(Text("Previous set"))
            .accessibilityValue(Text(verbatim: spoken(e, top, unit: unit, chip: prText(sum))))
            .accessibilityIdentifier("doneBack")
        }
        if !big {
            if last {
                let c = DoneSummary.counts(store.state)
                small(Text("Exercises: \(Int64(c.exercises)) of \(Int64(c.of)), sets: \(Int64(c.sets))"))
            } else if wide, let l = e.last, !l.isEmpty {
                small(Text("Last time: \(l)"))
            }
        }
        Spacer(minLength: 0)
        HStack(spacing: 4) {
            listButton
            if let n = next, let target = store.workout?.entries[n] {
                glassButton(id: "doneNext", label: Text("Next") + Text(verbatim: ", \(target.name)")) { store.jump(to: n) } content: {
                    VStack(spacing: 0) {
                        if !big { Text("Next").font(.system(size: 12, weight: .medium, design: .rounded)).foregroundStyle(Theme.label2) }
                        if big { Text("Next") } else { Text(verbatim: target.name).lineLimit(1).truncationMode(.tail) }
                    }
                }
            } else {
                glassButton(id: "doneFinish", label: Text("Finish")) { store.tab = .overview } content: {
                    Text("Finish").foregroundStyle(accent.opacity(dimmed ? 0.75 : 1))
                }
            }
        }
    }

    /* ---------- a skipped set still waits ---------- */

    @ViewBuilder
    private func waiting(_ e: Entry, _ sum: DoneSummary, _ wait: Int, unit: String, next: Int?) -> some View {
        let place = SetNav.place(e, wait)
        let warm = e.sets[wait].warmup
        status(Label { warm ? Text("Skipped, warm-up") : Text("Skipped, set \(Int64(place.n)) of \(Int64(place.of))") } icon: { Image(systemName: "forward.fill") })
        if !e.isCardio { hero(e, e.sets[wait], unit: unit, tint: .white, chip: nil) }
        if !big, !e.isCardio { ladder(sum) }
        if !big, wide, let l = e.last, !l.isEmpty { small(Text("Last time: \(l)")) }
        Spacer(minLength: 0)
        HStack(spacing: 4) {
            Button {
                guard store.touchAllowed else { return }
                store.open(SetRef(entry: store.entryIndex, set: wait))
            } label: { warm ? Text("Warm-up") : Text("Do set \(Int64(place.n))") }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("doneDo")
            // Leaves it skipped and goes on: the next exercise, or the Overview after the last one.
            Button {
                guard store.touchAllowed else { return }
                if let n = next { store.jump(to: n) } else { store.tab = .overview }
            } label: {
                Text("Skip").font(.system(.body, design: .rounded).weight(.semibold)).lineLimit(1).minimumScaleFactor(0.6)
                    .padding(.horizontal, 8)
                    .frame(minWidth: 58, minHeight: Theme.tap)
                    .glass(Capsule(), fill: Theme.surface, dimmed: dimmed)
                    .overlay(Capsule().stroke(Theme.surface2, lineWidth: dimmed ? 1 : 0))
                    .contentShape(Capsule())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(Text("Skip"))
            .accessibilityIdentifier("doneSkip")
        }
    }

    /* ---------- parts ---------- */

    private func status(_ label: Label<Text, Image>) -> some View {
        // The answer to "did I get it all?": white and medium (owner photo 2026-11-30), 80% in Always On.
        label
            .font(TypeScale.second.weight(.medium))
            .foregroundStyle(Color.white.opacity(dimmed ? 0.8 : 1))
            .multilineTextAlignment(.center)
            .lineLimit(1)
            .minimumScaleFactor(0.8)   // 12 pt at the smallest
    }

    private func small(_ t: Text) -> some View {
        t.font(.system(.caption, design: .rounded)).foregroundStyle(Theme.label2)
            .lineLimit(1).minimumScaleFactor(0.8)
    }

    /// "PR", with the delta over the old best ("PR +2.5") where there is room.
    private func prText(_ sum: DoneSummary) -> String? {
        guard sum.isPR else { return nil }
        return wide ? sum.prDelta.map { "PR +\(formatNumber($0))" } ?? "PR" : "PR"
    }

    /// The big number and its unit, with the PR chip.
    private func hero(_ e: Entry, _ r: SetRow, unit: String, tint: Color, chip: String?) -> some View {
        let n = DoneSummary.numbers(r)
        let load = n.w > 0
        let number = e.isTimed ? formatNumber(n.sec) : load ? (e.isBodyweight ? "+" : "") + formatNumber(n.w) : formatNumber(n.r)
        let size: CGFloat = wide ? 40 : 32
        return HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(verbatim: number)
                .font(.system(size: size, weight: .bold, design: .rounded)).monospacedDigit()
                .foregroundStyle(tint.opacity(dimmed ? 0.75 : 1))
            Group {
                if e.isTimed { Text(verbatim: "s") }
                else if load { Text(verbatim: n.r > 0 ? "\(unit) × \(formatNumber(n.r))" : unit) }
                else { Text("Reps").textCase(.lowercase) }
            }
            .font(TypeScale.second).foregroundStyle(Theme.label2)
            if let chip {
                Text(verbatim: chip)
                    .font(.system(size: 12, weight: .bold, design: .rounded))
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .glass(Capsule(), fill: Theme.surface2, dimmed: dimmed)
                    .overlay(Capsule().stroke(Color.white.opacity(0.75), lineWidth: dimmed ? 1.5 : 0))
                    .accessibilityLabel(Text("New record") + Text(verbatim: String(chip.dropFirst(2))))   // "PR +2.5" says the gain too
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .accessibilityElement(children: .combine)
    }

    /// What VoiceOver says for the result: "62.5 kg × 10, PR +2.5".
    private func spoken(_ e: Entry, _ r: SetRow, unit: String, chip: String?) -> String {
        let n = DoneSummary.numbers(r)
        let load = n.w > 0
        let text = e.isTimed ? "\(formatNumber(n.sec)) s" : load ? "\(e.isBodyweight ? "+" : "")\(formatNumber(n.w)) \(unit)" + (n.r > 0 ? " × \(formatNumber(n.r))" : "") : "\(formatNumber(n.r)) \(String(localized: "Reps").lowercased())"
        return chip.map { "\(text), \($0)" } ?? text
    }

    /// One bar per set, as high as its load (DoneSummary): the top set the lightest and tallest, a warm-up a small
    /// orange ring, a set still waiting dashed. In Always On outlines only.
    private func ladder(_ sum: DoneSummary) -> some View {
        let h: CGFloat = wide ? 22 : 16
        return HStack(alignment: .bottom, spacing: 3) {
            ForEach(sum.bars.indices, id: \.self) { i in
                let b = sum.bars[i]
                Group {
                    switch b.kind {
                    case .warmup:
                        Circle().strokeBorder(Theme.orange.opacity(dimmed ? 0.75 : 1), lineWidth: 2).frame(width: 9, height: 9)
                    case .waiting:
                        RoundedRectangle(cornerRadius: 3, style: .continuous)
                            .stroke(Color.white.opacity(0.6), style: StrokeStyle(lineWidth: 1.5, dash: [3, 2]))
                            .frame(maxWidth: 26, minHeight: h * b.height, maxHeight: h * b.height)
                    case .work, .top:
                        let top = b.kind == .top
                        RoundedRectangle(cornerRadius: 3, style: .continuous)
                            .fill(dimmed ? Color.clear : Color(white: top ? 0.9 : 0.5))
                            .overlay(RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .stroke(Color(white: top ? 0.88 : 0.42), lineWidth: dimmed ? (top ? 2 : 1.5) : 0))
                            .frame(maxWidth: 26, minHeight: h * b.height, maxHeight: h * b.height)
                    }
                }
                .frame(minWidth: 9)
            }
        }
        .frame(height: h, alignment: .bottom)
        .padding(.horizontal, 6)
        .accessibilityHidden(true)   // the status line says the same
    }

    /// The list glyph: the Overview, from any state of this panel.
    private var listButton: some View {
        Button {
            guard store.touchAllowed else { return }
            store.tab = .overview
        } label: {
            Image(systemName: "list.bullet")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.white.opacity(dimmed ? 0.7 : 1))
                .frame(width: Theme.tap, height: Theme.tap)
                .glass(Circle(), fill: Theme.surface, dimmed: dimmed)
                .overlay(Circle().stroke(Theme.surface2, lineWidth: dimmed ? 1 : 0))
                .contentShape(Circle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(Text("Overview"))
        .accessibilityIdentifier("doneList")
    }

    /// The wide button beside the list glyph: glass in a capsule, outlined in Always On.
    private func glassButton<C: View>(id: String, label: Text, action: @escaping () -> Void, @ViewBuilder content: () -> C) -> some View {
        Button {
            guard store.touchAllowed else { return }
            action()
        } label: {
            content()
                .font(.system(.body, design: .rounded).weight(.semibold))
                .foregroundStyle(Color.white.opacity(dimmed ? 0.8 : 1))
                .padding(.horizontal, 8)
                .frame(maxWidth: .infinity, minHeight: Theme.tap)
                .glass(Capsule(), fill: Theme.surface, dimmed: dimmed)
                .overlay(Capsule().stroke(Theme.surface2, lineWidth: dimmed ? 1 : 0))
                .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}

/*
 * A value typed in, for what the crown's steps don't land on (62.25 kg, 13 reps in one go). The
 * number on top turns red when it is out of range, and ✓ saves only what fits (with nothing
 * typed it just closes, keeping the number shown). ✓ and ✕ take a tap on their whole shape:
 * glass draws no hit area, and only their glyphs took one (1.4.5).
 */
struct KeypadView: View {
    let field: NumberField
    let unit: String
    let start: Double
    let save: (Double) -> Void
    @State private var pad: Keypad
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accent) private var accent
    @Environment(\.onAccent) private var onAccent
    @Environment(\.isLuminanceReduced) private var dimmed

    init(field: NumberField, unit: String, start: Double, save: @escaping (Double) -> Void) {
        self.field = field
        self.unit = unit
        self.start = start
        self.save = save
        _pad = State(initialValue: Keypad(decimals: field == .weight ? 2 : 0))
    }

    private var range: ClosedRange<Double> {
        switch field {
        case .weight: return 0...(unit == "lb" ? 1500 : 700)
        case .reps: return 0...200
        case .seconds: return 1...3600
        }
    }

    var body: some View {
        GeometryReader { g in
            // Full screen, from the clock's row down: close and the number beside the clock, the keys fill the rest.
            // 18: the check bar stays clear of the rounded bottom edge (#1414: it sat under it on an Ultra).
            let keyH = max(26, (g.size.height - 36 - 34 - 5 * 4 - 18) / 4)
            VStack(spacing: 4) {
                HStack(spacing: 6) {
                    Button { dismiss() } label: {
                        // The glass inside the button: the whole circle takes the tap and shows the press.
                        Image(systemName: "xmark").font(.system(size: 14, weight: .bold)).frame(width: 32, height: 32)
                            .glass(Circle(), fill: Theme.surface2, dimmed: dimmed)
                            .contentShape(Circle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel(Text("Cancel"))
                    .padding(.leading, 8)   // in from the rounded top corner, where the screen cut it (#1414)
                    display
                }
                .frame(height: 36)
                .padding(.trailing, 50)   // the system clock
                ForEach([["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], [".", "0", "⌫"]], id: \.self) { keys in
                    HStack(spacing: 4) {
                        ForEach(keys, id: \.self) { key in keyButton(key, height: keyH) }
                    }
                }
                let ok = pad.confirms(range)
                Button {
                    guard ok else { return }
                    if let v = pad.value { save(v) }
                    dismiss()
                } label: {
                    Image(systemName: "checkmark")
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(dimmed || !ok ? accent : onAccent)
                        .frame(maxWidth: .infinity, minHeight: 34, maxHeight: 34)
                        .glass(Capsule(), tint: ok ? accent : nil, fill: dimmed || !ok ? Color.clear : accent, dimmed: dimmed || !ok)
                        .overlay(Capsule().stroke(accent, lineWidth: ok && !dimmed ? 0 : 1.5))
                        .contentShape(Capsule())   // the whole capsule, not only its glyph, takes the tap
                }
                .buttonStyle(PressStyle())
                .disabled(!ok)
                .padding(.horizontal, 10)   // the capsule's ends clear of the rounded bottom corners (#1414)
                .accessibilityLabel(Text("Save"))
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .top)
        }
        .padding(.horizontal, 4)
        .background(Color.black.ignoresSafeArea())
        .ignoresSafeArea()   // the whole screen; 10 pt kept clear above the bottom edge
        .toolbar(.hidden, for: .navigationBar)
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    /// The number typed (or the one it replaces, dim, until a key is pressed).
    private var display: some View {
        let typed = !pad.text.isEmpty
        let bad = typed && !pad.fits(range)
        return HStack(alignment: .firstTextBaseline, spacing: 2) {
            Text(verbatim: typed ? pad.text : formatNumber(start))
                .font(.system(size: 28, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(bad ? Theme.red : (typed ? Color.white : Theme.label3))
            if field != .reps {
                Text(verbatim: field == .seconds ? "s" : unit).font(TypeScale.label).textCase(.uppercase).foregroundStyle(Theme.label2)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func keyButton(_ key: String, height: CGFloat) -> some View {
        let off = key == "." && pad.decimals == 0
        Button {
            if key == "⌫" { pad.back() } else { pad.press(key) }
            WKInterfaceDevice.current().play(.click)
        } label: {
            Group {
                if key == "⌫" { Image(systemName: "delete.left") } else { Text(verbatim: key) }
            }
            .font(.system(size: 22, weight: .semibold, design: .rounded))
            .foregroundStyle(Color.white)
            .frame(maxWidth: .infinity, minHeight: height, maxHeight: height)
            .glass(RoundedRectangle(cornerRadius: 12, style: .continuous), fill: dimmed ? Color.clear : Theme.surface2, dimmed: dimmed)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .opacity(off ? 0 : 1)
        .disabled(off)
        .accessibilityLabel(key == "⌫" ? Text(verbatim: "⌫") : Text(verbatim: key))
    }
}

/// A LabelStyle chosen at run time (the Done button drops its word at the largest text sizes).
struct AnyLabelStyle: LabelStyle {
    private let make: (Configuration) -> AnyView

    init<S: LabelStyle>(_ style: S) {
        make = { AnyView(style.makeBody(configuration: $0)) }
    }

    func makeBody(configuration: Configuration) -> some View { make(configuration) }
}


/// The Drop mark: a step down, as in the set-types mockup (SF Symbols has no stairs). Drawn in the
/// text colour, `size` is the font size it stands beside.
struct StepDownGlyph: View {
    let size: CGFloat
    var body: some View {
        Path { p in
            p.move(to: CGPoint(x: 0.1, y: 0.2)); p.addLine(to: CGPoint(x: 0.45, y: 0.2)); p.addLine(to: CGPoint(x: 0.45, y: 0.5))
            p.addLine(to: CGPoint(x: 0.9, y: 0.5)); p.addLine(to: CGPoint(x: 0.9, y: 0.8))
        }
        .applying(CGAffineTransform(scaleX: size, y: size))
        .stroke(style: StrokeStyle(lineWidth: size * 0.16, lineCap: .round, lineJoin: .round))
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
