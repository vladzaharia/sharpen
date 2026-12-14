import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, Goal, TriangleAlert } from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { findWho, NO_GOALIE } from "../../../src/copy";
import { sameSpot, slotKind, slotTitle } from "../../../src/team/lineup-slots";
import { useChangeMotion } from "../../brand";
import { serverNowMs } from "../../session-clock";
import { Button, Pending, Sheet } from "../../ui";
import { scopedSearch } from "../../workspace";
import type { ScreenProps } from "./frame";
import { gameLink } from "./game-links";
import { moveOp } from "./lineup-model";
import type { Game } from "./ops";
import { askingNow, askWindow, useAskClock } from "./sub-parts";
import { useSubsRead } from "./sub-queue";

const FindSubPanel = lazy(() =>
  import("./views/find-sub").then(({ FindSubPanel }) => ({
    default: FindSubPanel,
  })),
);

/** A person saying yes and a captain publishing their place are separate decisions. */
export function placementChanges(
  game: Pick<Game, "roster" | "answers" | "people" | "lineupEnabled">,
) {
  if (game.lineupEnabled === false) return [];
  const roster = game.roster;
  return game.answers.flatMap(({ sub, personId, status }) => {
    if (!sub || status !== "in") return [];
    const slot = roster?.slots.find((s) => s.personId === personId)?.slot;
    const name = game.people.find((person) => person.id === personId)?.name;
    if (!name || (slot && slotKind(slot) === "scratch")) return [];
    const unplaced = !slot || slotKind(slot) === "unplaced";
    const staged =
      roster?.state === "published" &&
      !roster.published?.slots.some(
        (s) => s.personId === personId && sameSpot(s.slot, slot),
      );
    return unplaced || staged ? [{ kind: sub.kind, name, slot, unplaced }] : [];
  });
}

function Decision({
  title,
  eligible,
  note,
  accepted,
  children,
}: {
  title: string;
  /** null while the sub list is unknown, omitted when no count applies. */
  eligible?: number | null;
  note?: string;
  accepted?: boolean;
  children: ReactNode;
}) {
  const change = useChangeMotion<HTMLDivElement>(title, "receipt");
  const Icon = accepted ? Goal : TriangleAlert;
  return (
    <div className="gd-decision">
      <Icon aria-hidden size={26} />
      <div ref={change}>
        <div className="gd-decision-title">
          <h2>{title}</h2>
          {eligible !== undefined && (
            <span>{eligible !== null && `${eligible} eligible`}</span>
          )}
        </div>
        {note && <span>{note}</span>}
      </div>
      {children}
    </div>
  );
}

function Review({ game }: { game: Game }) {
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button button--secondary"
      {...gameLink(search, game.guildId, game, "lineup")}
    >
      {game.lineupEnabled === false ? "Replies" : "Review lineup"}{" "}
      <ArrowRight size={18} aria-hidden />
    </Link>
  );
}

/** Only a vacant goal needs to poll the list of candidates and current turns. */
function GoalieChange({
  game,
  name,
  onOpen,
}: {
  game: Game;
  name?: string;
  onOpen: () => void;
}) {
  const { data, error } = useSubsRead(game.guildId, game.teamId, game.id);
  const { now, startTime } = useAskClock(game.startsAt, game.serverClock, data);
  const search = useSearch({ strict: false });
  const window = askWindow(
    startTime,
    now,
    game.timeZone,
    data?.game?.scheduled,
  );
  const board = error ? undefined : data;
  const asks = board?.asks.filter((ask) => ask.kind === "goalie");
  const winner = asks?.findLast((ask) => ask.state === "filled")?.acceptedBy;
  const live = asks?.find((ask) => ask.state === "asking");
  if (
    winner &&
    !live &&
    !game.answers.some(
      (answer) => answer.personId === winner.personId && answer.status !== "in",
    )
  )
    return (
      <Decision
        title={`${winner.name} accepted`}
        note={game.lineupEnabled === false ? undefined : "Goal still open"}
        accepted
      >
        <Review game={game} />
      </Decision>
    );
  const eligible = board?.candidates.goalie.filter((who) => !who.off).length;
  const title = name ? "Goalie out" : NO_GOALIE;
  const note = [
    name,
    !window.closed && live && askingNow(live, window.stops, game.timeZone, now),
    window.left,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Decision
      title={title}
      eligible={window.closed || live ? undefined : (eligible ?? null)}
      note={note}
    >
      {window.closed ? (
        <Review game={game} />
      ) : (
        <Link
          className="button button--primary"
          to="/apps/gameday/team/$view"
          params={{ view: "find-sub" }}
          search={scopedSearch(search, game.guildId, {
            team: game.teamId,
            game: game.id,
            kind: "goalie",
          })}
          aria-haspopup="dialog"
          onClick={(event) => {
            if (
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              event.shiftKey ||
              event.button !== 0
            )
              return;
            event.preventDefault();
            onOpen();
          }}
        >
          {live ? "View ask" : findWho("goalie", null)}{" "}
          <ArrowRight size={18} aria-hidden />
        </Link>
      )}
    </Decision>
  );
}

/** The window can close while the captain is reviewing an ask. Keep the sheet
 * open to show its outcome, and only offer a move from an actual unplaced seat. */
export function GameChanges({ props }: { props: ScreenProps }) {
  const { game, guild, online, ops, conflicts, send } = props;
  const { beforeStart, lineupOpen } = props.time;
  const [asking, setAsking] = useState(false);
  const slots = game.roster?.slots ?? [];
  const open = slots.find((s) => slotKind(s.slot) === "goal" && !s.personId);
  const goalie = game.alerts.find((a) => a.kind === "goalie-out");
  const placements = placementChanges(game);
  const needsGoalie =
    (game.lineupEnabled === false && game.fallbackGoalies
      ? game.fallbackGoalies.length === 0
      : open || goalie) && !placements.some((sub) => sub.kind === "goalie");
  const previous = open?.vacatedBy ?? goalie?.personId;
  const scratches = game.alerts.filter(
    (a) => a.kind === "late-out" && !a.slot?.startsWith("G"),
  );
  const name = (personId?: string | null) =>
    game.people.find((person) => person.id === personId)?.name;
  const moving = ops.some(
    (op) => (op.payload as { action: string }).action === "roster-move",
  );
  const blocked =
    !online ||
    !lineupOpen ||
    moving ||
    conflicts.some((c) => c.kind === "roster" || c.kind === "answer");
  const show =
    beforeStart &&
    (needsGoalie || scratches.length > 0 || placements.length > 0);
  return (
    <>
      {show && (
        <div className="gd-decisions" aria-live="polite">
          {needsGoalie && (
            <GoalieChange
              game={game}
              name={name(previous)}
              onOpen={() => setAsking(true)}
            />
          )}
          {placements.map((sub) => {
            const from = sub.slot;
            const place =
              sub.kind === "goalie" && open && from?.startsWith("UN");
            return (
              <Decision
                key={from ?? sub.name}
                title={`${sub.name} accepted`}
                accepted
                note={
                  sub.unplaced || !from
                    ? "Not placed"
                    : `${slotTitle(from)} · Lineup update needed`
                }
              >
                {place && from && open ? (
                  <Button
                    variant="primary"
                    disabled={blocked}
                    aria-label={`Place in goal, ${sub.name}`}
                    onClick={() => {
                      if (serverNowMs(game.serverClock) < game.startsAt * 1000)
                        void send(moveOp(game, from, open.slot));
                    }}
                  >
                    Place in goal <ArrowRight size={18} aria-hidden />
                  </Button>
                ) : (
                  <Review game={game} />
                )}
              </Decision>
            );
          })}
          {scratches.length > 0 && (
            <Decision
              title="Late out"
              note={scratches
                .map((a) => name(a.personId))
                .filter(Boolean)
                .join(", ")}
            >
              <Review game={game} />
            </Decision>
          )}
        </div>
      )}
      {asking && (
        <Suspense
          fallback={
            <Sheet
              title={findWho("goalie", null)}
              onClose={() => setAsking(false)}
            >
              <Pending />
            </Sheet>
          }
        >
          <FindSubPanel
            onClose={() => setAsking(false)}
            guild={guild}
            team={game.teamId}
            gameId={game.id}
            lineupEnabled={game.lineupEnabled}
            startsAt={game.startsAt}
            serverClock={game.serverClock}
            kind="goalie"
            position={null}
          />
        </Suspense>
      )}
    </>
  );
}
