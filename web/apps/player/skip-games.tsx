import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  DateField,
  Form,
  Refusal,
} from "../../../packages/ui/src";
import { matchupName, OPPONENT_FALLBACK } from "../../../src/copy";
import { Crest, clubCrest } from "../../brand";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import type { PlayerGameRow, PlayerTeam, SkipGame } from "./api";
import { ALL_TEAMS } from "./preferred-team";
import {
  clock,
  dateShort,
  dayKey,
  dayNumber,
  monthName,
  opponentTeam,
  plural,
  useWrite,
  weekday,
} from "./shared";
import styles from "./skip-games.css?url";

/** The games of some dates that a player will not be at, skipped in one go. */
export function SkipGames({
  games,
  rows,
  teams,
  team,
  onClose,
}: {
  games: SkipGame[];
  /** The games of the list, which know the opponents' crests. */
  rows: PlayerGameRow[];
  teams: PlayerTeam[];
  team: string;
  onClose: () => void;
}) {
  const { busy, write, reload } = useWrite();
  const [range, setRange] = useState({ from: "", to: "" });
  const [checked, setChecked] = useState<string[]>([]);
  const [failed, setFailed] = useState<{
    message: string;
    status?: number;
  } | null>(null);
  const [asking, setAsking] = useState<SkipGame[] | null>(null);
  const candidates = games.filter(
    (game) => team === ALL_TEAMS.id || game.teamId === team,
  );
  const several = new Set(candidates.map(({ teamId }) => teamId)).size > 1;
  const within = ({ from, to }: typeof range) =>
    candidates.filter((game) => {
      const date = dayKey(game.startsAt, game.timeZone);
      return (!from || date >= from) && (!to || date <= to);
    });
  const dates = (next: typeof range) => {
    setRange(next);
    setChecked(next.from && next.to ? within(next).map((game) => game.id) : []);
  };
  const shown = within(range);
  const selected = shown.filter((game) => checked.includes(game.id));
  const submit = async (chosen: SkipGame[], confirmed = false) => {
    if (!chosen.length || busy !== null) return;
    if (!confirmed && chosen.some((game) => game.published)) {
      setAsking(chosen);
      return;
    }
    setFailed(null);
    const outcome = await write(
      "skip",
      "skip-games",
      {
        gameIds: chosen.map((game) => game.id),
        ...(team === ALL_TEAMS.id ? {} : { teamId: team }),
        ...(range.from && range.to ? range : {}),
        expected: chosen.map(({ version, startsAt, published }) => ({
          version,
          startsAt,
          published,
        })),
        ...(confirmed ? { confirmed: true } : {}),
      },
      { waitForRead: true, inlineFailure: true },
    );
    if (!outcome.ok && outcome.kind === "failed") {
      setAsking(null);
      setFailed(outcome);
    }
    if (outcome.ok) {
      outcome.notify(`Skipped ${plural(outcome.data.skipped, "game")}`);
      onClose();
    } else if (outcome.kind === "changed" || outcome.kind === "confirm") {
      setAsking(null);
      setChecked([]);
      if (outcome.kind === "confirm") await reload();
    }
  };
  const when = (game: SkipGame) =>
    `${dateShort(game.startsAt, game.timeZone)}, ${clock(game.startsAt, game.timeZone)}`;
  if (asking) {
    const published = asking.filter((game) => game.published);
    return (
      <ConfirmDialog
        title={
          published.length === 1
            ? "Drop out of the lineup?"
            : `Drop out of ${published.length} lineups?`
        }
        confirm={`Skip ${plural(asking.length, "game")}`}
        tone="danger"
        busy={busy !== null}
        onClose={() => setAsking(null)}
        onConfirm={() => void submit(asking, true)}
      >
        {published.map((game) => (
          <p key={game.id}>
            {matchupName(game.teamName, game)}, {when(game)}
          </p>
        ))}
      </ConfirmDialog>
    );
  }
  const on = selected.filter((game) => !game.away).length;
  return (
    <Task
      title="Skip games"
      onClose={onClose}
      busy={busy !== null}
      footer={
        <>
          {failed && <Refusal error={failed}>{failed.message}</Refusal>}
          <Button
            type="submit"
            form="player-skip"
            variant="primary"
            size="big"
            wide
            disabled={busy !== null || !on}
          >
            {on ? `Skip ${plural(on, "game")}` : "Skip games"}
          </Button>
        </>
      }
    >
      <Styles href={styles} />
      <Form
        id="player-skip"
        className="stride-skip-games"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(selected.filter((game) => !game.away));
        }}
      >
        <div className="stride-skip-games__dates">
          <DateField
            label="From"
            required={!!range.to}
            max={range.to || undefined}
            value={range.from}
            disabled={busy !== null}
            onValueChange={(from) => dates({ ...range, from })}
          />
          <DateField
            label="To"
            required={!!range.from}
            min={range.from || undefined}
            value={range.to}
            disabled={busy !== null}
            onValueChange={(to) => dates({ ...range, to })}
          />
        </div>
        {shown.length ? (
          <fieldset
            className="stride-skip-games__games"
            disabled={busy !== null}
          >
            <legend className="sr-only">Games</legend>
            {shown.map((game) => {
              const practice = game.kind === "practice";
              const row = rows.find(({ id }) => id === game.id);
              const opponent = game.opponent.trim() || OPPONENT_FALLBACK;
              const club = teams.find(({ id }) => id === game.teamId);
              return (
                <label key={game.id} data-away={game.away || undefined}>
                  <time dateTime={dayKey(game.startsAt, game.timeZone)}>
                    {dayNumber(game.startsAt, game.timeZone)}
                    <small>
                      {weekday(game.startsAt, game.timeZone)}{" "}
                      {monthName(game.startsAt, game.timeZone)}
                    </small>
                  </time>
                  <Crest
                    team={
                      practice
                        ? clubCrest(club ?? { name: game.teamName })
                        : row
                          ? opponentTeam(row)
                          : { name: opponent }
                    }
                    size={32}
                    decorative
                  />
                  <span>
                    <b>
                      {practice ? matchupName(game.teamName, game) : opponent}
                    </b>
                    <small>
                      {clock(game.startsAt, game.timeZone)}
                      {several && !practice ? `, ${game.teamName}` : ""}
                      {game.away
                        ? ", already skipped"
                        : game.published
                          ? ", in the lineup"
                          : ""}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    value={game.id}
                    disabled={game.away}
                    checked={game.away || checked.includes(game.id)}
                    onChange={(event) =>
                      setChecked(
                        event.target.checked
                          ? [...checked, game.id]
                          : checked.filter((id) => id !== game.id),
                      )
                    }
                  />
                </label>
              );
            })}
          </fieldset>
        ) : (
          <p className="stride-skip-games__none">No games in these dates</p>
        )}
      </Form>
    </Task>
  );
}
