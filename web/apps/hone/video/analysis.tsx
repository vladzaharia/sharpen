import { ListRow, RowList } from "../../../../packages/ui/src";
import { Task } from "../../../shell/side";
import { CostSheet, type CostSheetProps } from "../cost-sheet";
import { type Analysis, totals } from "./review";
import { levels } from "./status";

export function ReviewAnalysis({
  analysis: { items, review },
  busy,
  close,
  run,
  ...account
}: Pick<CostSheetProps, "account" | "club" | "credits"> & {
  analysis: Analysis;
  busy: boolean;
  close: () => void;
  run: () => void;
}) {
  const { sum, active } = totals(review.games);
  const level = active[0]?.level;
  const lines = items.flatMap(({ request, title, name = title }, i) => {
    const game = review.games[i];
    return game ? [{ id: request.id, title, name, game }] : [];
  });
  if (!level)
    return (
      <Task title="Already requested" paint="snow" onClose={close} busy={busy}>
        <RowList label="Games">
          {lines.map(({ id, title, game }) => (
            <ListRow key={id} name={title} fact={levels[game.level]} />
          ))}
        </RowList>
      </Task>
    );
  const own = level === "own";
  return (
    <CostSheet
      form="desk"
      title={own ? "Start analysis?" : "Start scouting?"}
      fact={lines.length === 1 ? lines[0]?.name : levels[level]}
      cost={sum("credits")}
      payer={review.payer}
      action={own ? "Start analysis" : "Start scouting"}
      busy={busy}
      onConfirm={run}
      onClose={close}
      {...account}
    >
      {lines.length > 1 && (
        <RowList label="Games">
          {lines.map(({ id, title, game }) => (
            <ListRow
              key={id}
              name={title}
              fact={game.duplicate ? "Already requested" : game.credits}
            />
          ))}
        </RowList>
      )}
    </CostSheet>
  );
}
