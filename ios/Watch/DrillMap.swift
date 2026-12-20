import SwiftUI

struct DrillMap: View {
    let map: WatchOffer.Card.Map

    var body: some View {
        Canvas { context, size in
            let crop = map.crop
            let scale = min(size.width / crop[2], size.height / crop[3])
            func point(_ x: Double, _ y: Double) -> CGPoint {
                CGPoint(x: (x - crop[0]) * scale, y: (y - crop[1]) * scale)
            }
            func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double) -> CGRect {
                CGRect(origin: point(x, y), size: CGSize(width: scale * w, height: scale * h))
            }
            let red = Color(red: 0.76, green: 0.17, blue: 0.23)
            let blue = Color(red: 0.18, green: 0.46, blue: 0.74)
            let ink = Color(red: 0.03, green: 0.12, blue: 0.18)
            let rink = Path(roundedRect: rect(0, 0, 200, 85), cornerRadius: 28 * scale)
            context.stroke(rink, with: .color(.white), lineWidth: 9)
            context.stroke(rink, with: .color(.yellow), lineWidth: 5)
            context.fill(rink, with: .color(Color(red: 0.88, green: 0.95, blue: 0.98)))
            context.drawLayer { ice in
                ice.clip(to: rink)
                for x in [11.0, 74.5, 100, 125.5, 189] {
                    var line = Path()
                    line.move(to: point(x, 0))
                    line.addLine(to: point(x, 85))
                    let zone = x == 74.5 || x == 125.5
                    ice.stroke(line, with: .color((zone ? blue : red).opacity(0.7)), lineWidth: zone ? 2 : 1)
                }
                ice.stroke(Path(ellipseIn: rect(85, 27.5, 30, 30)), with: .color(blue), lineWidth: 1)
                for x in [11.0, 189] {
                    for y in [20.5, 64.5] {
                        let center = x == 11 ? 31.0 : 169.0
                        ice.stroke(Path(ellipseIn: rect(center - 15, y - 15, 30, 30)),
                                   with: .color(red.opacity(0.52)), lineWidth: 1)
                        ice.fill(Path(ellipseIn: rect(center - 1, y - 1, 2, 2)), with: .color(red))
                    }
                    let crease = Path(roundedRect: rect(x == 11 ? x : x - 6, 38.5, 6, 8), cornerRadius: 2)
                    ice.fill(crease, with: .color(blue.opacity(0.35)))
                    ice.stroke(crease, with: .color(red), lineWidth: 0.75)
                    let net = Path(roundedRect: rect(x == 11 ? x - 3.5 : x, 39.5, 3.5, 6), cornerRadius: 1)
                    ice.fill(net, with: .color(.white))
                    ice.stroke(net, with: .color(red), lineWidth: 2)
                }
            }
            let routes = map.routes.sorted { $0.role == .puck && $1.role != .puck }
            for route in routes {
                let points = route.points.map { point($0[0], $0[1]) }
                guard let end = points.last,
                    let tail = points.dropLast().last(where: { hypot($0.x - end.x, $0.y - end.y) > 4 })
                else { continue }
                let puck = route.role == .puck
                let color = route.role == .opponent ? red : ink
                var trail = Path()
                trail.addLines(points)
                context.stroke(trail, with: .color(color),
                    style: StrokeStyle(lineWidth: puck ? 1.6 : 2, lineCap: .round, dash: puck ? [2, 3] : []))
                let angle = atan2(end.y-tail.y, end.x-tail.x)
                var arrow = Path()
                arrow.move(to: end)
                for a in [angle-0.55, angle+0.55] {
                    arrow.addLine(to: CGPoint(x: end.x - 7*cos(a), y: end.y - 7*sin(a)))
                }
                arrow.closeSubpath()
                context.fill(arrow, with: .color(color))
            }
            var players: [CGPoint] = []
            for route in routes where route.role != .puck {
                guard let first = route.points.first else { continue }
                let origin = point(first[0], first[1])
                let center = CGPoint(x: min(size.width-13, max(13, origin.x)), y: min(size.height-11, max(11, origin.y)))
                players.append(center)
                let jersey = [(0.0,-7.0),(4,-10),(10,-8),(13,0),(9,2),(8,-1),(8,10),(-8,10),(-8,-1),(-9,2),(-13,0),(-10,-8),(-4,-10)]
                var shape = Path()
                shape.addLines(jersey.map { CGPoint(x: center.x + $0.0 * 0.91, y: center.y + $0.1 * 0.91) })
                shape.closeSubpath()
                let lead = route.role == .lead || route.role == .goalie
                let color = lead ? Color.team : (route.role == .opponent ? red : ink)
                context.fill(shape, with: .color(color))
                context.stroke(shape, with: .color(lead ? ink : .white), lineWidth: 1)
                context.draw(Text(route.label).font(.system(size: route.label.count > 2 ? 7 : 9, weight: .black, design: .rounded))
                    .foregroundStyle(lead ? Color.black : Color.white), at: CGPoint(x: center.x, y: center.y+1))
            }

            // The route stays in rink coordinates. Draw a cone at a gate or
            // a puck on a player's stick just outside the numbered sweater.
            var markers: [CGPoint] = []
            func marker(_ position: [Double]) -> CGPoint {
                let p = point(position[0], position[1])
                let choices = [p] + players.flatMap { c in
                    [CGPoint(x: c.x-16, y: p.y), CGPoint(x: c.x+16, y: p.y),
                     CGPoint(x: p.x, y: c.y-14), CGPoint(x: p.x, y: c.y+14)]
                }
                func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x-b.x, a.y-b.y) }
                let open = choices.filter { q in
                    q.x >= 5 && q.x <= size.width-5 && q.y >= 5 && q.y <= size.height-5
                        && rink.contains(q)
                        && players.allSatisfy { abs($0.x-q.x) >= 15 || abs($0.y-q.y) >= 13 }
                        && markers.allSatisfy { distance($0, q) >= 7 }
                }
                let result = open.min { distance($0, p) < distance($1, p) } ?? p
                markers.append(result)
                return result
            }
            for cone in map.cones ?? [] {
                let p = marker(cone)
                var shape = Path()
                shape.addLines([CGPoint(x: p.x, y: p.y-4), CGPoint(x: p.x-4, y: p.y+3),
                                CGPoint(x: p.x+4, y: p.y+3)])
                shape.closeSubpath()
                context.fill(shape, with: .color(.orange))
                context.stroke(shape, with: .color(ink), lineWidth: 0.75)
            }
            for route in routes where route.role == .puck {
                guard let first = route.points.first else { continue }
                let p = marker(first)
                let puck = Path(ellipseIn: CGRect(x: p.x-3, y: p.y-3, width: 6, height: 6))
                context.stroke(puck, with: .color(.white), lineWidth: 1.5)
                context.fill(puck, with: .color(.black))
            }
        }
        .aspectRatio(5.0 / 3, contentMode: .fit)
        .background(Color(white: 0.18))
        .clipShape(.rect(cornerRadius: 12))
        .accessibilityHidden(true)
    }
}
