import { useChangeMotion } from "./motion";

export type GameFigure = {
  label: string;
  value: string | number;
  full?: string;
};

function FigureValue({ label, value, full }: GameFigure) {
  const ref = useChangeMotion<HTMLElement>(value, "count");
  return (
    <div>
      <dt>{full ? <abbr title={full}>{label}</abbr> : label}</dt>
      <dd>
        <strong ref={ref}>{value}</strong>
      </dd>
    </div>
  );
}

export function GameFigures({ items }: { items: readonly GameFigure[] }) {
  if (!items.length) return null;
  return (
    <dl className="game-figures">
      {items.map((item) => (
        <FigureValue key={item.full ?? item.label} {...item} />
      ))}
    </dl>
  );
}

export function skaterLine(
  goals: number,
  assists: number,
  points: number,
  pim?: number,
): GameFigure[] {
  const stats: GameFigure[] = [
    { label: goals === 1 ? "Goal" : "Goals", value: goals },
    { label: assists === 1 ? "Assist" : "Assists", value: assists },
    { label: points === 1 ? "Point" : "Points", value: points },
  ];
  if (pim !== undefined)
    stats.push({ label: "PIM", full: "Penalty minutes", value: pim });
  return stats;
}

export function goalieLine(
  saves: number,
  savePct?: string | null,
  against?: number,
): GameFigure[] {
  const stats: GameFigure[] = [
    { label: saves === 1 ? "Save" : "Saves", value: saves },
  ];
  if (savePct)
    stats.push({ label: "Sv%", full: "Save percentage", value: savePct });
  if (against !== undefined)
    stats.push({ label: "GA", full: "Goals against", value: against });
  return stats;
}
