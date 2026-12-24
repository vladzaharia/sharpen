import { Suspense } from "react";
import { ConfirmDialog, ListRow, RowList } from "../../../../packages/ui/src";
import type {
  RunRequest,
  VideoCheck,
} from "../../../../src/team/coaching/video-api";
import { Styles } from "../../../shell/styles";
import { plural } from "../../../team/format";
import { CostSheet, type CostSheetProps } from "../cost-sheet";
import styles from "../cost-sheet.css?url";
import { type Analysis, totals } from "./review";
import { levels } from "./status";

/** What a run is made from, and the clips it can add. */
function parts({ recording, feeds }: RunRequest, game: VideoCheck) {
  if (game.duplicate) return undefined;
  if (game.upgrade) return plural(game.clips, "more clip");
  return [
    recording && [recording.venue, recording.surface].join(" · "),
    feeds.length > 0 && plural(feeds.length, "upload"),
    `Up to ${plural(game.clips, "clip")}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function ReviewAnalysis({
  analysis: { items, review },
  busy,
  close,
  run,
  open,
  ...account
}: Pick<CostSheetProps, "account" | "club" | "credits" | "offline"> & {
  analysis: Analysis;
  busy: boolean;
  close: () => void;
  run: () => void;
  /** Where what was asked for before can be read today. */
  open?: () => void;
}) {
  const { sum, active } = totals(review.games);
  const level = active[0]?.level;
  const lines = items.flatMap(({ request, title, name = title }, i) => {
    const game = review.games[i];
    return game
      ? [{ id: request.id, title, name, game, made: parts(request, game) }]
      : [];
  });
  if (!level) {
    const [one] = lines;
    return (
      <Suspense fallback={null}>
        <Styles href={styles} />
        <ConfirmDialog
          title="Already requested"
          cancel="Close"
          confirm={open && "Open analysis"}
          busy={busy}
          onConfirm={open}
          onClose={close}
        >
          <div className="hone-cost-sheet">
            {lines.length === 1 && one ? (
              <>
                <span className="hone-cost-sheet__fact">{one.title}</span>
                <span className="hone-cost-sheet__when">
                  {levels[one.game.level]}
                </span>
              </>
            ) : (
              <RowList label="Games" cells={{ fact: true }}>
                {lines.map(({ id, title, game }) => (
                  <ListRow
                    key={id}
                    item={id}
                    name={title}
                    fact={levels[game.level]}
                  />
                ))}
              </RowList>
            )}
          </div>
        </ConfirmDialog>
      </Suspense>
    );
  }
  const own = level === "own";
  const [one, ...more] = lines;
  return (
    <CostSheet
      title={own ? "Start analysis?" : "Start scouting?"}
      fact={
        one && !more.length ? `${one.name} · ${levels[level]}` : levels[level]
      }
      cost={sum("credits")}
      payer={review.payer}
      action={own ? "Start analysis" : "Start scouting"}
      busy={busy}
      onConfirm={run}
      onClose={close}
      {...account}
    >
      {one && !more.length ? (
        <span className="hone-cost-sheet__when">{one.made}</span>
      ) : (
        <RowList label="Games" cells={{ fact: true }}>
          {lines.map(({ id, title, game, made }) => (
            <ListRow
              key={id}
              item={id}
              name={title}
              meta={made}
              fact={game.duplicate ? "Already requested" : game.credits}
            />
          ))}
        </RowList>
      )}
    </CostSheet>
  );
}
