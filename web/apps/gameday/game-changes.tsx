import { Link } from "@tanstack/react-router";
import { findWho, NO_GOALIE } from "../../../src/copy";
import { slotKind, slotTitle } from "../../../src/team/lineup-slots";
import { scopedSearch } from "../../workspace";
import { useNow } from "./hero";
import type { Game } from "./ops";
import { Alert } from "./parts";
import { askingNow, askWindow } from "./sub-parts";
import { useSubsRead } from "./sub-queue";

type ChangeGame = Pick<
  Game,
  | "id"
  | "teamId"
  | "startsAt"
  | "timeZone"
  | "status"
  | "roster"
  | "alerts"
  | "people"
  | "answers"
>;

/** A person saying yes and a captain publishing their place are separate decisions. */
export function placementChanges(
  game: Pick<ChangeGame, "roster" | "answers" | "people">,
) {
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
        (s) => s.personId === personId && s.slot === slot,
      );
    return unplaced || staged ? [{ kind: sub.kind, name, slot, unplaced }] : [];
  });
}

/** Only a vacant goal needs to poll the list of candidates and current turns. */
function GoalieChange({
  game,
  guild,
  name,
}: {
  game: ChangeGame;
  guild: string;
  name?: string;
}) {
  const { data, error } = useSubsRead(guild, game.teamId, game.id);
  const now = Math.floor(useNow(1000) / 1000);
  const window = askWindow(
    data?.game?.startsAt ?? game.startsAt,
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
      <LineupChange
        game={game}
        guild={guild}
        title={`${winner.name} accepted`}
      />
    );
  const availability = board?.candidates.goalie.filter(
    (who) => !who.off,
  ).length;
  const title = name ? `Goalie out · ${name}` : NO_GOALIE;
  if (window.closed)
    return (
      <LineupChange
        game={game}
        guild={guild}
        title={title}
        note={window.left}
      />
    );
  return (
    <Alert
      title={title}
      note={[
        live
          ? askingNow(live, window.stops, game.timeZone, now)
          : availability === undefined
            ? null
            : `${availability} available`,
        window.left,
      ]
        .filter(Boolean)
        .join(" · ")}
      action={
        <Link
          className="button button--primary"
          to="/apps/gameday/team/$view"
          params={{ view: "find-sub" }}
          search={scopedSearch({}, guild, {
            team: game.teamId,
            game: game.id,
            kind: "goalie",
          })}
        >
          {live ? "View ask" : findWho("goalie", null)}
        </Link>
      }
    />
  );
}

function LineupChange({
  game,
  guild,
  title,
  note,
}: {
  game: ChangeGame;
  guild: string;
  title: string;
  note?: string;
}) {
  return (
    <Alert
      title={title}
      note={note}
      action={
        <Link
          className="button button--secondary"
          to="/apps/gameday/$gameId"
          params={{ gameId: game.id }}
          search={scopedSearch({}, guild, { team: game.teamId, tab: "lineup" })}
        >
          Review lineup
        </Link>
      }
    />
  );
}

/** These need attention before puck drop, even when Roll call was the first step opened. */
export function GameChanges({
  game,
  guild,
}: {
  game: ChangeGame;
  guild: string;
}) {
  const now = useNow();
  if (game.status !== "scheduled" || now >= game.startsAt * 1000) return null;
  const slots = game.roster?.slots ?? [];
  const open = slots.find((s) => slotKind(s.slot) === "goal" && !s.personId);
  const goalie = game.alerts.find((a) => a.kind === "goalie-out");
  const placements = placementChanges(game);
  const needsGoalie =
    (open || goalie) && !placements.some((sub) => sub.kind === "goalie");
  const previous = open?.vacatedBy ?? goalie?.personId;
  const scratches = game.alerts.filter(
    (a) => a.kind === "late-out" && !a.slot?.startsWith("G"),
  );
  if (!needsGoalie && !scratches.length && !placements.length) return null;
  const name = (personId?: string | null) =>
    game.people.find((person) => person.id === personId)?.name;
  return (
    <div className="alert-list" aria-live="polite">
      {needsGoalie && (
        <GoalieChange game={game} guild={guild} name={name(previous)} />
      )}
      {(scratches.length > 0 || placements.length > 0) && (
        <LineupChange
          game={game}
          guild={guild}
          title={[
            ...placements.map(
              (sub) =>
                `${sub.name} accepted · ${sub.unplaced || !sub.slot ? "Not placed" : slotTitle(sub.slot)}`,
            ),
            ...scratches.map((a) =>
              ["Late out", name(a.personId)].filter(Boolean).join(" · "),
            ),
          ].join(", ")}
          note={
            placements.some((sub) => !sub.unplaced)
              ? "Lineup update needed"
              : undefined
          }
        />
      )}
    </div>
  );
}
