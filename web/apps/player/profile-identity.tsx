import { Link } from "@tanstack/react-router";
import { Check, ChevronDown, Pencil, Settings } from "lucide-react";
import { useRef, useState } from "react";
import { MY_PROFILE, POSITION_NAMES } from "../../../src/copy";
import { Crest, clubCrest, LineDiagram } from "../../brand";
import { GameFigures, skaterLine } from "../../brand/game-figures";
import { HockeySweater } from "../../entry-sweater";
import { playerPaths } from "../../routes";
import { Button, Modal, Sheet } from "../../ui";
import { useWorkspace } from "../../workspace";
import { BlockButton } from "../people-blocks";
import type {
  MyTeam,
  PlayerMe,
  PlayerProfile,
  PlayerTeam,
  Read,
  StatsLine,
} from "./api";
import {
  playerSearch,
  plural,
  profileTeams,
  roleName,
  useTabletUp,
} from "./shared";

/** The route determines whose record this is. Extra fields can never grant personal actions. */
export type ProfileTarget =
  | { mine: true; person: Read<PlayerMe>; onEdit: () => void }
  | { mine: false; person: PlayerProfile; onEdit?: never };
type Person = PlayerMe | PlayerProfile;
type Club = PlayerTeam & Partial<MyTeam>;

const total = (lines: StatsLine[]): StatsLine => {
  const sum = (pick: (line: StatsLine) => number) =>
    lines.reduce((all, line) => all + pick(line), 0);
  const saves = sum((line) => line.saves);
  const shotsAgainst = sum((line) => line.shotsAgainst);
  return {
    games: sum((line) => line.games),
    goals: sum((line) => line.goals),
    assists: sum((line) => line.assists),
    points: sum((line) => line.points),
    goalieGames: sum((line) => line.goalieGames),
    saves,
    shotsAgainst,
    goalsAgainst: sum((line) => line.goalsAgainst),
    savePct:
      lines.length === 1
        ? (lines[0]?.savePct ?? null)
        : shotsAgainst
          ? (saves / shotsAgainst).toFixed(3).replace(/^0/, "")
          : null,
    shutouts: sum((line) => line.shutouts),
  };
};

export const played = (line: StatsLine) =>
  line.games > 0 || line.goalieGames > 0;
const inGoal = (person: Person, line: StatsLine) =>
  person.kind === "goalie" ||
  (person.kind === null &&
    line.goalieGames > 0 &&
    line.goalieGames >= line.games);

const compact = (person: Person, line: StatsLine) =>
  inGoal(person, line)
    ? `${line.goalieGames} in goal · ${line.savePct ?? "–"} · ${plural(line.shutouts, "shutout")}`
    : `${plural(line.games, "game")} · ${plural(line.goals, "goal")} · ${plural(line.assists, "assist")} · ${plural(line.points, "point")}`;

export function clubsOf({ mine, person }: ProfileTarget): Club[] {
  const clubs: Club[] = mine
    ? profileTeams(person)
    : person.teams.map(({ id, name }) => ({ id, name }));
  // A former team can still have a line in this season, without a current jersey.
  const listed = new Map(clubs.map((team) => [team.id, team]));
  if (!person.personId) return [...listed.values()];
  for (const { teamId, teamName } of person.stats) {
    if (!listed.has(teamId)) listed.set(teamId, { id: teamId, name: teamName });
  }
  return [...listed.values()];
}

function Jersey({
  name,
  number,
  team,
}: {
  name: string;
  number?: string;
  team?: Club;
}) {
  const { guild } = useWorkspace();
  return (
    <figure className="profile-jersey">
      <HockeySweater
        app="player"
        guild={guild}
        identity={number ? { name, number } : undefined}
      />
      <figcaption className={team ? undefined : "sr-only"}>
        {team && (
          <>
            <Crest team={clubCrest(team)} size={22} decorative />
            <b>{team.name}</b>
          </>
        )}
        {number && <span className="sr-only"> Jersey {number}</span>}
      </figcaption>
    </figure>
  );
}

function TeamName({ team }: { team: Club }) {
  const role = roleName(team.role);
  return (
    <span className="profile-club">
      <Crest team={clubCrest(team)} size={22} decorative />
      <b>{team.name}</b>
      {role && <span>{role}</span>}
    </span>
  );
}

function statsFor(person: Person, team?: Club) {
  if (!person.personId) return null;
  const lines = person.stats
    .filter((entry) => !team || entry.teamId === team.id)
    .map((entry) => entry.line)
    .filter(played);
  return lines.length ? total(lines) : null;
}

function TeamPicker({
  mine,
  person,
  clubs,
  selected,
  choose,
  close,
}: {
  mine: boolean;
  person: Person;
  clubs: Club[];
  selected?: Club;
  choose: (team?: Club) => void;
  close: () => void;
}) {
  const Dialog = useTabletUp() ? Modal : Sheet;
  return (
    <Dialog title={mine ? "Team & season" : "Season by team"} onClose={close}>
      <ul className="profile-team-choices">
        {[undefined, ...clubs].map((team) => {
          const line = statsFor(person, team);
          const current = selected?.id === team?.id;
          return (
            <li key={team?.id ?? "all"}>
              <Button
                variant="quiet"
                aria-pressed={current}
                onClick={() => choose(team)}
              >
                {mine && team && (
                  <Jersey name={person.name} number={team.numeral} />
                )}
                <span className="profile-choice-text">
                  {team ? <TeamName team={team} /> : <b>All teams</b>}
                  <span>{line ? compact(person, line) : "No stats yet."}</span>
                </span>
                {current && <Check aria-hidden size={18} />}
              </Button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

function Position({ person }: { person: Person }) {
  const goalie = person.kind === "goalie";
  const role = goalie
    ? POSITION_NAMES.G
    : person.positions
        .map((key, i) =>
          i ? POSITION_NAMES[key].toLowerCase() : POSITION_NAMES[key],
        )
        .join(", ") || (person.kind === "skater" ? "Skater" : "");
  if (!role) return null;
  return (
    <p className="profile-position">
      <LineDiagram position={goalie ? "G" : person.positions[0]} />
      <span>{role}</span>
    </p>
  );
}

function Stats({ person, line }: { person: Person; line: StatsLine }) {
  return (
    <GameFigures
      items={
        inGoal(person, line)
          ? [
              {
                label:
                  line.goalieGames === 1 ? "Game in goal" : "Games in goal",
                value: line.goalieGames,
              },
              { label: "Save %", value: line.savePct ?? "–" },
              {
                label: line.shutouts === 1 ? "Shutout" : "Shutouts",
                value: line.shutouts,
              },
            ]
          : [
              { label: line.games === 1 ? "Game" : "Games", value: line.games },
              ...skaterLine(line.goals, line.assists, line.points),
            ]
      }
    />
  );
}

export function ProfileIdentity({
  person,
  mine,
  clubs,
  onEdit,
}: ProfileTarget & { clubs: Club[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const { guild } = useWorkspace();
  const [teamId, setTeamId] = useState<string>();
  const [picking, setPicking] = useState(false);
  const self = mine ? person : null;
  const multiple = clubs.length > 1;
  const chosen = multiple
    ? clubs.find((team) => team.id === teamId)
    : undefined;
  const team = multiple ? chosen : clubs[0];
  const number = !person.personId
    ? undefined
    : !self
      ? person.numeral
      : (team?.numeral ?? (multiple ? undefined : person.numeral));
  const name = person.name || self?.registration.name || MY_PROFILE;
  const pair = self?.personId && clubs.length === 2 && !chosen;
  const line = statsFor(person, chosen);
  const customTeam =
    self?.registration.customTeam ||
    self?.registration.teams.find(
      (team) => team.id === self.registration.teamId,
    )?.name;
  const pending =
    self &&
    (self.leagueSuggestions.length ||
      self.accessAsks.some((ask) => !ask.asked) ||
      self.discipline?.suspensions.some(
        (row) => row.appealable && !row.appealSentOn,
      ));
  const picker = multiple ? (
    <Button
      variant="quiet"
      ref={trigger}
      className="profile-scope"
      aria-haspopup="dialog"
      onClick={() => setPicking(true)}
    >
      {chosen ? <TeamName team={chosen} /> : "All teams"}
      <ChevronDown size={16} aria-hidden />
    </Button>
  ) : null;
  return (
    <header className="profile-band">
      <div className="profile-width">
        <div className="profile-lead">
          <div className="profile-head">
            {pair ? (
              <div className="profile-pair">
                {clubs.map((team) => (
                  <Jersey
                    key={team.id}
                    name={name}
                    number={team.numeral}
                    team={team}
                  />
                ))}
              </div>
            ) : (
              <Jersey name={name} number={number} />
            )}
            <div className="profile-name">
              <h1>{name}</h1>
              {self && !self.registered ? (
                <p>You’re not registered yet.</p>
              ) : null}
              {multiple ? (
                self ? (
                  picker
                ) : (
                  <b>{plural(clubs.length, "shared team")}</b>
                )
              ) : team ? (
                <TeamName team={team} />
              ) : customTeam ? (
                <b>{customTeam}</b>
              ) : null}
              {person.personId && <Position person={person} />}
            </div>
            {self && onEdit && (
              <div className="profile-actions">
                {self.registered ? (
                  <Button
                    variant={pending ? "ink" : "primary"}
                    onClick={onEdit}
                  >
                    <Pencil aria-hidden size={16} />
                    Edit
                  </Button>
                ) : (
                  <Button
                    data-tour="player-register"
                    variant="primary"
                    onClick={onEdit}
                  >
                    Register
                  </Button>
                )}
                {self.personId && (
                  <Link
                    data-tour={self.prefs ? "player-settings-link" : undefined}
                    to={playerPaths.settings}
                    search={playerSearch(guild)}
                    className="button button--secondary profile-settings"
                  >
                    <Settings aria-hidden size={16} />
                    Settings
                  </Link>
                )}
              </div>
            )}
            {!mine && person.canMessage && clubs[0] && (
              <div className="profile-actions">
                <BlockButton
                  guild={guild}
                  name={person.name}
                  target={{
                    source: "player",
                    person: person.personId,
                    team: clubs[0].id,
                  }}
                />
              </div>
            )}
          </div>
          {line ||
          chosen ||
          (!self && multiple) ||
          (self?.registered && person.lastGames.length > 0) ? (
            <section className="profile-season" aria-label="Season">
              <div className="profile-section-head">
                <h2>Season</h2>
                {!self && picker}
              </div>
              {line ? (
                <Stats person={person} line={line} />
              ) : (
                <div className="profile-blank">
                  <p>
                    {chosen
                      ? `No stats for ${chosen.name} yet.`
                      : "No stats yet."}
                  </p>
                  {chosen ? (
                    <Button
                      onClick={() => {
                        setTeamId(undefined);
                        trigger.current?.focus();
                      }}
                    >
                      Show all teams
                    </Button>
                  ) : (
                    self && (
                      <Link
                        to={playerPaths.games}
                        search={playerSearch(guild)}
                        className="button button--secondary"
                      >
                        Upcoming games
                      </Link>
                    )
                  )}
                </div>
              )}
            </section>
          ) : null}
        </div>
      </div>
      {picking && multiple && (
        <TeamPicker
          mine={mine}
          person={person}
          clubs={clubs}
          selected={chosen}
          close={() => setPicking(false)}
          choose={(team) => {
            setTeamId(team?.id);
            setPicking(false);
          }}
        />
      )}
    </header>
  );
}
