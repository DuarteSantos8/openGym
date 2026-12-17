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
    @State private var showBlueprint = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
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
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .animation(Motion.fade(reduceMotion, dimmed), value: ref)
            .onAppear { pickCrown(entry) }
            .onChange(of: ref) { _ in pickCrown(entry) }
            .fullScreenCover(item: $keypad) { field in
                KeypadView(field: field, unit: entry.weightUnit(w.unit), start: value(field)) { set(field, $0) }
            }
            .sheet(isPresented: $showBlueprint) {
                ExerciseDetailSheet(entry: entry, weight: value(.weight), unit: entry.weightUnit(w.unit))
                    .environmentObject(store)
                    .modifier(DemoEnvironment())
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
        // A tag row (side, warm-up, bands, fixing) under the name: the name gets two lines at most (SetPage name).
        let tagged = fixing || row.sideUp != nil || row.sides != nil || row.warmup || !(row.band ?? "").isEmpty
        let fit = room(entry, ref: ref, row: row, fixing: fixing, height: height)
        let partnerLine = fit.partner
        let lastLine = fit.last
        let twoLines = fit.twoLines
        let blueprint = hasBlueprint(entry, unit: unit)
        VStack(spacing: 3) {
            // The set's lines move with ‹ › (Motion.nudge); the arrows and the button stay still.
            VStack(alignment: .leading, spacing: 3) {
                if blueprint {
                    Button { showBlueprint = true } label: {
                        headerRow(entry, twoLines: twoLines, tagged: tagged, blueprint: true)
                    }
                    .buttonStyle(PressStyle())
                    .disabled(dimmed)
                } else {
                    headerRow(entry, twoLines: twoLines, tagged: tagged, blueprint: false)
                }
                placeLine(entry, ref: ref, row: row, fixing: fixing, partner: partnerLine ? nil : partnerNames(ref.entry))
                if partnerLine, let partners = partnerNames(ref.entry) {
                    Label { Text(verbatim: partners) } icon: { Image(systemName: "link") }
                        .font(.system(.caption2, design: .rounded))
                        .foregroundStyle(Theme.purple)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .accessibilityLabel(Text("Superset") + Text(verbatim: ", \(partners)"))
                        .padding(.leading, 8)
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
                if lastLine, !fixing, !row.warmup, store.show.showLast, let last = entry.last, !last.isEmpty {
                    Text("Last time: \(last)")
                        .font(.system(size: 12, design: .rounded))
                        .foregroundStyle(Theme.label2)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .dynamicTypeSize(...DynamicTypeSize.large)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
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
        var spare = height - 146
        let hasPlace = fixing || row.warmup || !(row.band ?? "").isEmpty || row.sideUp != nil
        if hasPlace { spare -= 20 }
        if fixing, row.sides != nil { spare -= 26 }
        let partner = !fixing && partnerNames(ref.entry) != nil && spare >= 15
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

    private func headerRow(_ entry: Entry, twoLines: Bool, tagged: Bool, blueprint: Bool) -> some View {
        HStack(spacing: 6) {
            if store.show.showClip, let clip = store.clips[entry.id] {
                ClipView(clip: clip, animating: store.tab == .set).frame(width: 28, height: 28)
            }
            ViewThatFits(in: .horizontal) {
                exerciseName(entry.name, size: 22, lines: 1)
                exerciseName(entry.name, size: 18, lines: 1)
                exerciseName(entry.name, size: 16, lines: 1)
                exerciseName(entry.name, size: twoLines ? 18 : 15, lines: tagged ? 2 : 3)
                    .minimumScaleFactor(0.6)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if blueprint {
                Spacer(minLength: 2)
                Image(systemName: "info.circle")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.label2)
                    .opacity(dimmed ? 0 : 1)
            }
        }
        .padding(.leading, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    /// `partner`: on a small screen the superset's partner goes on this line instead of one of its own.
    private func placeLine(_ entry: Entry, ref: SetRef, row: SetRow, fixing: Bool, partner: String?) -> some View {
        let side = fixing ? store.fixSide : row.sideUp
        let effortKind = (fixing && !row.warmup && !entry.isCardio) ? store.effortKind : nil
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
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .frame(maxWidth: 40)
            }
            if let kind = effortKind {
                Spacer(minLength: 4)
                fixEffort(kind)
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, effortKind != nil ? 2 : 0)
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
        .padding(.leading, 8)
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
                .font(.system(.caption2, design: .rounded).weight(.semibold).monospacedDigit())
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .padding(.horizontal, 8)
                .frame(minHeight: 22)
                .glass(Capsule(), tint: v == nil ? nil : color.opacity(0.35), fill: v == nil ? Theme.surface : color.opacity(0.18), dimmed: dimmed)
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
            NumberBox(value: (plus && value > 0 ? "+" : "") + formatNumber(value), unit: unit, label: label, tint: tint, selected: false)
                .onTapGesture { selected = field; focus = field }
                .modifier(BoxAccessibility(field: field, value: value, unit: unit, label: label, step: step(field),
                                           nudge: nudge, edit: { keypad = field }))
        }
    }

    /// ‹ the button ›: Done (or Start hold) on the set up next, Save on a set being fixed.
    @ViewBuilder private func bottomRow(_ entry: Entry, fixing: Bool) -> some View {
        HStack(spacing: 3) {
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

    /// The box the crown turns when a set comes up: the phone's choice (reps, or weight), a hold's seconds.
    private func pickCrown(_ entry: Entry) {
        let field: NumberField? = entry.isCardio ? nil
            : entry.isTimed ? .seconds
            : (store.crownStartsOnWeight && !entry.isBodyweight ? .weight : .reps)
        if SessionStore.demoScreen == "edit-weight" { selected = .weight } else { selected = field }
        // After the set's lines came back in (‹ › gives them a new identity), not before.
        DispatchQueue.main.async { focus = selected }
        if SessionStore.demoScreen == "keypad" { keypad = .weight }
        if SessionStore.demoScreen == "blueprint" { showBlueprint = true }
    }

    private func partnerNames(_ ei: Int) -> String? {
        guard let w = store.workout else { return nil }
        let names = Overview.partners(w.entries, ei)
        return names.isEmpty ? nil : names.joined(separator: ", ")
    }

    private func hasBlueprint(_ entry: Entry, unit: String) -> Bool {
        if store.clips[entry.id] != nil { return true }
        if !(entry.note ?? "").isEmpty || !(entry.cues ?? []).isEmpty || !(entry.muscles ?? [:]).isEmpty { return true }
        if let kind = entry.loadKind, kind == "pairs" || kind == "single" {
            let inv = (entry.unit == nil || entry.unit == store.workout?.unit) ? store.workout?.plateInv : nil
            return PlateMath.label(total: value(.weight), bar: entry.bar ?? 0, single: kind == "single", unit: unit, inventory: inv) != nil
        }
        return false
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
        .padding(.horizontal, 8).padding(.vertical, 5)
        // As tall as the page lets it (the numbers are what a glance is for), up to 96 pt on the biggest cases.
        .frame(maxWidth: .infinity, minHeight: Theme.tap, maxHeight: 96, alignment: .leading)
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
    var focus: FocusState<NumberField?>.Binding
    let apply: (Double) -> Void
    let tap: () -> Void
    @State private var index = 0

    var body: some View {
        NumberBox(value: (plus && value > 0 ? "+" : "") + formatNumber(value), unit: unit, label: label, tint: tint, selected: true)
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
            Image(systemName: left ? "chevron.backward" : "chevron.forward")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Color.white.opacity(enabled ? (dimmed ? 0.6 : 1) : 0.25))
                .frame(width: 34, height: Theme.tap)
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
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        let left = store.entry?.sets.contains { !$0.done } ?? false
        let still = (store.show.showClip && !dimmed) ? store.entry.flatMap { store.clips[$0.id]?.images.first } : nil
        VStack(spacing: 6) {
            Spacer(minLength: 4)
            if let e = store.entry {
                Text(verbatim: e.name)
                    .font(.system(.headline, design: .rounded).weight(.bold))
                    .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ZStack(alignment: .bottomTrailing) {
                if let image = still {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .brightness(-0.15)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .frame(width: 42, height: 42)
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(Theme.surface2.opacity(0.6), lineWidth: 1))
                    Image(systemName: left ? "forward.circle.fill" : "checkmark.circle.fill")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(left ? Theme.label2 : accent)
                        .frame(width: 18, height: 18)
                        .background(Circle().fill(Color.black))
                        .offset(x: 4, y: 4)
                } else {
                    Image(systemName: left ? "forward.circle" : "checkmark.circle.fill")
                        .font(.system(size: 36))
                        .foregroundStyle(left ? Theme.label2 : accent.opacity(dimmed ? 0.75 : 1))
                }
            }
            .accessibilityHidden(true)
            Text(left ? LocalizedStringKey("A skipped set is still waiting.") : LocalizedStringKey("All sets done"))
                .font(.system(.subheadline, design: .rounded).weight(.semibold))
                .foregroundStyle(Color.white.opacity(dimmed ? 0.65 : 0.85))
                .multilineTextAlignment(.center)
                .minimumScaleFactor(0.8)
            Spacer(minLength: 4)
            HStack(spacing: 3) {
                ArrowButton(left: true, enabled: store.canStep(-1)) { store.step(-1) }
                Button { store.tab = .overview } label: {
                    Text("Overview")
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, minHeight: Theme.tap)
                }
                .buttonStyle(RowButtonStyle())
                ArrowButton(left: false, enabled: store.canStep(1)) { store.step(1) }
            }
        }
        .padding(.horizontal, 2)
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

/// Exercise Blueprint sheet: hero clip, live on-watch plate math, standing setup pin, cues, and muscles.
struct ExerciseDetailSheet: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    let entry: Entry
    let weight: Double
    let unit: String

    private var dimmed: Bool { luminanceReduced || SessionStore.demoAOD }

    private var plateText: String? {
        guard let kind = entry.loadKind, kind == "pairs" || kind == "single" else { return nil }
        let inv = (entry.unit == nil || entry.unit == store.workout?.unit) ? store.workout?.plateInv : nil
        return PlateMath.label(total: weight, bar: entry.bar ?? 0, single: kind == "single",
                               unit: unit, inventory: inv)
    }

    private var plateFormula: String? {
        guard entry.loadKind == "pairs", let bar = entry.bar, bar > 0 else { return nil }
        let inv = (entry.unit == nil || entry.unit == store.workout?.unit) ? store.workout?.plateInv : nil
        let plates = PlateMath.breakdown(total: weight, bar: bar, single: false, unit: unit, inventory: inv)
        guard !plates.isEmpty else { return nil }
        let loadedPerSide = plates.reduce(0, +)
        let actualTotal = bar + 2 * loadedPerSide
        return "\(PlateMath.fmt(bar)) + 2 × \(PlateMath.fmt(loadedPerSide)) = \(PlateMath.fmt(actualTotal)) \(unit)"
    }

    private var muscleLine: String? {
        guard let m = entry.muscles, !m.isEmpty else { return nil }
        let names = store.workout?.muscleNames ?? [:]
        let sorted = m.sorted { $0.value > $1.value }.map { names[$0.key] ?? $0.key }
        return sorted.isEmpty ? nil : sorted.joined(separator: " · ")
    }

    var body: some View {
        let big = WKInterfaceDevice.current().screenBounds.width >= 195
        let clipSize: CGFloat = big ? 96 : 72
        ZStack {
            Color.black.ignoresSafeArea()
            BezelAura(color: accent, opacity: 0.24, mask: .top)
            ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Button { dismiss() } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 28, height: 28)
                                .glass(Circle(), fill: dimmed ? Color.clear : Theme.surface2, dimmed: dimmed)
                                .overlay(Circle().stroke(Theme.surface2, lineWidth: dimmed ? 1 : 0))
                                .contentShape(Circle())
                        }
                        .buttonStyle(PressStyle())
                        .accessibilityLabel(Text("Back"))
                        Text(verbatim: entry.name)
                            .font(.system(.headline, design: .rounded).weight(.semibold))
                            .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                        Spacer(minLength: 0)
                    }
                    .padding(.top, big ? 10 : 6)
                    .padding(.trailing, 54)

                    if let clip = store.clips[entry.id] {
                        HStack {
                            Spacer(minLength: 0)
                            if dimmed {
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(Theme.surface2, lineWidth: 1)
                                    .frame(width: clipSize, height: clipSize)
                            } else {
                                ClipView(clip: clip, animating: true)
                                    .frame(width: clipSize, height: clipSize)
                                    .brightness(-0.15)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .stroke(Theme.surface2.opacity(0.6), lineWidth: 1))
                            }
                            Spacer(minLength: 0)
                        }
                    }

                    if let plates = plateText {
                        VStack(spacing: 3) {
                            Text(verbatim: plates)
                                .font(.system(.subheadline, design: .rounded).weight(.bold).monospacedDigit())
                                .foregroundStyle(Theme.teal.opacity(dimmed ? 0.8 : 1))
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 3)
                                .background(Capsule().fill(dimmed ? Color.clear : Theme.teal.opacity(0.18)))
                                .overlay(Capsule().stroke(Theme.teal.opacity(0.55), lineWidth: dimmed ? 1 : 0))
                                .frame(maxWidth: .infinity)
                            if let formula = plateFormula {
                                Text(verbatim: formula)
                                    .font(.system(.caption2, design: .rounded).monospacedDigit())
                                    .foregroundStyle(Theme.label2)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                                    .frame(maxWidth: .infinity)
                            }
                        }
                    }

                    if let note = entry.note, !note.isEmpty {
                        HStack(alignment: .firstTextBaseline, spacing: 5) {
                            Image(systemName: "pin.fill")
                                .font(.system(.caption2, design: .rounded))
                                .foregroundStyle(accent.opacity(dimmed ? 0.75 : 1))
                                .accessibilityHidden(true)
                            Text(verbatim: note)
                                .font(.system(.footnote, design: .rounded).weight(.semibold))
                                .foregroundStyle(accent.opacity(dimmed ? 0.75 : 1))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }

                    if let cues = entry.cues, !cues.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(Array(cues.enumerated()), id: \.offset) { i, cue in
                                Text(verbatim: "\(i + 1). \(cue)")
                                    .font(.system(.footnote, design: .rounded))
                                    .foregroundStyle(.white.opacity(dimmed ? 0.75 : 0.92))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }

                    if let muscles = muscleLine {
                        Text(verbatim: muscles)
                            .font(.system(.caption2, design: .rounded))
                            .foregroundStyle(Theme.label2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Color.clear.frame(height: 1).id("blueprint-end")
                }
                .scenePadding(.horizontal)
                .padding(.top, 2)
                .padding(.bottom, 12)
            }
            .ignoresSafeArea(edges: .top)
            .onAppear { if SessionStore.argument("-OpenGymWatchScroll") == "end" { proxy.scrollTo("blueprint-end", anchor: .bottom) } }
            }
        }
        .presentationBackground(.black)
        .toolbar(.hidden, for: .navigationBar)
    }
}
