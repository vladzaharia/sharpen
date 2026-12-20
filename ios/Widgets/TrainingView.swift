import SwiftUI

struct TrainingView: View {
    let entry: NextGameEntry
    let board: TrainingBoard
    let layout: BoardLayout
    let color: Bool

    private var target: WidgetTarget { board.target(for: entry.focus) }
    private var lime: Color { color ? BoardStyle.lime : Color.primary }
    private var square: Bool { layout.square }

    private var extra: Bool { layout.landscape || layout.portrait }
    private var diagram: TrainingDiagram? { TrainingDiagram(board, target: target) }

    var body: some View {
        let grid = layout.landscape ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
        grid {
            VStack(spacing: 0) {
                SplitHero(layout: layout, color: color) {
                    headline
                } detail: {
                    summary
                }
                if layout.landscape {
                    details
                }
            }
            .frame(width: layout.heroWidth, height: layout.landscape ? layout.size.height : layout.heroHeight)
            if layout.expanded {
                VStack(spacing: 10) {
                    if !layout.landscape { details }
                    if extra {
                        if let diagram {
                            DrillPreview(diagram: diagram, target: target, color: color, compact: false)
                        }
                        if target == .resume || target == .workouts { otherTraining }
                    }
                    controls
                }
                .padding(.horizontal, 16).padding(.vertical, 13)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    @ViewBuilder
    private var headline: some View {
        switch target {
        case .resume:
            if let workout = board.away {
                VStack(spacing: square ? 0 : 3) {
                    Text(workout.progress).font(square ? .caption.bold() : .headline.bold())
                    if let dose = workout.dose {
                        Text(dose.value)
                            .font(.system(size: square ? 39 : 57, weight: .black).width(.condensed))
                        Text(dose.qualifier)
                            .font(.system(size: square ? 14 : 18, weight: .heavy))
                            .lineLimit(square ? 1 : 2).multilineTextAlignment(.center)
                    } else {
                        Text(workout.reps)
                            .font(.system(size: square ? 15 : 19, weight: .heavy).width(.condensed))
                            .lineLimit(4).minimumScaleFactor(0.68)
                            .multilineTextAlignment(.center)
                    }
                    if !square {
                        Arrivals(here: workout.done, total: workout.total)
                            .frame(height: 6).padding(.top, 4).accessibilityHidden(true)
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(workout.progress), \(workout.reps)")
            }
        case .plan:
            if let ice = board.ice {
                duration(ice.minutes, label: "OnIce plan",
                         fact: ice.drills.count == 1 ? "1 drill" : "\(ice.drills.count) drills")
            }
        case .favorite:
            if let drill = board.favorite {
                duration(drill.minutes, label: "Favorite drill", fact: nil)
            }
        case .onIce where !TrainingDiagram.catalog.isEmpty:
            VStack(spacing: 0) {
                Text("OnIce").font(square ? .caption.bold() : .headline.bold())
                Text(verbatim: String(TrainingDiagram.catalog.count))
                    .font(.system(size: square ? 45 : 67, weight: .black).width(.condensed))
                Text("drills").font(square ? .caption.bold() : .headline.bold())
            }
        default:
            VStack(spacing: 4) {
                Image(systemName: target == .workouts ? "dumbbell.fill" : "figure.hockey")
                    .font(.system(size: square ? 36 : 48, weight: .bold)).accessibilityHidden(true)
                Text(target == .workouts ? "Workouts" : "OnIce").font(.title2.weight(.heavy))
            }
        }
    }

    private func duration(_ minutes: Int, label: String, fact: String?) -> some View {
        VStack(spacing: 0) {
            Text(label).font(square ? .caption.bold() : .headline.bold())
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(verbatim: String(minutes))
                    .font(.system(size: square ? 45 : 67, weight: .black).width(.condensed))
                Text("min").font(square ? .headline.bold() : .title2.weight(.heavy))
            }
            .environment(\.layoutDirection, .leftToRight)
            if let fact { Text(fact).font(square ? .caption.bold() : .subheadline.bold()) }
        }
        .accessibilityElement(children: .combine)
    }

    private var summary: some View {
        VStack(alignment: square ? .center : .leading, spacing: square ? 2 : 5) {
            if !square || (target == .plan && board.ice?.pace == nil) || target == .onIce || target == .workouts {
                HStack(spacing: 6) {
                    BoardIdentity(team: board.team, color: color, compact: square)
                    if board.tier != .training {
                        HoneGlyph(plus: board.tier == .plus)
                            .fill(lime)
                            .frame(width: board.tier == .plus ? 28 : 18, height: 18)
                            .accessibilityLabel(board.tier == .plus ? "Hone+" : "Hone")
                    }
                }
            }
            if let workout = board.away, target == .resume {
                Text(workout.move)
                    .font(square ? .subheadline.bold() : .title3.bold()).lineLimit(square ? 1 : 2)
                Text(workout.completed)
                    .font(square ? .caption.bold() : .footnote.bold()).foregroundStyle(lime)
            } else if let plan = board.ice, target == .plan {
                Text(plan.group).font(square ? .caption.bold() : .subheadline.bold()).foregroundStyle(lime)
                if let pace = plan.pace { Text(pace).font(.footnote.bold()) }
                if layout.expanded && !extra && color, let item = diagram, let image = item.image {
                    Image(uiImage: image).resizable().scaledToFit()
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .accessibilityLabel("\(item.lesson.title) setup")
                }
            } else if let drill = board.favorite, target == .favorite {
                Text(drill.title)
                    .font(square ? .headline.bold() : .title3.bold()).foregroundStyle(lime).lineLimit(2)
                    .multilineTextAlignment(square ? .center : .leading)
            } else if layout.expanded && target == .onIce {
                Text("Drill library").font(.headline.bold()).foregroundStyle(lime)
            } else if !layout.expanded {
                Text(target == .workouts ? "Choose workout" : "Browse drills")
                    .font(.subheadline.bold()).foregroundStyle(lime)
            }
            if !square && !layout.expanded {
                if let plan = board.ice, target == .plan, let first = plan.drills.first {
                    Text("First · \(first)").font(.footnote.weight(.medium))
                } else if target == .resume {
                    stamp
                }
                if target != .onIce && target != .workouts {
                    Spacer(minLength: 0)
                    action(target)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: square ? .center : .leading)
    }

    private var stamp: some View {
        Text("As of \(board.checked.formatted(.dateTime.weekday(.abbreviated).hour().minute()))")
            .font(.caption).opacity(0.84)
    }

    @ViewBuilder
    private var details: some View {
        if let plan = board.ice, target == .plan {
            GeometryReader { proxy in
                let count = min(plan.drills.count, max(1, Int(proxy.size.height / 26)))
                VStack(spacing: 0) {
                    ForEach(0..<count, id: \.self) { index in
                        if index > 0 { Divider().overlay(Color.primary.opacity(0.15)) }
                        HStack(spacing: 9) {
                            Text(verbatim: String(index + 1)).foregroundStyle(lime)
                                .font(.headline.weight(.heavy)).frame(width: 22)
                            Text(plan.drills[index]).font(.subheadline.bold())
                            Spacer(minLength: 2)
                            if let minutes = plan.durations, minutes.indices.contains(index) {
                                Text("\(minutes[index]) min").font(.subheadline.bold()).layoutPriority(1)
                            }
                        }
                        .frame(maxHeight: .infinity)
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            .padding(layout.landscape ? 16 : 0)
        } else if let workout = board.away, target == .resume {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(workout.title).font(.headline.bold()).lineLimit(2)
                    Spacer(minLength: 0)
                    stamp.layoutPriority(1)
                }
                if let equipment = workout.equipment {
                    Text(equipment).font(.subheadline.weight(.medium)).lineLimit(2)
                }
                if let next = workout.next {
                    Text("Next · \(next)").font(.subheadline.bold()).foregroundStyle(lime)
                }
            }
            .padding(layout.landscape ? 16 : 0)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else if extra {
            if target != .workouts {
                otherTraining.padding(.horizontal, 16)
            }
        } else if let diagram {
            DrillPreview(diagram: diagram, target: target, color: color, compact: true)
                .frame(maxHeight: .infinity)
        } else {
            otherTraining
        }
    }

    private var otherTraining: some View {
        VStack(spacing: 10) {
            if target == .onIce && board.ice == nil && board.favorite == nil && board.away == nil {
                ForEach(TrainingDiagram.groups, id: \.name) { group in
                    HStack {
                        Text(group.name).font(.subheadline.bold())
                        Spacer(minLength: 2)
                        Text("\(group.count) drills").font(.headline.bold()).foregroundStyle(lime)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            if let plan = board.ice, target != .plan {
                alternate(.plan, title: "OnIce plan", detail: "\(plan.minutes) min · \(plan.group)")
            }
            if let drill = board.favorite, target != .favorite, target != .plan {
                alternate(.favorite, title: drill.title, detail: "\(drill.minutes) min")
            }
            if let workout = board.away, board.tier == .plus, target != .resume {
                alternate(.resume, title: workout.move, detail: workout.completed)
            }
            if target != .onIce {
                alternate(.onIce, title: "Browse drills", detail: nil)
            }
            if board.tier == .plus, target != .workouts, board.away == nil {
                alternate(.workouts, title: "Workouts", detail: nil)
            }
        }
        .frame(maxHeight: .infinity)
    }

    private func alternate(_ link: WidgetTarget, title: String, detail: String?) -> some View {
        BoardLink(url: entry.url(link)) {
            HStack(spacing: 6) {
                Text(title).font(.headline.bold())
                Spacer(minLength: 0)
                if let detail { Text(detail).font(.subheadline) }
                Image(systemName: "chevron.forward").font(.caption.bold()).foregroundStyle(lime)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 32)
            .contentShape(Rectangle())
        }
    }

    private var controls: some View {
        HStack(spacing: 8) {
            action(target)
            if target == .plan || (target == .resume && !extra) {
                if target == .resume && board.ice != nil {
                    action(.plan)
                } else if board.favorite != nil {
                    action(.favorite)
                } else {
                    action(.onIce)
                }
            }
        }
    }

    private func action(_ task: WidgetTarget) -> some View {
        let label = switch task {
        case .resume: "Resume"
        case .workouts: "Choose workout"
        case .plan: "Open plan"
        case .favorite: target == task ? "Open drill" : "Favorite drill"
        default: "Browse drills"
        }
        return BoardAction(title: label, url: entry.url(task), color: color, accent: BoardStyle.lime)
    }
}
