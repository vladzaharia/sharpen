import { Trophy } from "lucide-react";
import { onIce, slotKind, slotTitle } from "../../../src/team/lineup-slots";
import { Crest, gameStage, rinkPositionForSlot } from "../../brand";
import { GameFigures, goalieLine, skaterLine } from "../../brand/game-figures";
import { GoalTimeline } from "../../brand/goal-timeline";
import {
  PublishedLineup,
  type PublishedSlot,
} from "../../brand/published-lineup";
import { rinkPositionName } from "../../brand/rink";
import { plural } from "../../team/format";
import { Badge } from "../../ui";
import { CalendarTime } from "../calendar/row";
import { PhoneButton } from "../device/phone";
import { HoneFooter } from "../hone/entry";
import { useRollRows } from "./attendance";
import { DutiesPanel } from "./duties";
import { GameFrame, type ScreenProps } from "./frame";
import { GameChanges } from "./game-changes";
import { GameExtras } from "./game-extras";
import { heroMatchup } from "./hero";
import { effectiveLineup } from "./lineup-model";
import {
  effectiveMvp,
  type Game,
  gameTeam,
  MARK_BADGE,
  type Mark,
} from "./ops";
import { PlayerRow, PlayersIn } from "./parts";

type Spot = { slot: string; personId: string | null };

/** A move under review changes the working rink, never the published places.
 * A withdrawn player no longer holds a seat on an upcoming game. */
function announced(props: ScreenProps) {
  const { game, ops } = props;
  const { roster, information } = game;
  const published = roster?.state === "published" && roster.published;
  if (!published)
    return effectiveLineup(game, ops).groups.flatMap((g) => g.rows);
  const seated =
    game.status === "scheduled" && information && new Set(information.seated);
  return [
    ...published.slots.map(
      ({ slot, personId }): Spot => ({
        slot,
        personId: seated && !seated.has(personId) ? null : personId,
      }),
    ),
    ...(published.open ?? []).map((slot): Spot => ({ slot, personId: null })),
  ];
}

function position(slot: string) {
  const spot = rinkPositionForSlot(slot);
  return spot && spot !== "G"
    ? `${slotTitle(slot)} · ${rinkPositionName(spot)}`
    : slotTitle(slot);
}

function Formation({
  props,
  places,
  after,
}: {
  props: ScreenProps;
  places: Spot[];
  after: boolean;
}) {
  const { game } = props;
  const { roster } = game;
  const players = new Map(game.people.map((person) => [person.id, person]));
  const answers = new Map(
    game.answers.map((answer) => [answer.personId, answer]),
  );
  const slots = places.flatMap(({ slot, personId }): PublishedSlot[] => {
    if (!onIce(slot)) return [];
    if (!personId) return [{ slot, name: null }];
    const player = players.get(personId);
    const answer = answers.get(personId);
    return [
      {
        slot,
        name: player?.name || "Player",
        number: player?.number,
        mine: Boolean(
          player?.discordId && player.discordId === game.viewer.discordId,
        ),
        runningLate: !after && Boolean(answer?.runningLateAt),
        lateMinutes: !after ? answer?.runningLateMinutes : null,
      },
    ];
  });
  const other = places.flatMap(({ slot, personId }) => {
    const player = personId && players.get(personId);
    return player && !onIce(slot) ? [{ player, slot }] : [];
  });
  const skaters = slots.filter(
    (row) => row.name && slotKind(row.slot) !== "goal",
  ).length;
  if (game.lineupEnabled === false && after) return null;
  const title =
    game.lineupEnabled === false
      ? "Who’s in"
      : !roster
        ? after || game.status === "cancelled" || game.status === "postponed"
          ? "No lineup"
          : "No lineup yet"
        : roster.state === "draft"
          ? "Draft lineup"
          : roster.published
            ? "Published lineup"
            : "Lineup";
  return (
    <section className="gd-formation" aria-labelledby="formation-title">
      <header className="gd-title">
        <h2 id="formation-title">{title}</h2>
        {roster && <span>{plural(skaters, "skater")}</span>}
      </header>
      {roster?.staged ? (
        <Badge tone="warning">
          {plural(roster.staged, "unpublished change")}
        </Badge>
      ) : null}
      <PublishedLineup slots={slots} />
      {!roster && !after && <PlayersIn game={game} />}
      {other.length > 0 && (
        <ul className="gd-info-list">
          {other.map(({ player, slot }) => (
            <PlayerRow
              key={slot}
              name={player.name}
              number={player.number}
              detail={slotTitle(slot)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function OpponentLeaders({ game }: { game: Game }) {
  if (!game.watch.length) return null;
  const name = String(game.opponent || "Opponent");
  return (
    <section className="gd-scout">
      <h2>
        {name} leaders{" "}
        <Crest
          team={{
            name,
            logoUrl: game.opponentLogo,
            colour: game.opponentColor,
          }}
          size={32}
          decorative
        />
      </h2>
      <table aria-label={`${name} leaders`}>
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col" aria-label="Games played">
              GP
            </th>
            <th scope="col" aria-label="Goals">
              G
            </th>
            <th scope="col" aria-label="Assists">
              A
            </th>
            <th scope="col" aria-label="Points">
              PTS
            </th>
          </tr>
        </thead>
        <tbody>
          {game.watch.map((player) => (
            <tr key={player.name}>
              <th scope="row">{player.name}</th>
              <td>{player.games}</td>
              <td>{player.goals}</td>
              <td>{player.assists}</td>
              <td>{player.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function AttendanceSummary({
  props,
  places,
  after,
}: {
  props: ScreenProps;
  places: Spot[];
  after: boolean;
}) {
  const { game } = props;
  const { information, rollCall } = game;
  const { ids, lineup, statusOf } = useRollRows(props);
  const count = (status: Mark) =>
    ids.filter((id) => statusOf(id) === status).length;
  const stats: [string, number][] = after
    ? [
        ["Here", count("here")],
        ["Late", count("late")],
        ["No-show", count("no_show")],
        ["Unmarked", count(null)],
      ]
    : information
      ? [
          ["In", information.seated.length],
          ["Maybe", information.maybe],
          ["Out", information.out],
          ["Waitlist", information.waitlist],
        ]
      : [];
  if (after && count("excused")) stats.push(["Excused", count("excused")]);
  if (!stats.length) return null;
  const exceptions = after
    ? lineup
        .flatMap((group) => group.rows)
        .flatMap(({ person }) => {
          const status = statusOf(person.id);
          if (!status || status === "here") return [];
          const [label, tone] = MARK_BADGE[status];
          const spot = places.find((place) => place.personId === person.id);
          return [
            <PlayerRow
              key={person.id}
              name={person.name}
              number={person.number}
              detail={spot && position(spot.slot)}
              trailing={<Badge tone={tone}>{label}</Badge>}
            />,
          ];
        })
    : [];
  return (
    <section
      className="gd-info-attendance"
      aria-labelledby="attendance-summary"
    >
      <header className="gd-title">
        <h2 id="attendance-summary">Attendance</h2>
        {rollCall.at ? (
          <span>
            {rollCall.by ? `Confirmed by ${rollCall.by}` : "Confirmed"}
          </span>
        ) : !after && ids.length > 0 ? (
          <span>{count("here")} here</span>
        ) : null}
      </header>
      <GameFigures items={stats.map(([label, value]) => ({ label, value }))} />
      {!after && information?.noReply ? (
        <span className="gd-more">{information.noReply} no reply</span>
      ) : null}
      {exceptions.length > 0 && <ul className="gd-info-list">{exceptions}</ul>}
    </section>
  );
}

function Recap({ props, places }: { props: ScreenProps; places: Spot[] }) {
  const { game, ops } = props;
  const mvp = effectiveMvp(game, ops);
  const line = game.myLine;
  const spot = mvp && places.find(({ personId }) => personId === mvp.id);
  return (
    <>
      {mvp && (
        <section>
          <h2>Game recap</h2>
          <div className="gd-mvp">
            <Trophy size={24} aria-hidden />
            <ul className="gd-info-list">
              <PlayerRow
                name={mvp.name}
                number={mvp.number}
                detail={spot ? `${position(spot.slot)} · MVP` : "MVP"}
              />
            </ul>
          </div>
        </section>
      )}
      {line && (
        <section>
          <h2>Your game</h2>
          <GameFigures
            items={
              line.goalie
                ? goalieLine(line.saves, null, line.goalsAgainst)
                : skaterLine(line.goals, line.assists, line.points, line.pim)
            }
          />
        </section>
      )}
      <GoalTimeline team={game.team?.name ?? ""} goals={game.goalRows} />
    </>
  );
}

export function GameInformation(props: ScreenProps) {
  const { game, guild, time } = props;
  const stage = gameStage({
    ...heroMatchup(game),
    startsAt: game.startsAt,
    endsAt: game.endsAt,
    timeZone: game.timeZone,
    now: time.nowMs / 1000,
    practice: game.kind === "practice",
  });
  const after = stage === "final" || stage === "forfeit" || stage === "ended";
  const calledOff = stage === "cancelled" || stage === "postponed";
  const places = announced(props);
  const formation = <Formation props={props} places={places} after={after} />;
  const attendance = !calledOff && (
    <AttendanceSummary props={props} places={places} after={after} />
  );
  const facts = (
    <>
      <PhoneButton game={game} returning={after} />
      {typeof game.note === "string" && game.note.trim() && (
        <section className="gd-game-note">
          <h2>Game note</h2>
          <p>{game.note}</p>
        </section>
      )}
      {time.beforeStart && <OpponentLeaders game={game} />}
      {!calledOff && (
        <DutiesPanel
          guild={guild}
          team={game.teamId}
          gameId={game.id}
          count={game.information?.duties ?? 0}
          beforeStart={time.beforeStart}
          people={game.people}
        />
      )}
      {game.cardUrl && (
        <a
          className="gd-card-link"
          href={game.cardUrl}
          target="_blank"
          rel="noreferrer"
        >
          Open in Discord
        </a>
      )}
    </>
  );
  return (
    <GameFrame
      props={props}
      information
      priority={
        <>
          <CalendarTime
            startsAt={game.startsAt}
            endsAt={game.endsAt}
            timeZone={game.timeZone}
            visitorOnly
            className="gd-visit-clock"
          />
          <GameChanges props={props} />
          <GameExtras props={props} />
          {!calledOff && gameTeam(game)?.hone === "plus" && (
            <HoneFooter staff team={game.teamId} game={game.id} />
          )}
        </>
      }
    >
      <div className="gd-frame gd-information" data-aside="">
        <div className="gd-main">
          {after ? (
            <>
              <Recap props={props} places={places} />
              {attendance}
              {game.penalties && (
                <div className="gd-info-penalties">
                  Penalties <span>{game.penalties.rows.length || "None"}</span>
                </div>
              )}
            </>
          ) : (
            formation
          )}
        </div>
        <div className="gd-aside">
          {after && formation}
          {facts}
          {!after && attendance}
        </div>
      </div>
    </GameFrame>
  );
}
