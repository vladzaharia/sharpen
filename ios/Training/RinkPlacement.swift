import Foundation

enum RinkMoment: Int, CaseIterable {
    case setup, read, finish

    var label: String {
        switch self {
        case .setup: "Setup"
        case .read: "Read"
        case .finish: "Finish"
        }
    }
}

/// Project the authored frame without moving a puck, cone or skate to fit a
/// number. When a sweater would cover the play, a leader points to its skates.
struct RinkPlacement {
    typealias Map = WatchOffer.Card.Map
    struct Player {
        let route: Map.Route
        let skate: CGPoint
        let sweater: CGPoint
    }
    var players: [Player] = []
    let cones: [CGPoint]
    let pucks: [CGPoint]

    init(_ map: Map, at moment: RinkMoment, size: CGSize) {
        let scale = min(size.width / map.crop[2], size.height / map.crop[3])
        func project(_ p: [Double]) -> CGPoint {
            CGPoint(x: (p[0]-map.crop[0])*scale, y: (p[1]-map.crop[1])*scale)
        }
        let positions: [(Map.Route, CGPoint)] = map.routes.compactMap { route in
            if let exit = route.exit, moment.rawValue >= exit { return nil }
            let frame = switch moment {
            case .setup: route.points.first
            case .read: route.read ?? route.points.first
            case .finish: route.points.last
            }
            guard let frame else { return nil }
            return (route, project(frame))
        }
        cones = (map.cones ?? []).map(project)
        pucks = positions.filter { $0.0.role == .puck }.map(\.1)
        let skaters = positions.filter { $0.0.role != .puck }
        for (i, (route, skate)) in skaters.enumerated() {
            let obstacles = (cones+pucks).map { ($0, 16.0, 14.0) }
                + players.map { ($0.sweater, 24.0, 21.0) }
                + skaters.enumerated().filter { $0.offset != i }.map { ($0.element.1, 14.0, 11.0) }
            let center = Self.place(skate, size, obstacles)
            players.append(Player(route: route, skate: skate, sweater: center))
        }
    }

    private static func place(_ p: CGPoint, _ size: CGSize, _ obstacles: [(CGPoint, Double, Double)]) -> CGPoint {
        var best = p
        var bestScore = -Double.infinity
        for radius in [0.0, 16, 22, 28, 34] {
            for (x, y) in [(0.0,-1.0),(0,1),(-1,0),(1,0),(-0.75,0.75),(0.75,0.75),(-0.75,-0.75),(0.75,-0.75)] {
                let q = CGPoint(x: min(size.width-13, max(13, p.x + radius*x)),
                                y: min(size.height-11, max(11, p.y + radius*y)))
                let clearance = obstacles.reduce(0.0) { gap, item in
                    min(gap, max(abs(q.x-item.0.x)-item.1, abs(q.y-item.0.y)-item.2))
                }
                let score = clearance * 10 - hypot(q.x-p.x, q.y-p.y)
                if score > bestScore {
                    bestScore = score
                    best = q
                }
                if score == 0 { return q }
                if radius == 0 { break }
            }
            if bestScore >= -radius { break }
        }
        return best
    }
}
