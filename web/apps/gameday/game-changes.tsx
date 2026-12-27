import { Link, useSearch } from "@tanstack/react-router";
import { Goal } from "lucide-react";
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useState,
} from "react";
import { Poster } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { findWho, NO_GOALIE } from "../../../src/copy";
import { slotTitle } from "../../../src/team/lineup-slots";
import { useChangeMotion } from "../../brand";
import { serverNowMs } from "../../session-clock";
import { SideLink } from "../../shell/area";
import { Task } from "../../shell/side";
import { Button, Pending } from "../../ui";
import type { ScreenProps } from "./frame";
import { gameLink } from "./game-links";
import { goalieMissing, openGoal, placementChanges } from "./jobs";
import { moveOp } from "./lineup-model";
import type { Game } from "./ops";
import { findSubSide } from "./side-paths";
import { askingNow, askWindow, useAskClock } from "./sub-parts";
import { useSubsRead } from "./sub-queue";

const FindSubPanel = lazy(() =>
  import("./views/find-sub").then(({ FindSubPanel }) => ({
    default: FindSubPanel,
  })),
);

/** On a side it is a strip in its own paint; on the game's cover it lies on the block itself. */
const StripContext = createContext(false);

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
  const strip = useContext(StripContext);
  return (
    <div
      className="gd-decision"
      {...(strip && paintProps(accepted ? "snow" : "trouble"))}
    >
      <div ref={change}>
        <Poster as="h2" lines={[title]} cap={0.112} />
        {(note || eligible !== undefined) && (
          <p>
            {note && <span>{note}</span>}
            {typeof eligible === "number" && (
              <span>
                {note && " · "}
                {eligible} eligible
              </span>
            )}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

function Review({ game }: { game: Game }) {
  const search = useSearch({ strict: false });
  return (
    <Link
      className={buttonClass({ variant: "secondary", size: "big", wide: true })}
      {...gameLink(search, game.guildId, game, "lineup")}
    >
      {game.lineupEnabled === false ? "Replies" : "Review lineup"}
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
  const eligible = board?.candidates.goalie.filter(
    (who) => !who.off && !who.out,
  ).length;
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
        <SideLink
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          side={findSubSide(game.id, "goalie")}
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
          {live ? "View ask" : findWho("goalie", null)}
        </SideLink>
      )}
    </Decision>
  );
}

/** The window can close while the captain is reviewing an ask. Keep the sheet
 * open to show its outcome, and only offer a move from an actual unplaced seat. */
export function GameChanges({
  props,
  strip = false,
}: {
  props: ScreenProps;
  strip?: boolean;
}) {
  const { game, guild, online, ops, conflicts, send } = props;
  const { beforeStart, lineupOpen } = props.time;
  const [asking, setAsking] = useState(false);
  const open = openGoal(game);
  const goalie = game.alerts.find((a) => a.kind === "goalie-out");
  const placements = placementChanges(game);
  const needsGoalie = goalieMissing(game);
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
    <StripContext value={strip}>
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
                    size="big"
                    wide
                    disabled={blocked}
                    aria-label={`Place in goal, ${sub.name}`}
                    onClick={() => {
                      if (serverNowMs(game.serverClock) < game.startsAt * 1000)
                        void send(moveOp(game, from, open.slot));
                    }}
                  >
                    Place in goal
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
            <Task
              title={findWho("goalie", null)}
              paint="trouble"
              onClose={() => setAsking(false)}
            >
              <Pending />
            </Task>
          }
        >
          <FindSubPanel
            onClose={() => setAsking(false)}
            guild={guild}
            team={game.teamId}
            dress={game.team ?? undefined}
            gameId={game.id}
            lineupEnabled={game.lineupEnabled}
            startsAt={game.startsAt}
            serverClock={game.serverClock}
            kind="goalie"
            position={null}
          />
        </Suspense>
      )}
    </StripContext>
  );
}
