import SwiftUI
import WatchKit

// What every screen on the watch is made of: the field that climbs to the
// right, the buttons under it, the rows and the words between them.

extension Color {
    #if RALLY
        static let team = Color(red: 1, green: 80/255, blue: 100/255)
    #else
        static let team = Color(red: 20/255, green: 214/255, blue: 1)
    #endif
}

@MainActor
enum Wrist {
    /// Every measure is drawn for a face 198 points wide.
    static let unit = WKInterfaceDevice.current().screenBounds.width / 198
    private static let words = max(0.92, unit)
    private static let normal: CGFloat = WKInterfaceDevice.current().screenBounds.width >= 184 ? 17 : 16
    static let quiet = Color(red: 195/255, green: 205/255, blue: 210/255)
    static let button = Color(red: 34/255, green: 41/255, blue: 46/255)
    static let row = Color(red: 23/255, green: 29/255, blue: 33/255)
    static let red = Color(red: 1, green: 170/255, blue: 162/255)

    /// A size from the drawing, larger for someone who reads larger text.
    static func text(_ size: CGFloat, _ type: DynamicTypeSize) -> CGFloat {
        let body = UIFont.preferredFont(forTextStyle: .body).pointSize
        return size * words * max(0.9, body / normal)
    }

    nonisolated static func clock(_ seconds: Int) -> String {
        String(format: "%d:%02d", seconds / 60, seconds % 60)
    }

    /// With the wrist down the time is drawn once a minute, so no seconds.
    nonisolated static func minutes(_ seconds: Int) -> String {
        seconds < 60 ? "<1 min" : "\((seconds + 59) / 60) min"
    }

    nonisolated static func count(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }
}

private struct WristText: ViewModifier {
    let size: CGFloat
    let weight: Font.Weight
    @Environment(\.dynamicTypeSize) private var type

    func body(content: Content) -> some View {
        content
            .font(.system(size: Wrist.text(size, type), weight: weight))
            .tracking(-0.02 * size)
    }
}

extension View {
    func wrist(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> some View {
        modifier(WristText(size: size, weight: weight))
    }
}

// MARK: - The field

/// What the field says. A new `step` is a new thing to do, and only then does
/// the field move. A clock that counts keeps its step.
struct WristFace: Equatable {
    var step: String
    var paint: FacePaint
    var lede: String
    var word: String
    var fact: String?
}

struct ClimbingField: View {
    let face: WristFace
    @State private var leaving: WristFace?
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.isLuminanceReduced) private var dim

    private struct Motion {
        var away: CGFloat = 1
        var drop: CGFloat = 0
        var clear: Double = 1
    }

    var body: some View {
        KeyframeAnimator(initialValue: Motion(), trigger: still || dim ? "" : face.step) { motion in
            ZStack(alignment: .topLeading) {
                WristField(face: face, drop: motion.drop, clear: motion.clear)
                if let leaving, motion.away < 1 {
                    GeometryReader { room in
                        WristField(face: leaving)
                            .background(alignment: .leading) {
                                Color.black.frame(width: room.size.width).offset(x: -6 * Wrist.unit)
                            }
                            .offset(x: room.size.width * motion.away,
                                    y: -room.size.width * motion.away * FaceStyle.slope)
                    }
                    .accessibilityHidden(true)
                }
            }
            .clipShape(Cut())
        } keyframes: { _ in
            KeyframeTrack(\.away) {
                MoveKeyframe(0)
                LinearKeyframe(1, duration: 0.32, timingCurve: .easeIn)
            }
            KeyframeTrack(\.drop) {
                MoveKeyframe(0.6)
                LinearKeyframe(0.6, duration: 0.08)
                LinearKeyframe(-0.06, duration: 0.26, timingCurve: .easeOut)
                LinearKeyframe(0, duration: 0.18, timingCurve: .easeInOut)
            }
            KeyframeTrack(\.clear) {
                MoveKeyframe(0)
                LinearKeyframe(0, duration: 0.08)
                LinearKeyframe(1, duration: 0.26)
            }
        }
        .onChange(of: face) { old, new in
            if old.step != new.step { leaving = old }
        }
        .padding(.bottom, 2 * Wrist.unit)
    }
}

private struct WristField: View {
    let face: WristFace
    var drop: CGFloat = 0
    var clear = 1.0
    @Environment(\.isLuminanceReduced) private var dim
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        let unit = Wrist.unit
        let lede = Wrist.text(15, type)
        let word = 56 * unit
        let height = 96 * unit + (lede - 15 * unit) * 0.72
        ZStack(alignment: .topLeading) {
            if dim {
                Cut(edge: true).stroke(face.paint.bright, style: StrokeStyle(lineWidth: 4 * unit))
                    .padding(.bottom, 2 * unit)
            } else {
                Cut().fill(face.paint == .steel ? FaceStyle.unlit : face.paint.color)
            }
            VStack(alignment: .leading, spacing: 7 * unit) {
                Spacer(minLength: 0)
                Lettering(face.lede, size: lede, weight: 800, width: 82)
                Lettering(face.word, size: word)
            }
            .padding(.leading, 14 * unit)
            .padding(.trailing, (face.fact == nil ? 10 : 98) * unit)
            .padding(.bottom, 15 * unit)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            .offset(y: drop * height)
            .opacity(clear)
            .sloped()
            if let fact = face.fact {
                HStack(spacing: 4 * unit) {
                    Image(systemName: "repeat")
                    Text(fact)
                }
                .font(.system(size: 13.5 * unit, weight: .semibold))
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.top, 8 * unit)
                .padding(.trailing, 10 * unit)
            }
        }
        .foregroundStyle(dim || face.paint == .steel ? FaceStyle.words : .black)
        .frame(height: height)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Buttons

struct WristButton: ButtonStyle {
    enum Kind { case main, second, discard }
    var kind = Kind.main
    var round = false
    @Environment(\.isEnabled) private var enabled
    @Environment(\.isLuminanceReduced) private var dim

    private var words: Color {
        switch kind {
        case .main: dim ? FaceStyle.words : .black
        case .second: FaceStyle.words
        case .discard: Wrist.red
        }
    }

    func makeBody(configuration: Configuration) -> some View {
        let side = 46 * Wrist.unit
        let shape = Capsule()
        configuration.label
            .wrist(16)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .foregroundStyle(words)
            .padding(.horizontal, round ? 0 : 10 * Wrist.unit)
            .frame(maxWidth: round ? side : .infinity)
            .frame(width: round ? side : nil)
            .frame(minHeight: round ? side : 44 * Wrist.unit)
            .background {
                if dim {
                    shape.strokeBorder(Wrist.button, lineWidth: 1.5)
                } else {
                    shape.fill(kind == .main ? FaceStyle.words : Wrist.button)
                }
            }
            .contentShape(shape)
            .opacity(enabled ? (configuration.isPressed ? 0.7 : 1) : 0.45)
    }
}

struct RoundButton: View {
    let symbol: String
    let name: String
    let perform: () -> Void

    var body: some View {
        Button(action: perform) {
            Image(systemName: symbol).font(.system(size: 19 * Wrist.unit, weight: .bold))
        }
        .buttonStyle(WristButton(kind: .second, round: true))
        .accessibilityLabel(name)
    }
}

// MARK: - Rows and words

struct WristRow<Label: View>: View {
    var perform: () -> Void
    @ViewBuilder var label: () -> Label
    @Environment(\.isLuminanceReduced) private var dim

    var body: some View {
        Button(action: perform) {
            HStack(spacing: 9 * Wrist.unit) { label() }
                .wrist(15)
                .foregroundStyle(FaceStyle.words)
                .multilineTextAlignment(.leading)
                .padding(.horizontal, 12 * Wrist.unit)
                .padding(.vertical, 6 * Wrist.unit)
                .frame(maxWidth: .infinity, minHeight: 44 * Wrist.unit, alignment: .leading)
                .background(dim ? .black : Wrist.row, in: .rect(cornerRadius: 16 * Wrist.unit))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// One short line that climbs along the field above it.
struct CueLine: View {
    let text: String

    var body: some View {
        Text(text)
            .wrist(14, .bold)
            .foregroundStyle(FaceStyle.words)
            .lineLimit(2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8 * Wrist.unit)
            .sloped()
            .padding(.top, -2 * Wrist.unit)
            .padding(.bottom, 2 * Wrist.unit)
    }
}

struct WristParagraph: View {
    let text: String
    var quiet = false

    var body: some View {
        Text(text)
            .wrist(14, .medium)
            .foregroundStyle(quiet ? Wrist.quiet : FaceStyle.words)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 8 * Wrist.unit)
    }
}

/// The name of the screen beside the time, with the mark on a workout of Hone+.
struct WristTitle: View {
    let name: String
    var plus = false

    var body: some View {
        HStack(spacing: 5 * Wrist.unit) {
            if plus {
                HoneGlyph(plus: true)
                    .fill(FacePaint.workout.color)
                    .frame(width: 21 * Wrist.unit, height: 13 * Wrist.unit)
                    .accessibilityLabel("Hone+")
            }
            Text(name)
                .font(.system(size: 15 * Wrist.unit, weight: .semibold))
                .tracking(-0.3)
                .foregroundStyle(FaceStyle.words)
                .lineLimit(1)
        }
        // The bar is as high as its round button; the time stands at its top.
        .frame(height: 36, alignment: .top)
    }
}
