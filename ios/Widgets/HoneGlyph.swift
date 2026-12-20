import SwiftUI

/// The same two slanted uprights and cut corners as the in-app training mark.
struct HoneGlyph: Shape {
    let plus: Bool

    func path(in rect: CGRect) -> Path {
        let width: CGFloat = plus ? 131 : 82
        let scale = min(rect.width / width, rect.height / 80)
        let origin = CGPoint(x: rect.midX - width * scale / 2, y: rect.midY - 40 * scale)
        var mark = Path()
        func polygon(_ vertices: [(CGFloat, CGFloat)], shift: CGFloat, slanted: Bool) {
            for (index, point) in vertices.enumerated() {
                let x = point.0 + shift + (slanted ? 18 - 0.225 * point.1 : 0)
                let next = CGPoint(x: origin.x + x * scale, y: origin.y + point.1 * scale)
                if index == 0 { mark.move(to: next) } else { mark.addLine(to: next) }
            }
            mark.closeSubpath()
        }
        for shift: CGFloat in [0, 43] {
            polygon([(0, 6), (6, 0), (21, 0), (21, 74), (15, 80), (0, 80)], shift: shift, slanted: true)
        }
        polygon([(16, 30), (49, 30), (49, 50), (16, 50)], shift: 0, slanted: true)
        if plus {
            polygon([
                (-8, 21), (-3, 16), (8, 16), (8, 32), (24, 32), (24, 43), (19, 48), (8, 48),
                (8, 59), (3, 64), (-8, 64), (-8, 48), (-24, 48), (-24, 37), (-19, 32), (-8, 32),
            ], shift: 107, slanted: false)
        }
        return mark
    }
}
