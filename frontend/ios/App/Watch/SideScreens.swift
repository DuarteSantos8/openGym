import SwiftUI
import WatchKit

/*
 * The screens around the set: the Metrics page beside it and the music after that, the weigh-in
 * before a workout started here, "All done?" when nothing was logged for a while, and the summary
 * at the end. Same look as the rest: black, grey boxes, the accent on the one thing to press.
 */

/* ---------- Metrics: the numbers of the whole workout, like Apple Workout's ---------- */

struct MetricsPage: View {
    @EnvironmentObject var store: SessionStore
    @ObservedObject var health: WorkoutManager // its rows come and go, and the sizes follow how many there are
    @Environment(\.locale) private var locale
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        GeometryReader { g in
            let w = store.workout
            let volume = w.map { SessionCore.summary($0, end: Date().timeIntervalSince1970 * 1000).volume } ?? 0
            let live = health.enabled || health.running
            let rows = (store.workoutStart != nil ? 1 : 0) + (live && store.show.showHr ? 1 : 0) + (live && store.show.showKcal ? 1 : 0)
                + (volume > 0 ? 1 : 0) + (w != nil ? 1 : 0)
            // Apple Workout's summary: every row one size, 1.02 of it apart, filling the page down to the dots
            // (fewer rows do not grow past five's size).
            let size = (g.size.height - 10) / (WorkoutRow.pitch * CGFloat(max(rows, 5)))
            VStack(alignment: .leading, spacing: 0) {
                if let start = store.workoutStart {
                    // Kept by the system, whole seconds (no hundredths at the gym, owner 11-10); paused on the phone (#976): it stands.
                    Text(timerInterval: SafeNum.timerRange(start, Date.distantFuture), pauseTime: store.workoutPausedAt, countsDown: false)
                        .font(.system(size: size, weight: .medium).monospacedDigit())
                        .foregroundStyle(Theme.yellow.opacity(dimmed ? 0.75 : 1))
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(height: size * WorkoutRow.pitch, alignment: .leading)
                        .accessibilityLabel(Text("Time"))
                }
                HealthRows(health: health, size: size, showHr: store.show.showHr, showKcal: store.show.showKcal)
                if let w {
                    let p = store.progress
                    if volume > 0 {
                        WorkoutRow(value: Text(verbatim: volume.formatted(.number.precision(.fractionLength(0)).locale(locale))),
                                   unit: .word(Text(verbatim: w.unit)), size: size)
                            .accessibilityLabel(Text("Volume"))
                    }
                    WorkoutRow(value: Text(verbatim: "\(p.done)/\(p.total)"), unit: .label(Text("Sets")), size: size)
                }
                Spacer(minLength: 0)
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .topLeading)
        }
        .ignoresSafeArea(edges: .bottom)
        .clearOfPageDots()
        .background(BezelAura(color: Theme.yellow, opacity: 0.09, mask: .top))
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }
}

/// One row of the summary as Apple's Workout draws it: the number in SF Compact medium, and beside it a
/// heart, a short unit as a word on the baseline ("KG"), or a longer one in small capitals ending on it ("ACTIVE / KCAL").
struct WorkoutRow: View {
    enum Unit { case heart, word(Text), label(Text) }
    static let pitch: CGFloat = 1.02
    let value: Text
    let unit: Unit
    let size: CGFloat
    var color: Color = .white
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        HStack(alignment: .lastTextBaseline, spacing: size * 0.06) {
            value.font(.system(size: size, weight: .medium).monospacedDigit())
                .foregroundStyle(color.opacity(dimmed ? 0.75 : 1))
            switch unit {
            case .heart:
                Text(Image(systemName: "heart.fill")).font(.system(size: size * 0.52)).baselineOffset(size * 0.06)
                    .foregroundStyle(Theme.red.opacity(dimmed ? 0.75 : 1))
            case .word(let t):
                t.font(.system(size: size * 0.6, weight: .medium)).textCase(.uppercase)
                    .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
            case .label(let t):
                t.font(.system(size: max(12, size * 0.3), weight: .semibold)).textCase(.uppercase)
                    .lineSpacing(-size * 0.04).lineLimit(2).fixedSize()
                    .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6) // a long number shrinks to the width, never to the row's height
        .fixedSize(horizontal: false, vertical: true)
        // Rows sit closer than the font's own line (digits have no descenders), as Apple's do.
        .frame(height: size * Self.pitch, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// openGym's mark in a circle where Apple's Workout shows the workout's symbol: brand green on a dark tint of it.
struct WorkoutBadge: View {
    let size: CGFloat
    var body: some View {
        OpenGymLogo().fill(OpenGymLogo.green)
            .frame(width: size * 0.62, height: size * 0.31)
            .frame(width: size, height: size)
            .background(Circle().fill(OpenGymLogo.green.opacity(0.22)))
            .accessibilityHidden(true)
    }
}

/// Metrics is a vertical stack: Summary, Pulse, Effort. The Crown or a vertical swipe moves it (the system's
/// page dots); sideways still goes to the neighbouring pages. Wrist down: back to the Summary.
struct MetricsStack: View {
    enum Part { case summary, pulse, effort, zones, muscles }
    @EnvironmentObject var store: SessionStore
    @ObservedObject var health: WorkoutManager // store.health is a plain let: the pager must see `running` itself to add Pulse
    @Environment(\.isLuminanceReduced) private var dimmed
    @State private var part = SessionStore.demoMetricsPart
    /// Without Apple Health (off, or no reading allowed) there is no heart rate to chart, and the setting can hide it.
    private var hasPulse: Bool { health.running && store.show.showHr }

    var body: some View {
        TabView(selection: $part) {
            // CI: the pager does not pass Always On or the text size down to its pages, so each takes DemoEnvironment itself.
            MetricsPage(health: store.health).workoutBadge().modifier(DemoEnvironment()).tag(Part.summary)
            if hasPulse { PulsePage(health: store.health).metricsTitle(Text("Heart rate"), Theme.red).modifier(DemoEnvironment()).tag(Part.pulse) }
            EffortPage().metricsTitle(Text("Effort"), .white).modifier(DemoEnvironment()).tag(Part.effort)
            if hasPulse, store.show.showZones, let age = store.health.age { ZonesPage(health: store.health, age: age).metricsTitle(Text("Zones"), .white).modifier(DemoEnvironment()).tag(Part.zones) }
            MusclesPage().metricsTitle(Text("Muscles"), .white).modifier(DemoEnvironment()).tag(Part.muscles)
        }
        .tabViewStyle(.verticalPage)
        .onChange(of: dimmed) { down in if down { part = .summary } }
        .onChange(of: hasPulse) { on in if !on && (part == .pulse || part == .zones) { part = .summary } }
        .onChange(of: store.show.showZones) { on in if !on && part == .zones { part = .summary } }
    }
}

extension View {
    /// The page's name in the empty row under the clock (wrist 11-10: the space the system keeps for the top bar).
    /// Hung just above the page's top, so the page keeps its height and its layout.
    func metricsTitle(_ title: Text, _ color: Color) -> some View {
        overlay(alignment: .topLeading) {
            title.font(.system(size: 15, weight: .semibold, design: .rounded))
                .textCase(.uppercase)
                .foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.7)
                .accessibilityAddTraits(.isHeader)
                .clearOfPageDots()
                .alignmentGuide(.top) { $0[.bottom] }
        }
    }

    /// The summary's badge in the clock's row, top-left, as Apple's Workout has its workout symbol there.
    func workoutBadge() -> some View {
        overlay(alignment: .topLeading) {
            WorkoutBadge(size: 40).clearOfPageDots().alignmentGuide(.top) { $0[.bottom] + 2 }
        }
    }

    /// Clear of the Metrics stack's vertical page dots, which sit on the Digital Crown's side: the left when the
    /// watch is worn with the Crown on the left (owner's Series 10, 2026-11-09).
    func clearOfPageDots() -> some View {
        let left = WKInterfaceDevice.current().crownOrientation == .left
        return padding(.leading, left ? 16 : 4).padding(.trailing, left ? 4 : 16)
    }
}

/// The whole workout's heart rate: its average as the big number, and the line with bounded Y/X axes.
struct PulsePage: View {
    @ObservedObject var health: WorkoutManager
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        let samples = health.heartSamples
        GeometryReader { g in
            let hero = min(64, max(38, g.size.height * 0.27))
            VStack(alignment: .leading, spacing: 4) {
                MetricRow(value: Text(verbatim: Metrics.average(samples).map(String.init) ?? "‒‒‒"),
                          unit: Text(Image(systemName: "heart.fill")) + Text(verbatim: " ") + Text("avg"),
                          size: hero, color: Theme.red)
                    .accessibilityLabel(Text("Heart rate"))
                Sparkline(points: Metrics.downsample(samples.filter { $0.1.isFinite && $0.1 > 0 }, to: 60),
                          color: Theme.red.opacity(dimmed ? 0.75 : 1),
                          dot: !dimmed,
                          dimmed: dimmed)
                    .frame(maxHeight: .infinity)
                    .padding(.bottom, 14)
                    .accessibilityHidden(true)
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .topLeading)
        }
        .ignoresSafeArea(edges: .bottom)
        .clearOfPageDots()
        .background(BezelAura(color: Theme.red, opacity: 0.12, mask: .top))
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }
}

/// Time in each heart-rate zone, Z5 on top: a bar each, as long as its share of the longest; the zone the
/// heart is in now in full colour, the others dimmed. Max from age (Tanaka), age from Apple Health.
struct ZonesPage: View {
    @ObservedObject var health: WorkoutManager
    let age: Int
    @Environment(\.isLuminanceReduced) private var dimmed
    private static let colors = [Theme.teal, Theme.green, Theme.yellow, Theme.orange, Theme.red]

    var body: some View {
        let max = Metrics.maxHeartRate(age: age)
        let time = Metrics.timeInZones(health.heartSamples, max: max)
        let longest = Swift.max(time.max() ?? 0, 1)
        let now = health.heartRate.flatMap { Metrics.zone($0, max: max) }
        let bands = Metrics.zoneBands(max: max)
        GeometryReader { g in
            // Apple Workout's rhythm: fat rows 4 pt apart, the labels inside the bars, nothing left empty.
            let gap: CGFloat = 4
            let row = (g.size.height - 14 - gap * 4) / 5
            let text = Swift.min(17, Swift.max(13, row * 0.42))
            VStack(spacing: gap) {
                ForEach((1...5).reversed(), id: \.self) { z in
                    let color = Self.colors[z - 1]
                    let on = z == now
                    let share = time[z - 1] / longest
                    ZStack(alignment: .leading) {
                        // The track, the time's share filled in, and the current zone outlined.
                        RoundedRectangle(cornerRadius: row * 0.3).fill(color.opacity(0.22))
                        GeometryReader { b in
                            RoundedRectangle(cornerRadius: row * 0.3).fill(color.opacity(dimmed ? 0.3 : 0.55))
                                .frame(width: time[z - 1] > 0 ? Swift.max(row * 0.6, b.size.width * share) : 0)
                        }
                        if on { RoundedRectangle(cornerRadius: row * 0.3).strokeBorder(color, lineWidth: 2) }
                        HStack(spacing: 6) {
                            Text(verbatim: "Z\(z)").font(.system(size: text, weight: .bold, design: .rounded))
                            // The band in bpm, so a lifter knows the number to aim for (wrist 11-10).
                            Text(verbatim: band(bands[z - 1]))
                                .font(.system(size: text * 0.85, weight: .medium, design: .rounded).monospacedDigit())
                                .opacity(0.85)
                            Spacer(minLength: 4)
                            Text(Duration.seconds(time[z - 1].rounded(.down)).formatted(.time(pattern: time[z - 1] >= 3600 ? .hourMinuteSecond : .minuteSecond)))
                                .font(.system(size: text, weight: .semibold, design: .rounded).monospacedDigit())
                        }
                        .foregroundStyle(.white)
                        // 13 pt × 0.93 stays above the 12 pt floor (#1183); a longer name ends in "…",
                        // VoiceOver reads it whole.
                        .lineLimit(1).minimumScaleFactor(0.93).truncationMode(.tail)
                        .padding(.horizontal, 8)
                    }
                    .frame(height: row)
                    .opacity((now == nil || on ? 1 : 0.7) * (dimmed ? 0.6 : 1))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: "Z\(z), \(band(bands[z - 1]))"))
                    .accessibilityValue(Text(Duration.seconds(time[z - 1].rounded(.down)).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .wide))))
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .frame(width: g.size.width, height: g.size.height - 14, alignment: .top)
        }
        .ignoresSafeArea(edges: .bottom)
        .clearOfPageDots()
        .background(BezelAura(color: now.map { Self.colors[$0 - 1] } ?? Theme.teal, opacity: 0.10, mask: .top))
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    private func band(_ b: (lo: Int?, hi: Int?)) -> String {
        switch (b.lo, b.hi) {
        case (nil, let hi?): return "<\(hi + 1)"
        case (let lo?, nil): return "\(lo)+"
        case (let lo?, let hi?): return "\(lo)–\(hi)"
        default: return ""
        }
    }
}

/// The muscles worked today, most sets first: the top five with a bar each, then "+N more".
/// Sets as the phone's live map counts them (a helper muscle gets part of a set).
struct MusclesPage: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.accent) private var accent
    @Environment(\.locale) private var locale

    var body: some View {
        let all = Metrics.muscles(store.workout)
        let top = Array(all.prefix(5))
        let most = Swift.max(top.first?.sets ?? 1, 1)
        GeometryReader { g in
            // The Zones page's rhythm: fat bars 4 pt apart, filled by the share of sets, the words inside.
            let gap: CGFloat = 4
            let more: CGFloat = all.count > 5 ? 18 : 0
            let row = Swift.min(44, (g.size.height - 14 - more - gap * 4) / 5)
            let text = Swift.min(17, Swift.max(13, row * 0.42))
            VStack(alignment: .leading, spacing: gap) {
                if top.isEmpty {
                    Text("No sets yet")
                        .font(.system(.body, design: .rounded).weight(.bold))
                        .foregroundStyle(.secondary)
                }
                ForEach(top, id: \.slug) { m in
                    let n = m.sets.formatted(.number.precision(.fractionLength(0...1)).locale(locale))
                    ZStack(alignment: .leading) {
                        RoundedRectangle(cornerRadius: row * 0.3).fill(accent.opacity(0.22))
                        GeometryReader { b in
                            RoundedRectangle(cornerRadius: row * 0.3).fill(accent.opacity(dimmed ? 0.3 : 0.55))
                                .frame(width: Swift.max(row * 0.6, b.size.width * m.sets / most))
                        }
                        HStack(spacing: 6) {
                            Text(verbatim: m.name).font(.system(size: text, weight: .bold, design: .rounded))
                            Spacer(minLength: 4)
                            Text(verbatim: n).font(.system(size: text, weight: .semibold, design: .rounded).monospacedDigit())
                        }
                        .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
                        // 13 pt × 0.93 stays above the 12 pt floor (#1183); a longer name ends in "…",
                        // VoiceOver reads it whole.
                        .lineLimit(1).minimumScaleFactor(0.93).truncationMode(.tail)
                        .padding(.horizontal, 8)
                    }
                    .frame(height: row)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: m.name))
                    .accessibilityValue(Text("\(n) sets"))
                }
                if all.count > 5 {
                    Text("+\(Int64(all.count - 5)) more")
                        .font(.system(.footnote, design: .rounded).weight(.semibold))
                        .foregroundStyle(Theme.label2)
                        // Centred: at the left edge the rounded corner of a 49 mm screen cut its "+".
                        .frame(maxWidth: .infinity, minHeight: more - gap, maxHeight: more - gap, alignment: .bottom)
                }
            }
            .frame(width: g.size.width, height: g.size.height - 14, alignment: .topLeading)
        }
        .ignoresSafeArea(edges: .bottom)
        .clearOfPageDots()
        .background(BezelAura(color: accent, opacity: 0.09, mask: .top))
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }
}

/// A line through readings in time order with bounded Y (trailing 34 pt gutter) and X (0′..elapsed′) axes.
private struct Sparkline: View {
    let points: [Metrics.Sample]
    let color: Color
    let dot: Bool
    let dimmed: Bool

    var body: some View {
        if let first = points.first, let last = points.last, points.count > 1 {
            let t0 = first.0.timeIntervalSinceReferenceDate
            let span = max(last.0.timeIntervalSinceReferenceDate - t0, 1)
            let loRaw = points.map(\.1).min() ?? 0
            let hiRaw = points.map(\.1).max() ?? 1
            let spanY = max(hiRaw - loRaw, 10)
            let midVal = (hiRaw + loRaw) / 2
            let yLo = midVal - spanY / 2
            let yHi = midVal + spanY / 2
            let hi = SafeNum.rounded(yHi)
            let lo = SafeNum.rounded(yLo)
            let mid = SafeNum.rounded(midVal)
            let mins = max(1, SafeNum.rounded(span / 60))
            let axisColor = Color.white.opacity(0.36)

            HStack(alignment: .top, spacing: 4) {
                VStack(spacing: 2) {
                    Canvas { ctx, size in
                        let pad: CGFloat = 5
                        let plotW = max(1, size.width - 2 * pad)
                        let plotH = max(1, size.height - 2 * pad)
                        // 1 pt L-axes (>=3:1 contrast on pure OLED black)
                        var lAxis = Path()
                        lAxis.move(to: CGPoint(x: pad, y: pad))
                        lAxis.addLine(to: CGPoint(x: pad, y: size.height - pad))
                        lAxis.addLine(to: CGPoint(x: size.width - pad, y: size.height - pad))
                        ctx.stroke(lAxis, with: .color(axisColor), lineWidth: 1)

                        // Subtle mid reference line
                        var midLine = Path()
                        let midY = pad + plotH / 2
                        midLine.move(to: CGPoint(x: pad, y: midY))
                        midLine.addLine(to: CGPoint(x: size.width - pad, y: midY))
                        ctx.stroke(midLine, with: .color(Color.white.opacity(dimmed ? 0.12 : 0.14)),
                                   style: StrokeStyle(lineWidth: 1, dash: [2, 3]))

                        let xy: (Metrics.Sample) -> CGPoint = { p in
                            CGPoint(
                                x: pad + plotW * CGFloat((p.0.timeIntervalSinceReferenceDate - t0) / span),
                                y: pad + plotH * CGFloat(1 - (p.1 - yLo) / spanY)
                            )
                        }
                        var trace = Path()
                        trace.move(to: xy(first))
                        for p in points.dropFirst() { trace.addLine(to: xy(p)) }
                        ctx.stroke(trace, with: .color(color),
                                   style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))

                        if dot {
                            let pt = xy(last)
                            ctx.fill(Path(ellipseIn: CGRect(x: pt.x - 3.5, y: pt.y - 3.5, width: 7, height: 7)),
                                     with: .color(color))
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                    HStack {
                        Text(verbatim: "0′")
                        Spacer(minLength: 4)
                        Text(verbatim: "\(mins)′")
                    }
                    .font(.system(size: 12, weight: .medium, design: .rounded).monospacedDigit())
                    .foregroundStyle(Theme.label2)
                    .lineLimit(1)
                    .frame(height: 14)
                }

                VStack(alignment: .trailing, spacing: 0) {
                    Text(verbatim: "\(hi)")
                        .font(.system(size: 12, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
                    Spacer(minLength: 0)
                    Text(verbatim: "\(mid)")
                        .font(.system(size: 12, weight: .medium, design: .rounded).monospacedDigit())
                        .foregroundStyle(Theme.label2)
                    Spacer(minLength: 0)
                    Text(verbatim: "\(lo)")
                        .font(.system(size: 12, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
                }
                .lineLimit(1)
                .frame(width: 34)
                .padding(.bottom, 16)
            }
            .environment(\.layoutDirection, .leftToRight)
        } else {
            Text(verbatim: "—")
                .font(.footnote)
                .foregroundStyle(Theme.label2)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// Today's effort: one chip per exercise rated, its mean in the phone's colour for it.
struct EffortPage: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.dynamicTypeSize) private var type
    @ScaledMetric(relativeTo: .body) private var nameScaled: CGFloat = 16
    @ScaledMetric(relativeTo: .headline) private var chipScaled: CGFloat = 18

    private func one(_ v: Double) -> String { ((v * 10).rounded() / 10).formatted(.number.precision(.fractionLength(1))) }

    var body: some View {
        let rows = Metrics.effort(store.state)
        // In a GeometryReader like the other pages, so all of them start at the same height (the titles line up).
        GeometryReader { _ in VStack(alignment: .leading, spacing: 4) {
            if let kind = store.effortKind, !rows.isEmpty {
                // The latest few: a page that scrolls would fight the Crown, which pages the stack.
                ForEach(rows.suffix(type.isAccessibilitySize ? 2 : 4), id: \.rowId) { r in
                    let color = Effort.color(kind, r.value)
                    HStack(spacing: 6) {
                        Text(verbatim: r.name)
                            .font(.system(size: min(nameScaled, 22), weight: .bold, design: .rounded))
                            .foregroundStyle(.white.opacity(dimmed ? 0.75 : 1))
                            .lineLimit(2).minimumScaleFactor(0.8)
                            .fixedSize(horizontal: false, vertical: true) // wrap a long name before shrinking it
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(verbatim: one(r.value))
                            .font(.system(size: min(chipScaled, 24), weight: .heavy, design: .rounded).monospacedDigit())
                            .foregroundStyle(dimmed ? color : .black)
                            .padding(.horizontal, 6).frame(minWidth: 38, minHeight: 24)
                            .background(Capsule().fill(dimmed ? Color.clear : color))
                            .overlay(Capsule().stroke(color, lineWidth: dimmed ? 1.5 : 0))
                    }
                    .padding(.leading, 8).padding(.trailing, 3).padding(.vertical, 3)
                    // Rows share the page's height (a long name gets its second line), never taller than 56 pt.
                    .frame(minHeight: 34, maxHeight: 56)
                    .background(RoundedRectangle(cornerRadius: 16).fill(dimmed ? Color.clear : Theme.dim))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.label3, lineWidth: dimmed ? 1 : 0))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(verbatim: r.name))
                    .accessibilityValue(Text(verbatim: "\(Effort.name(kind)) \(one(r.value))"))
                }
            } else {
                Text("No effort rated yet")
                    .font(.system(size: min(nameScaled, 22), weight: .bold, design: .rounded))
                    .foregroundStyle(.secondary)
            }
        }
        .clearOfPageDots()
        .padding(.bottom, 14) }
        // Down to the page dots like the other pages, and from the same top, so the title does not jump.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .ignoresSafeArea(edges: .bottom)
    }
}

/// One row of the Metrics page: the number big, its unit small, tight like Apple's.
struct MetricRow: View {
    let value: Text
    let unit: Text
    let size: CGFloat
    let color: Color
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            value.font(.system(size: size, weight: .semibold, design: .rounded).monospacedDigit())
            unit.font(.system(size: max(12, size * 0.42), weight: .semibold, design: .rounded)).textCase(.uppercase)
        }
        .foregroundStyle(color.opacity(dimmed ? 0.75 : 1))
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        // Digits have no descenders: the rows sit closer than their font's own height.
        .frame(height: size * 0.95, alignment: .bottomLeading)
        .accessibilityElement(children: .combine)
    }
}

/// The heart rate and the calories, redrawn only when they change (WorkoutManager throttles).
struct HealthRows: View {
    @ObservedObject var health: WorkoutManager
    let size: CGFloat
    let showHr: Bool
    let showKcal: Bool

    var body: some View {
        if health.enabled || health.running {
            if showHr {
                WorkoutRow(value: Text(verbatim: health.heartRate.map { "\(SafeNum.rounded($0))" } ?? "‒‒"), unit: .heart, size: size)
                    .accessibilityLabel(Text("Heart rate"))
            }
            if showKcal {
                WorkoutRow(value: Text(verbatim: health.calories.map { "\(SafeNum.int($0))" } ?? "‒‒"),
                           unit: .label(Text("Active\nkcal")), size: size)
                    .accessibilityLabel(Text("Calories"))
            }
        }
    }
}

/// Apple's own player, one page after Metrics: play, skip and volume without leaving the workout.
struct MusicPage: View {
    var body: some View {
        NowPlayingView()
    }
}

/* ---------- "Still training?": nothing logged for a while, or the phone left the gym ---------- */

/// A card instead of a system alert (forgotten workouts, the phone's lib/forgotten-workout.js).
/// Finish goes to the Overview's hold, so nothing ends in one tap; a set logged on the phone (or a
/// rest, a hold) takes the card away by itself. Nobody answers: the workout ends by itself at the
/// time it says, saved at its last set plus the rest.
struct IdlePrompt: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent

    private var endsAt: String {
        (store.idleEndsAt ?? Date()).formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(store.locale))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                Image(systemName: store.idleLeft ? "figure.walk.departure" : "hourglass")
                    .font(.system(size: 26, weight: .semibold))
                    .foregroundStyle(accent)
                    .accessibilityHidden(true)
                Text(store.idleLeft ? LocalizedStringKey("Looks like you left the gym") : LocalizedStringKey("Still training?"))
                    .font(.system(.title3, design: .rounded).weight(.bold))
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Group {
                    if store.idleLeft {
                        Text("Finish the workout now? Otherwise it ends by itself at \(endsAt).")
                    } else {
                        Text("Nothing logged for a while. If you’re done, it ends by itself at \(endsAt), saved at your last set.")
                    }
                }
                .font(.footnote)
                .foregroundStyle(Theme.label2)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                if store.idleLeft {
                    Button {
                        store.keepGoing()
                        store.tab = .overview
                    } label: { Text("Finish now").frame(maxWidth: .infinity) }
                        .buttonStyle(PrimaryButtonStyle())
                        .padding(.top, 4)
                    Button { store.keepGoing() } label: { Text("Keep going").frame(maxWidth: .infinity) }
                        .buttonStyle(RowButtonStyle())
                } else {
                    Button { store.keepGoing() } label: { Text("Keep going") }
                        .buttonStyle(PrimaryButtonStyle())
                        .padding(.top, 4)
                    Button {
                        store.keepGoing()
                        store.tab = .overview
                    } label: {
                        Text("Finish workout").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(RowButtonStyle())
                }
            }
            .padding(.horizontal, 4)
        }
    }
}

/* ---------- the daily check-in ---------- */

/// The daily check-in before a workout started here (#1535), the phone's in short: sleep, energy
/// and soreness, one page each. A tap on 1 to 5 answers and goes on; the crown picks one too, and
/// Continue takes it. "Skip for today" starts the workout as planned, Cancel starts nothing.
struct CheckinView: View {
    @EnvironmentObject var store: SessionStore
    @Environment(\.accent) private var accent
    @Environment(\.onAccent) private var onAccent
    @Environment(\.isLuminanceReduced) private var dimmed
    @FocusState private var crownOn: Bool
    @State private var crown: Double = 3
    @State private var turned = false
    /// The crown put back in the middle for the next question: that change is no answer.
    @State private var resetting = false

    /// Each question's icon, its words and the words at both ends of its scale (components/DailyCheckin.jsx).
    private struct Question {
        let icon: String
        let label: LocalizedStringKey
        let lo: LocalizedStringKey
        let hi: LocalizedStringKey
    }

    private func question(_ key: String) -> Question {
        switch key {
        case "sleep": return Question(icon: "moon.zzz.fill", label: LocalizedStringKey("Sleep"), lo: LocalizedStringKey("Barely slept"), hi: LocalizedStringKey("Slept like a log"))
        case "energy": return Question(icon: "bolt.fill", label: LocalizedStringKey("Energy"), lo: LocalizedStringKey("Running on fumes"), hi: LocalizedStringKey("Full of beans"))
        default: return Question(icon: "figure.strengthtraining.traditional", label: LocalizedStringKey("Soreness"), lo: LocalizedStringKey("Nothing aches"), hi: LocalizedStringKey("Everything aches"))
        }
    }

    /// What VoiceOver says for a number: its end of the scale with it at 1 and 5.
    private func said(_ n: Int, _ q: Question) -> Text {
        if n == 1 { return Text(verbatim: "1, ") + Text(q.lo) }
        if n == 5 { return Text(verbatim: "5, ") + Text(q.hi) }
        return Text(verbatim: String(n))
    }

    var body: some View {
        let keys = DailyForm.keys
        let step = min(max(store.checkinStep, 0), keys.count - 1)
        let q = question(keys[step])
        let picked: Int? = turned ? Int(crown.rounded()) : nil
        NavigationStack {
            ScrollView {
                VStack(spacing: 6) {
                    HStack(spacing: 6) {
                        Image(systemName: q.icon).foregroundStyle(accent)
                        Text(q.label)
                        Spacer(minLength: 0)
                        Text(verbatim: "\(step + 1)/\(keys.count)").monospacedDigit().foregroundStyle(Theme.label2)
                    }
                    .font(.system(.headline, design: .rounded))
                    .padding(.horizontal, 4)
                    .accessibilityElement(children: .combine)
                    HStack(spacing: 4) {
                        ForEach(1...5, id: \.self) { n in
                            // Tapped, not a Button: inside the crown's focusable row, as the weigh-in's digits.
                            Text(verbatim: "\(n)")
                                .font(.system(.body, design: .rounded).weight(.bold).monospacedDigit())
                                .foregroundStyle(picked == n && !dimmed ? onAccent : Color.white)
                                .frame(maxWidth: .infinity, minHeight: 38, maxHeight: 38)
                                .background(Capsule().fill(picked == n && !dimmed ? accent : Color.clear))
                                .overlay(Capsule().strokeBorder(accent, lineWidth: 1.5))
                                .contentShape(Capsule())
                                .onTapGesture { store.answerCheckin(n) }
                                .accessibilityElement(children: .ignore)
                                .accessibilityLabel(said(n, q))
                                .accessibilityAddTraits(.isButton)
                                .accessibilityAction { store.answerCheckin(n) }
                        }
                    }
                    .focusable()
                    .focused($crownOn)
                    .digitalCrownRotation($crown, from: 1, through: 5, by: 1, sensitivity: .low, isContinuous: false, isHapticFeedbackEnabled: true)
                    .onChange(of: crown) { _ in
                        if resetting { resetting = false } else { turned = true }
                    }
                    HStack(alignment: .top) {
                        Text(q.lo).multilineTextAlignment(.leading)
                        Spacer(minLength: 6)
                        Text(q.hi).multilineTextAlignment(.trailing)
                    }
                    .font(.system(.caption2, design: .rounded))
                    .foregroundStyle(Theme.label2)
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .padding(.horizontal, 4)
                    .accessibilityHidden(true)
                    if let v = picked {
                        Button { store.answerCheckin(v) } label: { Text("Continue") }
                            .buttonStyle(PrimaryButtonStyle())
                    }
                    Button { store.finishCheckin(skip: true) } label: {
                        Text("Skip for today").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(RowButtonStyle())
                    Button(role: .cancel) { store.cancelCheckin() } label: {
                        Text("Cancel").font(.footnote).frame(maxWidth: .infinity, minHeight: 32)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.label2)
                }
                .padding(.horizontal, 2)
            }
            .navigationTitle(Text("How are you today?"))
        }
        .onAppear { crownOn = true }
        // The next question starts untouched, the crown back in the middle.
        .onChange(of: store.checkinStep) { _ in
            turned = false
            if crown != 3 {
                resetting = true
                crown = 3
            }
        }
    }
}

/* ---------- the weigh-in ---------- */

/// The weigh-in before a workout started here, as the phone asks for it: the body weight in one
/// box, the crown on the whole units, a tap on the tenth hands the crown to it (one crown in
/// tenths ran a whole kilo away in a flick). Save & start, or start without.
struct WeighInView: View {
    @EnvironmentObject var store: SessionStore
    enum Part: Hashable { case whole, tenth }
    @FocusState private var part: Part?
    @ScaledMetric(relativeTo: .largeTitle) private var size: CGFloat = 40
    @Environment(\.accent) private var accent
    @Environment(\.isLuminanceReduced) private var dimmed

    private var whole: Binding<Double> {
        Binding(get: { WeighIn.parts(store.bodyWeight).whole },
                set: { store.bodyWeight = WeighIn.join(whole: $0, tenth: WeighIn.parts(store.bodyWeight).tenth) })
    }
    private var tenth: Binding<Double> {
        Binding(get: { WeighIn.parts(store.bodyWeight).tenth },
                set: { store.bodyWeight = WeighIn.join(whole: WeighIn.parts(store.bodyWeight).whole, tenth: $0) })
    }

    var body: some View {
        let p = WeighIn.parts(store.bodyWeight)
        NavigationStack {
            ScrollView {
                VStack(spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 0) {
                        digits(String(SafeNum.int(p.whole)), .whole, whole, 20...(store.unit == "lb" ? 700 : 320))
                        Text(verbatim: ".").font(.system(size: size, weight: .semibold, design: .rounded)).foregroundStyle(Theme.label2)
                        digits(String(SafeNum.int(p.tenth)), .tenth, tenth, 0...9)
                        Text(verbatim: " " + store.unit).font(.system(size: 13, weight: .medium, design: .rounded)).foregroundStyle(Theme.label2)
                    }
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .frame(maxWidth: .infinity, minHeight: 64)
                    .glass(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous), fill: dimmed ? Color.clear : Theme.surface, dimmed: dimmed)
                    .overlay(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous).stroke(Theme.surface2, lineWidth: dimmed ? 1 : 0))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text("Body weight"))
                    .accessibilityValue(Text(verbatim: String(format: "%.1f %@", store.bodyWeight, store.unit)))
                    .accessibilityHint(Text("Turn the Digital Crown to change it."))
                    .accessibilityAdjustableAction { d in
                        let v = store.bodyWeight + (d == .increment ? 0.1 : -0.1)
                        let q = WeighIn.parts(v)
                        store.bodyWeight = WeighIn.join(whole: q.whole, tenth: q.tenth)
                    }
                    Button { store.finishWeighIn(save: true) } label: { Text("Save & start workout") }
                        .buttonStyle(PrimaryButtonStyle())
                    Button { store.finishWeighIn(save: false) } label: {
                        Text("Start without weighing in").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(RowButtonStyle())
                    Button(role: .cancel) { store.cancelWeighIn() } label: {
                        Text("Cancel").font(.footnote).frame(maxWidth: .infinity, minHeight: 32)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.label2)
                }
                .padding(.horizontal, 2)
            }
            .navigationTitle(Text("Quick check-in"))
        }
        .onAppear { part = .whole }
    }

    /// One part of the number: the one the crown turns is in the accent on a lighter tile, a tap
    /// on the other one hands the crown to it.
    private func digits(_ text: String, _ which: Part, _ value: Binding<Double>, _ range: ClosedRange<Double>) -> some View {
        let on = part == which
        return Text(verbatim: text)
            .font(.system(size: which == .whole ? size : size * 0.8, weight: .semibold, design: .rounded).monospacedDigit())
            .foregroundStyle(on ? accent : Color.white)
            .contentTransition(.numericText())
            .padding(.horizontal, 4)
            .frame(minWidth: Theme.tap * 0.7, minHeight: Theme.tap)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on && !dimmed ? Theme.surface2 : Color.clear))
            .contentShape(Rectangle())
            .focusable()
            .focused($part, equals: which)
            .digitalCrownRotation(value, from: range.lowerBound, through: range.upperBound, by: 1,
                                  sensitivity: .low, isContinuous: false, isHapticFeedbackEnabled: true)
            .onTapGesture { part = which }
    }
}
