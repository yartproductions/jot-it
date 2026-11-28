import WidgetKit
import SwiftUI
import AppIntents

// MARK: - 8-bit font (5×7), so widgets match the app's pixel text

enum PixelFont {
    static let glyphs: [Character: [String]] = [
        "A": [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
        "B": ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
        "C": [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
        "D": ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
        "E": ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
        "F": ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
        "G": [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####"],
        "H": ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
        "I": [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
        "J": ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
        "K": ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
        "L": ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
        "M": ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
        "N": ["#...#", "#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#"],
        "O": [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
        "P": ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
        "Q": [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
        "R": ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
        "S": [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
        "T": ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
        "U": ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
        "V": ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
        "W": ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "#.#.#", ".#.#."],
        "X": ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
        "Y": ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
        "Z": ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
        "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
        "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
        "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
        "3": ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
        "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
        "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
        "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
        "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
        "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
        "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
        ":": [".....", "..#..", "..#..", ".....", "..#..", "..#..", "....."],
        ".": [".....", ".....", ".....", ".....", ".....", "..#..", "..#.."],
        ",": [".....", ".....", ".....", ".....", "..#..", "..#..", ".#..."],
        "-": [".....", ".....", ".....", ".###.", ".....", ".....", "....."],
        "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
        ">": [".#...", "..#..", "...#.", "....#", "...#.", "..#..", ".#..."],
        "<": ["...#.", "..#..", ".#...", "#....", ".#...", "..#..", "...#."],
        "/": ["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
        "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
        "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
        "'": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
        "·": [".....", ".....", ".....", "..#..", ".....", ".....", "....."],
        " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."]
    ]
    static func clean(_ s: String) -> [Character] {
        s.uppercased().map { c -> Character in
            if glyphs[c] != nil { return c }
            switch c { case "’", "‘": return "'"; case "–", "—": return "-"; case "&": return "+"; default: return " " }
        }
    }
}

/// Text in the 5×7 pixel font. `px` is the size of one pixel; it shrinks to fit `maxWidth`.
struct PixelText: View {
    let text: String
    var px: CGFloat = 2
    var color: Color = .black
    var maxWidth: CGFloat? = nil

    var body: some View {
        let chars = PixelFont.clean(text)
        let n = CGFloat(max(chars.count, 1))
        var p = px
        if let mw = maxWidth { p = min(px, max(0.75, floor((mw + p) / (n * 6) * 4) / 4)) }
        let w = n * 6 * p - p, h = 7 * p
        return Canvas { ctx, _ in
            for (i, c) in chars.enumerated() {
                guard let g = PixelFont.glyphs[c] else { continue }
                for (y, row) in g.enumerated() {
                    for (x, ch) in Array(row).enumerated() where ch == "#" {
                        ctx.fill(Path(CGRect(x: (CGFloat(i * 6 + x)) * p, y: CGFloat(y) * p, width: p, height: p)), with: .color(color))
                    }
                }
            }
        }
        .frame(width: w, height: h)
    }
}

// MARK: - What the widget should say at a given minute

extension Color {
    init(hex: String) {
        var v: UInt64 = 0
        Scanner(string: hex.replacingOccurrences(of: "#", with: "")).scanHexInt64(&v)
        self.init(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
    }
}

struct JotState {
    enum Mode { case free, busy, now, empty }
    var mode: Mode = .empty
    var header = "JOT-IT!"
    var big = "ALL CLEAR"
    var thenText = ""
    var thenTime = ""
    var freeMins = 0
    var next: JotItShared.Start?
    var busy: JotItShared.Item?

    static func clock(_ ms: Double) -> String {
        let f = DateFormatter(); f.dateFormat = "h:mma"
        return f.string(from: Date(timeIntervalSince1970: ms / 1000)).replacingOccurrences(of: "AM", with: "A").replacingOccurrences(of: "PM", with: "P")
    }
    static func dur(_ mins: Int) -> String { mins < 60 ? "\(mins) MIN" : "\(mins / 60)H" + (mins % 60 > 0 ? " \(mins % 60)M" : "") }
    static func short(_ label: String) -> String {
        let l = label.lowercased()
        if l.hasPrefix("get ready") { return "GET READY" }
        if l.hasPrefix("head out") { return "HEAD OUT" }
        return label.uppercased()
    }

    init(_ snap: JotItShared.Snapshot?, at date: Date) {
        guard let snap else { return }
        let t = date.timeIntervalSince1970 * 1000
        busy = snap.items.first { $0.at <= t && t < $0.end }
        next = snap.starts.sorted { $0.startBy < $1.startBy }.first { $0.startBy > t - 15 * 60000 }
        if let n = next, n.startBy <= t {
            mode = .now; header = "NOW"; big = Self.short(n.label) + "!"
            thenText = n.name.uppercased(); thenTime = n.leaveBy > t ? "GO " + Self.clock(n.leaveBy) : ""
        } else if let b = busy {
            mode = .busy; header = b.type == "work" ? "AT WORK" : b.type == "class" ? "IN CLASS" : "NOW"
            big = "TIL " + Self.clock(b.end)
            if let n = next { thenText = "THEN " + Self.short(n.label); thenTime = Self.clock(n.startBy) }
        } else if let n = next {
            mode = .free; header = "FREE FOR"
            freeMins = max(0, Int(((n.startBy - t) / 60000).rounded(.up)))
            big = Self.dur(freeMins)
            thenText = "THEN " + Self.short(n.label); thenTime = Self.clock(n.startBy)
        }
    }
}

// MARK: - Timeline: one entry a minute for 90 min, then every 5 min for the rest of the day

struct JotEntry: TimelineEntry { let date: Date; let snap: JotItShared.Snapshot?; var spot: Int = 0 }

/// Long-press a widget › Edit Widget › pick the spot you marked in Jot-It! › Settings › Widgets.
enum SpotOption: String, AppEnum {
    case plain, s1, s2, s3, s4, s5, s6
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Wallpaper spot"
    static var caseDisplayRepresentations: [SpotOption: DisplayRepresentation] = [
        .plain: "None (plain)", .s1: "Spot 1", .s2: "Spot 2", .s3: "Spot 3", .s4: "Spot 4", .s5: "Spot 5", .s6: "Spot 6"]
    var number: Int { ["plain": 0, "s1": 1, "s2": 2, "s3": 3, "s4": 4, "s5": 5, "s6": 6][rawValue] ?? 0 }
}

struct SpotIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Background"
    static var description = IntentDescription("Match the spot on your wallpaper so the widget looks see-through.")
    @Parameter(title: "Wallpaper spot", default: .plain) var spot: SpotOption
}

struct JotProvider: AppIntentTimelineProvider {
    static var sample: JotItShared.Snapshot {
        let n = Date().timeIntervalSince1970 * 1000, m = 60000.0
        return .init(made: n, accent: "#ffd23f", ink: "#b4b4b4",
                     starts: [.init(label: "get ready for work", name: "Work", startBy: n + 40 * m, leaveBy: n + 60 * m, at: n + 85 * m, kind: "week")],
                     items: [.init(name: "Class", type: "class", at: n - 120 * m, end: n - 5 * m), .init(name: "Work", type: "work", at: n + 85 * m, end: n + 355 * m)],
                     due: [.init(title: "Essay 2", course: "ENG 102", due: n + 30 * 60 * m)])
    }
    func placeholder(in context: Context) -> JotEntry { JotEntry(date: Date(), snap: Self.sample) }
    func snapshot(for configuration: SpotIntent, in context: Context) async -> JotEntry {
        JotEntry(date: Date(), snap: context.isPreview ? Self.sample : (JotItShared.load() ?? Self.sample), spot: configuration.spot.number)
    }
    func timeline(for configuration: SpotIntent, in context: Context) async -> Timeline<JotEntry> {
        let snap = JotItShared.load(), spot = configuration.spot.number
        let start = Date(timeIntervalSince1970: floor(Date().timeIntervalSince1970 / 60) * 60)
        var dates = (0..<90).map { start.addingTimeInterval(Double($0) * 60) }
        dates += stride(from: 90, to: 720, by: 5).map { start.addingTimeInterval(Double($0) * 60) }
        return Timeline(entries: dates.map { JotEntry(date: $0, snap: snap, spot: spot) }, policy: .atEnd)
    }
}

// MARK: - Pieces

struct Dither: View {
    var ink: Color
    var body: some View {
        Canvas { ctx, size in
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(.white))
            var y: CGFloat = 0
            while y < size.height {
                var x: CGFloat = (Int(y / 2) % 2 == 0) ? 0 : 2
                while x < size.width { ctx.fill(Path(CGRect(x: x, y: y, width: 2, height: 2)), with: .color(ink)); x += 4 }
                y += 2
            }
        }
    }
}

/// A pixel window: black title bar, white body, chunky border.
struct PixelWindow<Content: View>: View {
    let title: String
    var right: String = ""
    let content: Content
    init(title: String, right: String = "", @ViewBuilder content: () -> Content) { self.title = title; self.right = right; self.content = content() }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                PixelText(text: title, px: 1.25, color: .white)
                Spacer(minLength: 0)
                if !right.isEmpty { PixelText(text: right, px: 1.25, color: .white) }
            }
            .padding(.horizontal, 6).frame(height: 15).background(Color.black)
            content.padding(7).frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Color.white)
        .overlay(Rectangle().stroke(Color.black, lineWidth: 2.5))
        .background(Rectangle().fill(Color.black.opacity(0.85)).offset(x: 3, y: 3))   // pixel drop shadow
    }
}

struct Blocks: View {
    let mins: Int; let accent: Color; var size: CGFloat = 9; var max: Int = 8
    var body: some View {
        let n = Swift.min(max, Int((Double(mins) / 10).rounded(.up)))
        HStack(spacing: 3) {
            ForEach(0..<n, id: \.self) { _ in Rectangle().fill(accent).frame(width: size, height: size).overlay(Rectangle().stroke(Color.black, lineWidth: 1.5)) }
            if mins > max * 10 { PixelText(text: "+\(Int((Double(mins) / 10).rounded(.up)) - max)", px: 1) }
        }
    }
}

/// FREE | READY | GO, sized by time, with the times under it — the "rest of your afternoon" bar.
struct RestBar: View {
    let start: JotItShared.Start; let now: Double; let accent: Color
    var body: some View {
        let free = max(1, start.startBy - now), ready = max(0, start.leaveBy - start.startBy), go = max(0, start.at - start.leaveBy)
        let total = free + ready + go
        VStack(spacing: 5) {
            GeometryReader { g in
                HStack(spacing: 0) {
                    seg("FREE", .white, .black, g.size.width * free / total)
                    if ready > 0 { seg("READY", accent, .black, g.size.width * ready / total) }
                    if go > 0 { seg("GO", .black, .white, g.size.width * go / total) }
                }
                .overlay(Rectangle().stroke(Color.black, lineWidth: 2))
            }
            .frame(height: 20)
            HStack {
                PixelText(text: "NOW", px: 1)
                Spacer(); PixelText(text: JotState.clock(start.startBy), px: 1)
                if ready > 0 && go > 0 { Spacer(); PixelText(text: JotState.clock(start.leaveBy), px: 1) }
                Spacer(); PixelText(text: start.name, px: 1, maxWidth: 70)
            }
        }
    }
    func seg(_ label: String, _ bg: Color, _ fg: Color, _ w: CGFloat) -> some View {
        ZStack { Rectangle().fill(bg); if w > 34 { PixelText(text: label, px: 1, color: fg) } }
            .frame(width: max(2, w)).overlay(Rectangle().stroke(Color.black, lineWidth: 1))
    }
}

// MARK: - Free time widget (small / medium / large / Lock Screen)

struct FreeView: View {
    let entry: JotEntry
    @Environment(\.widgetFamily) var family
    var body: some View {
        let s = JotState(entry.snap, at: entry.date)
        let accent = Color(hex: entry.snap?.accent ?? "#ffd23f")
        let t = entry.date.timeIntervalSince1970 * 1000
        switch family {
        case .accessoryInline:
            Text(s.mode == .free ? "Free \(s.freeMins)m · \(s.thenText.lowercased()) \(s.thenTime.lowercased())" : s.mode == .empty ? "Jot-It! · all clear" : "\(s.big.capitalized)")
        case .accessoryCircular:
            ZStack {
                Circle().stroke(Color.primary.opacity(0.25), lineWidth: 4)
                Circle().trim(from: 0, to: s.mode == .free ? min(1, Double(s.freeMins) / 120) : (s.mode == .now ? 1 : 0))
                    .stroke(Color.primary, style: StrokeStyle(lineWidth: 4, lineCap: .butt)).rotationEffect(.degrees(-90))
                VStack(spacing: 2) {
                    PixelText(text: s.mode == .free ? "\(s.freeMins)" : s.mode == .now ? "GO" : s.mode == .busy ? "BUSY" : "OK", px: 2, color: .primary, maxWidth: 40)
                    if s.mode == .free { PixelText(text: "MIN", px: 1, color: .primary) }
                }
            }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 4) {
                PixelText(text: s.mode == .free ? "FREE " + s.big : s.header + " " + s.big, px: 2, color: .primary, maxWidth: 150)
                if !s.thenText.isEmpty { PixelText(text: s.thenText + " " + s.thenTime, px: 1.25, color: .primary, maxWidth: 150) }
                if s.mode == .free { Blocks(mins: s.freeMins, accent: .primary, size: 7, max: 10) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        case .systemMedium:
            VStack(spacing: 8) {
                PixelWindow(title: s.mode == .free ? "FREE FOR " + s.big : s.header + " · " + s.big, right: s.thenTime.isEmpty ? "" : s.thenText.replacingOccurrences(of: "THEN ", with: "") + " " + s.thenTime) {
                    if s.mode == .free, let n = s.next, n.kind != "routine" {
                        RestBar(start: n, now: t, accent: accent)
                    } else {
                        VStack(alignment: .leading, spacing: 6) {
                            PixelText(text: s.big, px: 3, maxWidth: 300)
                            if !s.thenText.isEmpty { PixelText(text: s.thenText + " " + s.thenTime, px: 1.5, maxWidth: 300) }
                        }
                    }
                }
                if s.mode == .free { HStack { Blocks(mins: s.freeMins, accent: accent, size: 10, max: 14); Spacer(minLength: 0) } }
            }
        case .systemLarge:
            VStack(spacing: 10) {
                small(s, accent)
                if s.mode == .free, let n = s.next, n.kind != "routine" {
                    PixelWindow(title: "THE REST OF YOUR TIME") { RestBar(start: n, now: t, accent: accent) }
                }
                LineupList(entry: entry, max: 4)
                Spacer(minLength: 0)
            }
        default:
            small(s, accent)
        }
    }

    func small(_ s: JotState, _ accent: Color) -> some View {
        PixelWindow(title: s.header) {
            VStack(alignment: .leading, spacing: 7) {
                PixelText(text: s.big, px: 3.5, maxWidth: 124)
                if !s.thenText.isEmpty {
                    PixelText(text: s.thenText, px: 1.25, maxWidth: 124)
                    if !s.thenTime.isEmpty { PixelText(text: s.thenTime, px: 2).padding(3).background(accent) }
                }
                if s.mode == .free { Blocks(mins: s.freeMins, accent: accent, size: 8, max: 9) }
                if s.mode == .empty { PixelText(text: "NOTHING COMING UP", px: 1.25, maxWidth: 124) }
            }
        }
    }
}

// MARK: - Lineup widget

struct LineupList: View {
    let entry: JotEntry; var max: Int = 5
    var body: some View {
        let t = entry.date.timeIntervalSince1970 * 1000
        let cal = Calendar.current
        let today = (entry.snap?.items ?? []).filter { cal.isDate(Date(timeIntervalSince1970: $0.at / 1000), inSameDayAs: entry.date) && $0.end > t - 30 * 60000 }.prefix(max)
        PixelWindow(title: "TODAY'S LINEUP") {
            VStack(alignment: .leading, spacing: 6) {
                if today.isEmpty { PixelText(text: "NOTHING ELSE TODAY", px: 1.25) }
                ForEach(Array(today.enumerated()), id: \.offset) { _, x in
                    let cur = x.at <= t && t < x.end
                    HStack(spacing: 4) {
                        PixelText(text: (cur ? "> " : "") + x.name, px: 1.5, color: x.end <= t ? .gray : .black, maxWidth: 150)
                        Spacer(minLength: 4)
                        PixelText(text: JotState.clock(x.at) + "-" + JotState.clock(x.end), px: 1.25, color: x.end <= t ? .gray : .black)
                    }
                }
            }
        }
    }
}

struct LineupView: View {
    let entry: JotEntry
    var body: some View { VStack { LineupList(entry: entry, max: 4); Spacer(minLength: 0) } }
}

// MARK: - Due soon widget (Canvas)

struct DueView: View {
    let entry: JotEntry
    @Environment(\.widgetFamily) var family
    var body: some View {
        let t = entry.date.timeIntervalSince1970 * 1000
        let due = (entry.snap?.due ?? []).filter { $0.due > t - 3600000 }.prefix(family == .accessoryRectangular ? 2 : 3)
        let when: (Double) -> String = { d in
            let f = DateFormatter(); f.dateFormat = "EEE"
            return (Calendar.current.isDateInToday(Date(timeIntervalSince1970: d / 1000)) ? "TODAY" : Calendar.current.isDateInTomorrow(Date(timeIntervalSince1970: d / 1000)) ? "TMRW" : f.string(from: Date(timeIntervalSince1970: d / 1000)).uppercased()) + " " + JotState.clock(d)
        }
        if family == .accessoryRectangular {
            VStack(alignment: .leading, spacing: 4) {
                if due.isEmpty { PixelText(text: "NOTHING DUE", px: 1.5, color: .primary) }
                ForEach(Array(due.enumerated()), id: \.offset) { _, d in
                    PixelText(text: d.title, px: 1.5, color: .primary, maxWidth: 150)
                    PixelText(text: when(d.due), px: 1, color: .primary)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        } else {
            PixelWindow(title: "DUE SOON") {
                VStack(alignment: .leading, spacing: 7) {
                    if due.isEmpty { PixelText(text: "ALL CAUGHT UP", px: 1.5) }
                    ForEach(Array(due.enumerated()), id: \.offset) { _, d in
                        VStack(alignment: .leading, spacing: 3) {
                            PixelText(text: d.title, px: 1.5, maxWidth: 124)
                            PixelText(text: when(d.due), px: 1, color: .gray)
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Widgets

struct WidgetBG: ViewModifier {
    let entry: JotEntry
    @Environment(\.widgetFamily) var family
    func body(content: Content) -> some View {
        // see-through: the matching slice of your wallpaper (if you picked a spot), so only the pixel window shows
        content.containerBackground(for: .widget) {
            if let img = JotItShared.spotImage(entry.spot) { Image(uiImage: img).resizable().scaledToFill() } else { Color.clear }
        }
    }
}

struct FreeTimeWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "JotItFree", intent: SpotIntent.self, provider: JotProvider()) { e in FreeView(entry: e).modifier(WidgetBG(entry: e)) }
            .configurationDisplayName("Free time")
            .description("How long you're free, and when to start getting ready.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular, .accessoryInline])
    }
}

struct LineupWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "JotItLineup", intent: SpotIntent.self, provider: JotProvider()) { e in LineupView(entry: e).modifier(WidgetBG(entry: e)) }
            .configurationDisplayName("Today's lineup")
            .description("Your day at a glance.")
            .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct DueWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "JotItDue", intent: SpotIntent.self, provider: JotProvider()) { e in DueView(entry: e).modifier(WidgetBG(entry: e)) }
            .configurationDisplayName("Due soon")
            .description("Your next Canvas deadlines.")
            .supportedFamilies([.systemSmall, .accessoryRectangular])
    }
}

@main
struct JotItWidgets: WidgetBundle {
    var body: some Widget {
        FreeTimeWidget()
        LineupWidget()
        DueWidget()
    }
}
