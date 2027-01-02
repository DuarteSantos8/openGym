import SwiftUI
import WatchKit

/*
 * The set page, read top to bottom like Apple's Workout: the exercise, which set this is (Warm-up,
 * Left or Right beside it, the superset's partner under it), the numbers in boxes, one wide button
 * with ‹ and › either side of it, and last time in the strip under that, above the page dots.
 *
 * The Digital Crown edits the numbers: it turns the box that is outlined (the reps, or the weight
 * when the phone says so), in the exercise's own steps. With the phone's "Tap first" switch on
 * (#1557) no box is outlined, and the crown does nothing, until one is tapped. A tap on the other box hands the crown to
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
    @Environment(\.decimalMark) private var mark
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        if let w = store.workout, let ref = store.shownRef,
           w.entries.indices.contains(ref.entry), w.entries[ref.entry].sets.indices.contains(ref.set) {
            let entry = w.entries[ref.entry]
            let fixing = store.viewing != nil
            // Last time takes nothing from the boxes: the page is 125 pt high on a 40 mm and 151 on an Ultra, never
            // enough for a line of its own (#2142), but the strip between the button and the page dots is free.
            GeometryReader { g in
                let last = lastTime(entry, ref: ref, fixing: fixing)
                let crowded = hasPlaceLine(entry, ref: ref, fixing: fixing)
                let under = SetFit.lastUnderButton(height: Double(g.size.height), strip: Double(g.safeAreaInsets.bottom), crowded: crowded)
                layout(entry, ref: ref, unit: entry.weightUnit(w.unit), fixing: fixing, last: under ? nil : last,
                       clear: CGFloat(SetFit.clearance(height: Double(g.size.height), crowded: crowded)))
                    .frame(width: g.size.width, height: g.size.height)
                    .overlay(alignment: .bottom) {
                        if under, let last = last {
                            lastLine(last)
                                .frame(height: CGFloat(SetFit.lastHeight))
                                .padding(.horizontal, 14) // clear of the rounded bottom corners
                                .offset(y: CGFloat(SetFit.lastHeight) + 2) // just under the button
                        }
                    }
            }
            .padding(.horizontal, 2)
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .animation(Motion.fade(reduceMotion, dimmed), value: ref)
            .onAppear { pickCrown(entry) }
            .onChange(of: ref) { _ in pickCrown(entry) }
            // The other side of a per-side set is a new set of numbers: with "tap first" on, it wants its own tap.
            .onChange(of: entry.sets[ref.set].sideUp) { _ in if store.crownWaitsForTap { pickCrown(entry) } }
            .fullScreenCover(item: $keypad) { field in
                KeypadView(field: field, unit: entry.weightUnit(w.unit), start: value(field), mark: mark) { set(field, $0) }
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
    private func layout(_ entry: Entry, ref: SetRef, unit: String, fixing: Bool, last: String?, clear: CGFloat) -> some View {
        let row = entry.sets[ref.set]
        // A tag row (side, warm-up, bands) under the name: the name gets two lines at most (SetPage name).
        let tagged = row.sideUp != nil || row.sides != nil || row.warmup || !(row.band ?? "").isEmpty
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
                        // Over a tag row one smaller line beats two: the second one pushed the boxes onto
                        // the button on a 40 mm ("Bulgarian Split Squat").
                        if tagged, clear > 0 { exerciseName(entry.name, size: 15, lines: 1) }
                        exerciseName(entry.name, size: 16, lines: tagged ? 2 : 3)
                            .minimumScaleFactor(0.6)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.leading, 8) // in line with the set pill beside the clock
                // No trailing inset: 4 pt there sent "Bulgarian Split Squat with Dumbbells" onto a third
                // line on a 40 mm per-side set, where it ran up into the set pill.
                .frame(maxWidth: .infinity, alignment: .leading)
                if hasPlaceLine(entry, ref: ref, fixing: fixing) || last != nil {
                    placeLine(entry, ref: ref, row: row, fixing: fixing, partner: partnerNames(ref.entry), last: last)
                }
                if fixing, row.sides != nil { sideSwitch }
                if entry.isCardio {
                    Spacer(minLength: 2)
                    Text("Log this one on your iPhone.")
                        .font(.footnote)
                        .foregroundStyle(Theme.label2)
                        .multilineTextAlignment(.center)
                        .minimumScaleFactor(0.7)
                } else {
                    numbers(entry, row: row, unit: unit).frame(maxHeight: .infinity)
                }
                if fixing, let kind = store.effortKind, Effort.rates(kind, entry, row) { fixEffort(kind) }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .id(ref)
            .transition(Motion.nudge(store.lastStep, reduceMotion: reduceMotion))
            bottomRow(entry, fixing: fixing).padding(.top, clear)
        }
    }

    /// What this set was last time, when the phone sent it and Settings has it on: not on a warm-up, not on a fix.
    private func lastTime(_ entry: Entry, ref: SetRef, fixing: Bool) -> String? {
        guard !fixing, store.show.showLast, !entry.sets[ref.set].warmup, let last = entry.last, !last.isEmpty else { return nil }
        return last
    }

    private func lastLine(_ last: String) -> some View {
        Text("Last time: \(last)")
            .font(.system(size: 12, design: .rounded))
            .foregroundStyle(Theme.label2)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .dynamicTypeSize(...DynamicTypeSize.large)
    }

    /// Whether anything sits between the name and the boxes: a tag, the superset's partner, the sides of a fix.
    private func hasPlaceLine(_ entry: Entry, ref: SetRef, fixing: Bool) -> Bool {
        let row = entry.sets[ref.set]
        return fixing || row.warmup || !(row.band ?? "").isEmpty || row.sideUp != nil || partnerNames(ref.entry) != nil
    }

    /// The exercise's name at one size; one line is used only when it fits whole (ViewThatFits).
    private func exerciseName(_ name: String, size: CGFloat, lines: Int) -> some View {
        Text(verbatim: name)
            .font(.system(size: size, weight: .bold, design: .rounded))
            .lineLimit(lines)
    }

    /// What kind of set: warm-up, bands, the side up, done (when it is a fix), the superset's partner; `last`:
    /// last time as well, where there is no room for it under the button.
    private func placeLine(_ entry: Entry, ref: SetRef, row: SetRow, fixing: Bool, partner: String?, last: String?) -> some View {
        let side = fixing ? store.fixSide : row.sideUp
        return HStack(spacing: 4) {
            // "Set 2 of 4" is the top row's pill now (SetPill).
            if row.warmup { Tag(text: Text("Warm-up"), color: Theme.warmup) }
            // Resistance bands (phone lib/bands.js): the band names, as the phone sent them.
            if let band = row.band, !band.isEmpty { Tag(text: Text(verbatim: band), color: Theme.yellow) }
            if !fixing, side == "L" { Tag(text: Text("Left"), color: Theme.teal) }
            if !fixing, side == "R" { Tag(text: Text("Right"), color: Theme.teal) }
            if fixing { Tag(text: Text("Done"), color: store.accent) }
            if let partner = partner, !fixing {
                Label { Text(verbatim: partner) } icon: { Image(systemName: "link") }
                    .font(.system(.caption2, design: .rounded))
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
            if let last = last { lastLine(last) }
        }
        .padding(.leading, 8)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }

    /// The two sides of a per-side set being fixed: which one the numbers are.
    private var sideSwitch: some View {
        HStack(spacing: 4) {
            ForEach(["L", "R"], id: \.self) { side in
                Button { store.setFixSide(side) } label: {
                    Text(side == "L" ? LocalizedStringKey("Left") : LocalizedStringKey("Right"))
                        .font(.system(.caption2, design: .rounded).weight(.bold))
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

    /// The effort on a set being fixed: the one logged (#1603), and a tap goes
    /// through the quick ratings and back to it.
    private func fixEffort(_ kind: String) -> some View {
        let v = store.fixEffort ?? store.fixRated
        let color = v.map { Effort.color(kind, $0) } ?? Theme.label2
        return Button {
            store.fixEffort = Effort.next(kind, picked: store.fixEffort, logged: store.fixRated)
            WKInterfaceDevice.current().play(.click)
        } label: {
            Text(verbatim: "\(Effort.name(kind)) \(v.map { Effort.chipLabel(kind, $0, mark: mark) } ?? "–")")
                .font(.system(.caption2, design: .rounded).weight(.semibold).monospacedDigit())
                .foregroundStyle(color)
                .padding(.horizontal, 10)
                .frame(minHeight: 24)
                .glass(Capsule(), tint: color.opacity(0.35), fill: color.opacity(0.18), dimmed: dimmed)
                .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(Text("Effort"))
        .accessibilityValue(v.map { Text(verbatim: "\(Effort.name(kind)) \(Effort.chipLabel(kind, $0, mark: mark))") } ?? Text("None"))
        .accessibilityHint(Text("Tap to change it."))
    }

    /// The boxes: weight and reps; reps and the added weight on a bodyweight set; a hold's seconds.
    @ViewBuilder private func numbers(_ entry: Entry, row: SetRow, unit: String) -> some View {
        let tint = row.warmup ? Theme.warmup : Color.white
        HStack(spacing: 6) {
            if entry.isTimed {
                box(.seconds, value: value(.seconds), unit: "s", label: Text("Hold"), tint: tint)
                if (row.w ?? 0) > 0 { box(.weight, value: value(.weight), unit: unit, label: Text("Weight"), tint: tint) }
            } else if entry.isBodyweight {
                box(.reps, value: value(.reps), unit: nil, label: Text("Reps"), tint: tint)
                box(.weight, value: value(.weight), unit: unit, label: Text("Added weight"), tint: tint, plus: true)
            } else {
                box(.weight, value: value(.weight), unit: unit, label: Text("Weight"), tint: tint)
                box(.reps, value: value(.reps), unit: nil, label: Text("Reps"), tint: tint)
            }
        }
    }

    @ViewBuilder private func box(_ field: NumberField, value: Double, unit: String?, label: Text, tint: Color, plus: Bool = false) -> some View {
        // The tapped box takes the Crown one grid step per detent (Coaich G18). The raw Crown binding raced on
        // the wrist (owner 2026-11-09, again after #916); the system wheel drew a second square (owner, same day).
        if selected == field && !dimmed {
            CrownBox(field: field, choices: CrownWheel.choices(step: step(field), range: range(field), current: value),
                     value: value, unit: unit, label: label, tint: tint, plus: plus, focus: $focus,
                     apply: { set(field, $0) }, tap: { keypad = field })
                .modifier(BoxAccessibility(field: field, value: value, unit: unit, label: label, step: step(field),
                                           nudge: nudge, edit: { keypad = field }))
        } else {
            NumberBox(value: (plus && value > 0 ? "+" : "") + NumberText.string(value, mark: mark), unit: unit, label: label, tint: tint, selected: false)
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

    /// The box the crown turns when a set comes up: the phone's choice (reps, or weight), a hold's seconds; none
    /// while the phone's switch says a tap comes first (#1557).
    private func pickCrown(_ entry: Entry) {
        let field: NumberField? = entry.isCardio || store.crownWaitsForTap ? nil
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
    @ScaledMetric(relativeTo: .largeTitle) private var size: CGFloat = 40
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.accent) private var accent

    var body: some View {
        // Apple Workout's set boxes (watchOS 26): the name small and in capitals on top, the number big under
        // it, both in the box's colour (the accent; orange on a warm-up), on a tint of that colour.
        let color = tint == .white ? accent : tint
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 3) {
                label.textCase(.uppercase)
                if selected { Image(systemName: "digitalcrown.arrow.clockwise.fill").font(.system(size: 10)) }
            }
            .font(.system(size: 13, weight: .semibold, design: .rounded))
            .lineLimit(1).minimumScaleFactor(0.8)
            .dynamicTypeSize(...DynamicTypeSize.large)
            Spacer(minLength: 0)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(verbatim: value)
                    .font(.system(size: size, weight: .semibold, design: .rounded).monospacedDigit())
                    .contentTransition(.numericText())
                if let u = unit {
                    Text(verbatim: u).font(.system(size: 14, weight: .semibold, design: .rounded))
                }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.3) // the largest text sizes: smaller digits, never "62…"
        }
        .foregroundStyle(color.opacity(dimmed ? 0.7 : 1))
        .padding(.horizontal, 8).padding(.vertical, 3)
        // As tall as the page lets it (the numbers are what a glance is for), up to 96 pt on the biggest cases;
        // under a long name on a 40 mm down to 36, or the button went down toward the page dots.
        .frame(maxWidth: .infinity, minHeight: 36, maxHeight: 96, alignment: .leading)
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
    @Environment(\.decimalMark) private var mark

    func body(content: Content) -> some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityValue(Text(verbatim: unit.map { "\(NumberText.string(value, mark: mark)) \($0)" } ?? NumberText.string(value, mark: mark)))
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
    var focus: FocusState<NumberField?>.Binding
    let apply: (Double) -> Void
    let tap: () -> Void
    @State private var index = 0
    @Environment(\.decimalMark) private var mark

    var body: some View {
        NumberBox(value: (plus && value > 0 ? "+" : "") + NumberText.string(value, mark: mark), unit: unit, label: label, tint: tint, selected: true)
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

/// An exercise with nothing left to do on the set page (picked on the Overview after it was done):
/// ‹ looks back at its sets, a skipped one waits behind ›.
struct ExerciseDonePanel: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }

    var body: some View {
        let left = store.entry?.sets.contains { !$0.done } ?? false
        // The whole name, however long: squeezed for height it shrank to one line and ended in "…". So the
        // page is tried from full to small, and gives up the symbol before it cuts the name. Only a name too
        // long for all of them shrinks (the last one).
        ViewThatFits(in: .vertical) {
            page(left: left, nameSize: 16, symbol: 34)
            page(left: left, nameSize: 16, symbol: 24)
            page(left: left, nameSize: 16, symbol: nil)
            page(left: left, nameSize: 14, symbol: nil)
            page(left: left, nameSize: 14, symbol: nil, lines: 3)
        }
        .padding(.horizontal, 2)
        // A little past the page at both ends, still clear of the clock and the page dots.
        .padding(.top, -6)
        .padding(.bottom, -4)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    /// `symbol`: its size, nil for none. `lines`: at most so many for the name, smaller to fit them; nil: all it needs.
    private func page(left: Bool, nameSize: CGFloat, symbol: CGFloat?, lines: Int? = nil) -> some View {
        // In the middle of the page, its line in the body size and white: it was small and grey, and hard
        // to read mid-workout (#1639).
        VStack(spacing: symbol == 34 ? 6 : 3) {
            Spacer(minLength: 0)
            if let e = store.entry {
                Text(verbatim: e.name)
                    .font(.system(size: nameSize, weight: .semibold, design: .rounded))
                    .lineLimit(lines)
                    .minimumScaleFactor(lines == nil ? 1 : 0.65)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: lines == nil)
            }
            if let symbol = symbol {
                Image(systemName: left ? "forward.circle" : "checkmark.circle.fill")
                    .font(.system(size: symbol))
                    .foregroundStyle(left ? Theme.label2 : accent)
                    .accessibilityHidden(true)
            }
            Text(left ? LocalizedStringKey("A skipped set is still waiting.") : LocalizedStringKey("All sets done"))
                .font(.system(.body, design: .rounded).weight(.medium))
                .foregroundStyle(dimmed ? Theme.label2 : Color.white)
                .multilineTextAlignment(.center)
                .lineLimit(3)
                .minimumScaleFactor(0.7)
            Spacer(minLength: 0)
            HStack(spacing: 4) {
                ArrowButton(left: true, enabled: store.canStep(-1)) { store.step(-1) }
                Button { store.tab = .overview } label: { Text("Overview").lineLimit(1).minimumScaleFactor(0.6) }
                    .buttonStyle(RowButtonStyle(alignment: .center))
                ArrowButton(left: false, enabled: store.canStep(1)) { store.step(1) }
            }
        }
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
    /// The decimal sign on the key and in the number. Only what shows: the pad types and reads a point.
    let mark: String
    let save: (Double) -> Void
    @State private var pad: Keypad
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accent) private var accent
    @Environment(\.onAccent) private var onAccent
    @Environment(\.isLuminanceReduced) private var dimmed

    init(field: NumberField, unit: String, start: Double, mark: String, save: @escaping (Double) -> Void) {
        self.field = field
        self.unit = unit
        self.start = start
        self.mark = mark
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
                    .environment(\.layoutDirection, .leftToRight) // 1 2 3 in Arabic too, not 3 2 1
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
            Text(verbatim: typed ? NumberText.shown(pad.text, mark: mark) : NumberText.string(start, mark: mark))
                .font(.system(size: 28, weight: .semibold, design: .rounded).monospacedDigit())
                .foregroundStyle(bad ? Theme.red : (typed ? Color.white : Theme.label3))
            if field != .reps {
                Text(verbatim: field == .seconds ? "s" : unit).font(.system(size: 13, weight: .medium, design: .rounded)).foregroundStyle(Theme.label2)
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
                if key == "⌫" { Image(systemName: "delete.left") } else { Text(verbatim: NumberText.shown(key, mark: mark)) }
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
        .accessibilityLabel(key == "⌫" ? Text(verbatim: "⌫") : Text(verbatim: NumberText.shown(key, mark: mark)))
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
