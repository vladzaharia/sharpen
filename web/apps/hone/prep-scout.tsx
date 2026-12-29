import { Binoculars, ListPlus, Swords } from "lucide-react";
import {
  Action,
  Button,
  Chips,
  ListRow,
  RowList,
  Strip,
} from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { ALL_DATES } from "../../../src/copy";
import { recordingDates } from "../../../src/team/coaching/practice-reads";
import { habitKey } from "../../../src/team/coaching/rating-types";
import {
  count,
  type DateRow,
  directGames,
  forGame,
  gameDates,
} from "../../../src/team/coaching/reads";
import type { Metric } from "../../../src/team/coaching/topics";
import { useTop } from "../../shell/stage";
import { dayLabel, stamp } from "../../team/format";
import { HowTheyPlay } from "./how-they-play";
import { Row, Rows } from "./one/row";
import { After, Prep } from "./prep";
import { Board, Jobs, Seen } from "./prep-board";
import {
  Bare,
  habitsOf,
  idOf,
  opponentOf,
  Part,
  Strengths,
} from "./prep-place";
import { Nothing } from "./prep-rink";
import { Ticks } from "./prep-ticks";
import { chosen, firstOpponent, jobs, type Read, result } from "./prep-words";
import { workOn } from "./prep-work";
import { Rated } from "./rated";
import { Control } from "./review/control";
import {
  clubs,
  matchup,
  meetings,
  type Surface,
  scout,
  shownSkating,
  strengthOf,
} from "./review/model";
import { GamePicker } from "./review/personal";
import { tendencies } from "./review/report-model";

/** The way on from a report that is gone. */
export const Reports = ({ surface }: { surface: Surface }) => (
  <Button
    variant="primary"
    size="big"
    onClick={() => surface.open({ name: "scouting" })}
  >
    Scouting
  </Button>
);

/** The next opponent's report, or that of the one who was met last. */
export function Scouting({ surface }: { surface: Surface }) {
  const id = firstOpponent(
    surface.data,
    clubs(surface.data).map((s) => s.id),
  );
  if (!id)
    return (
      <Bare
        surface={surface}
        tab="brief"
        id={surface.data.next ? idOf(surface.data.next) : undefined}
        lines={["No scouting", "reports yet"]}
      >
        <ScoutGames visit={surface.visit} />
      </Bare>
    );
  return <Brief surface={surface} id={id} />;
}

/** The same way as the one large button of an empty page. */
export const ScoutGames = ({ visit }: Pick<Surface, "visit">) =>
  visit && (
    <Button
      variant="primary"
      size="big"
      onClick={() => visit({ page: "video", detail: "scouting" })}
    >
      Scout games
    </Button>
  );

/** The sign that leads to the games one asks to have scouted. */
export const scoutGames = ({ visit }: Surface) =>
  visit && (
    <Action
      sign={<Binoculars />}
      onClick={() => visit({ page: "video", detail: "scouting" })}
    >
      Scout games
    </Action>
  );

/** One club in short: the first thing to know, and what to say about it. */
export function Brief({ surface, id }: { surface: Surface; id: string }) {
  const { data, open, select } = surface;
  const side = scout(data, id);
  // The next opponent has the calls of the game, ours among them.
  if (data.next && opponentOf(data.next) === id)
    return <Prep surface={surface} phase={0} />;
  if (!side) return <Opponent surface={surface} id={id} />;
  const items = tendencies(side).map(
    (finding): Read => ({ finding, subject: { kind: "scout", id } }),
  );
  const [read] = items;
  const games = gameDates(side.findings);
  return (
    <Board
      surface={surface}
      paint="snow"
      name="Scouting"
      items={items}
      choose={(key) => select({ name: "opponent", id, key })}
      counted
      empty={["No clips yet"]}
      actions={
        <>
          {read && <Plan surface={surface} read={read} />}
          {scoutGames(surface)}
        </>
      }
      place={{
        tab: "brief",
        id,
        aside: (
          <>
            {read && (
              <Part name="Bench cues">
                <Jobs jobs={jobs(data, [], items, read)} />
              </Part>
            )}
            {games.length > 0 && (
              <Part name="Games">
                <Rows label="Games" plain small>
                  {games.map((g) => (
                    <Row
                      key={g.id}
                      item={g.id}
                      name={
                        g.title === data.name ? "Against us" : `vs ${g.title}`
                      }
                      end={dayLabel(g.at, Date.now() / 1000, data.timeZone)}
                      onOpen={() => open({ name: "meeting", game: g.id })}
                    />
                  ))}
                </Rows>
              </Part>
            )}
            <After surface={surface} />
          </>
        ),
      }}
    />
  );
}

/** Puts the drill of a habit into the plan of the next practice. */
function Plan({ surface, read }: { surface: Surface; read: Read }) {
  const job = workOn(surface, read);
  return (
    job && (
      <Action sign={<ListPlus />} disabled={job.disabled} onClick={job.press}>
        {job.words}
      </Action>
    )
  );
}

export function Opponent({
  surface,
  id,
  game,
  selected,
  lead,
  habits,
}: {
  surface: Surface;
  id: string;
  game?: string;
  selected?: Metric | null;
  lead?: Metric;
  habits?: boolean;
}) {
  const { data, open, select } = surface;
  const side = scout(data, id);
  const theirs = strengthOf(data, id);
  const alone = !side && clubs(data).find((s) => s.id === id);
  const at = { surface, tab: "habits", id } as const;
  if (alone)
    return (
      <Bare
        {...at}
        lines={["No clips yet"]}
        aside={
          <>
            {theirs && <Strengths block={theirs} />}
            <Recent surface={surface} />
          </>
        }
        below={
          <section {...paintProps("black")} className="hone-prep__list">
            <HowTheyPlay
              surface={surface}
              id={id}
              arrive={habits}
              action={
                surface.visit && (
                  <Button
                    variant="primary"
                    onClick={() =>
                      surface.visit?.({ page: "video", detail: "scouting" })
                    }
                  >
                    Scout games
                  </Button>
                )
              }
            />
          </section>
        }
      />
    );
  if (!side)
    return (
      <Bare {...at} lines={["Scouting report", "unavailable"]}>
        <Reports surface={surface} />
      </Bare>
    );
  const dates = gameDates(side.findings);
  // Without a key the address is the short report of the club.
  const first = tendencies(side, game, lead)[0]?.key;
  const change = (to?: string) =>
    select({
      name: "opponent",
      id,
      game: to,
      key: selected ?? first,
      lead: selected ?? first,
    });
  const picks = (
    <Dates games={dates} game={game} change={change} zone={data.timeZone} />
  );
  // A game they played against us may have none of their habits on film.
  const met = matchup(data, id);
  const played = met && directGames(met).some((g) => g.id === game);
  if (game && !dates.some((d) => d.id === game))
    return (
      <Bare
        {...at}
        game={game}
        lines={played ? ["No clips", "in this game"] : ["Game", "unavailable"]}
        aside={played && <Part name="Habits">{picks}</Part>}
      >
        <Button variant="primary" size="big" onClick={() => change()}>
          {ALL_DATES}
        </Button>
      </Bare>
    );
  const findings = tendencies(side, game, lead);
  if (selected && !side.findings.some((f) => f.key === selected))
    return (
      <Bare {...at} lines={["Finding", "unavailable"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select(habitsOf(data, id, game))}
        >
          All habits
        </Button>
      </Bare>
    );
  if (selected && findings.length && !findings.some((f) => f.key === selected))
    return (
      <Bare
        {...at}
        game={game}
        lines={["No clips", "in this game"]}
        aside={<Part name="Habits">{picks}</Part>}
      >
        <Button variant="primary" size="big" onClick={() => change()}>
          {ALL_DATES}
        </Button>
      </Bare>
    );
  const items = findings.map(
    (finding): Read => ({ finding, game, subject: { kind: "scout", id } }),
  );
  const read = chosen(items, selected);
  return (
    <Board
      surface={surface}
      paint="snow"
      start="rink"
      name="Scouting"
      items={items}
      selected={selected}
      choose={(key) => select({ name: "opponent", id, game, key, lead })}
      label="Habits"
      empty={["No clips yet"]}
      seen={
        <>
          {/* First, so that nothing that comes later moves it. */}
          {!game && shownSkating(data, id) && (
            <section {...paintProps("black")} className="hone-prep__list">
              <HowTheyPlay surface={surface} id={id} arrive={habits} />
            </section>
          )}
          {read && (
            <Seen read={read} own={data.name} zone={data.timeZone}>
              <ByGame
                read={read}
                games={side.findings.find((f) => f.key === read.finding.key)}
                own={surface}
                open={(to) =>
                  open({
                    name: "opponent",
                    id,
                    game: to,
                    key: read.finding.key,
                  })
                }
              />
              <Rated kind="habit" subject={habitKey(id, read.finding.key)} />
            </Seen>
          )}
        </>
      }
      actions={
        <>
          {read && <Plan surface={surface} read={read} />}
          {scoutGames(surface)}
        </>
      }
      place={{
        tab: "habits",
        id,
        game,
        dates: picks,
        foot: (
          <>
            {!game && theirs && <Strengths block={theirs} />}
            <Recent surface={surface} />
          </>
        ),
      }}
    >
      {game && (
        <Part name="This game">
          <RowList label="This game">
            <ListRow
              name="Game review"
              meta={dayLabel(
                dates.find((d) => d.id === game)?.at ?? side.last,
                Date.now() / 1000,
                data.timeZone,
              )}
              open={
                <button
                  type="button"
                  onClick={() => open({ name: "meeting", game })}
                />
              }
            />
          </RowList>
        </Part>
      )}
    </Board>
  );
}

/** All games or one of them. More than three are a list. */
export function Dates({
  games,
  game,
  change,
  zone,
}: {
  games: DateRow[];
  game?: string;
  change(game?: string): void;
  zone?: string;
}) {
  if (games.length < 2 && !game) return null;
  if (games.length > 3)
    return (
      <GamePicker
        games={games}
        game={game}
        change={change}
        all={ALL_DATES}
        zone={zone}
      />
    );
  return (
    <Chips
      single
      label="Game"
      value={[game ?? ""]}
      options={[
        { value: "", label: ALL_DATES, count: games.length },
        ...games.map((g) => ({
          value: g.id,
          label: dayLabel(g.at, Date.now() / 1000, zone),
        })),
      ]}
      onChange={([id]) => change(id || undefined)}
    />
  );
}

function ByGame({
  read,
  games,
  own: { data },
  open,
}: {
  read: Read;
  games?: Read["finding"];
  own: Surface;
  open(game: string): void;
}) {
  const rows = (games ?? read.finding).games;
  const when = recordingDates(
    rows.map((g) => g.at),
    data.timeZone,
  );
  return (
    <RowList label="By game" cells={{ fact: true }}>
      {rows.map((g) => (
        <ListRow
          key={g.id}
          item={g.id}
          name={`${when(g.at)}, ${g.title === data.name ? "against us" : `vs ${g.title}`}`}
          meta={[
            g.seen > 0 ? "" : "No clips yet",
            g.id === data.last?.id && data.last.score
              ? result(data.last.score)
              : "",
          ]
            .filter(Boolean)
            .join(", ")}
          fact={
            g.seen > 0 && (
              <>
                <Ticks hits={g.hits} seen={g.seen} /> {count(g)}
              </>
            )
          }
          open={
            <button
              type="button"
              aria-current={g.id === read.game || undefined}
              onClick={() => open(g.id)}
            />
          }
        />
      ))}
    </RowList>
  );
}

/** The games that were seen, whoever played in them. */
function Recent({ surface: { data, open } }: { surface: Surface }) {
  const recent = meetings(data.evidence?.scouts ?? []);
  // The game a report's figures are from, where no habit lists it.
  const read = (data.evidence?.skating ?? []).flatMap((s) =>
    s.state === "figures" &&
    !recent.some(
      (g) => g.at === s.game.at && g.sides.some((side) => side.id === s.id),
    )
      ? [s]
      : [],
  );
  const when = recordingDates(
    [...recent.map((g) => g.at), ...read.map((s) => s.game.at)],
    data.timeZone,
  );
  if (!recent.length && !read.length) return null;
  return (
    <Part name="Recent games">
      <RowList label="Recent games">
        {recent.map((g) => (
          <ListRow
            key={g.id}
            item={g.id}
            name={
              g.sides.length > 1
                ? g.sides.map((s) => s.name).join(" vs ")
                : `${g.sides[0]?.name} vs ${g.title}`
            }
            meta={when(g.at)}
            open={
              <button
                type="button"
                onClick={() => open({ name: "meeting", game: g.id })}
              />
            }
          />
        ))}
        {read.map((g) => (
          <ListRow
            key={g.id}
            item={g.id}
            name={`${g.name} vs ${g.game.vs}`}
            meta={when(g.game.at)}
            open={
              <button
                type="button"
                onClick={() =>
                  open({ name: "opponent", id: g.id, habits: true })
                }
              />
            }
          />
        ))}
      </RowList>
    </Part>
  );
}

/** One recorded game: what each club did in it. */
export function Meeting({
  surface,
  game,
  club,
  reads,
}: {
  surface: Surface;
  game: string;
  club?: string;
  reads?: Record<string, Metric | null>;
}) {
  const { data, open, select } = surface;
  const meeting = meetings(data.evidence?.scouts ?? []).find(
    (g) => g.id === game,
  );
  const direct = data.evidence?.matchups.find(
    (m) =>
      meeting?.sides.some((side) => side.id === m.id) &&
      directGames(m).some((g) => g.id === game),
  );
  const ours = forGame(direct?.findings ?? [], game);
  const sides = [
    ...(meeting?.sides ?? []).map((side) => ({
      id: side.id,
      name: side.name,
      items: tendencies(side, game).map(
        (finding): Read => ({
          finding,
          game,
          subject: { kind: "scout", id: side.id },
        }),
      ),
    })),
    ...(direct && ours.length
      ? [
          {
            id: "team",
            name: data.name,
            items: ours.map(
              (finding): Read => ({
                finding,
                game,
                subject: { kind: "matchup", id: direct.id },
              }),
            ),
          },
        ]
      : []),
  ];
  useTop(meeting ? "snow" : "black");
  const side =
    sides.find((s) => s.id === club) ??
    sides.find((s) => reads && s.id in reads) ??
    sides[0];
  if (!meeting || !side)
    return (
      <Nothing lines={["Game", "unavailable"]}>
        <Reports surface={surface} />
      </Nothing>
    );
  return (
    <Board
      surface={surface}
      paint="snow"
      start="rink"
      name={sides.length > 1 ? "Game review" : `vs ${meeting.title}`}
      fact={stamp(meeting.at, Date.now() / 1000, data.timeZone)}
      head={
        sides.length > 1 && (
          <Slab
            label="Team"
            value={side.id}
            options={sides.map((s) => ({ value: s.id, label: s.name }))}
            onChange={(to) =>
              select({ name: "meeting", game, club: to, reads })
            }
          />
        )
      }
      items={side.items}
      selected={reads?.[side.id]}
      choose={(key) =>
        select({
          name: "meeting",
          game,
          club: side.id,
          reads: { ...reads, [side.id]: key },
        })
      }
      label="In this game"
      empty={["No clips yet"]}
    >
      <section {...paintProps("snow")} className="hone-prep__list">
        <Control times={data.evidence?.times} game={game} />
      </section>
      {side.id !== "team" && (
        <Strip
          paint="black"
          name="Scouting"
          fact={side.name}
          onPress={() =>
            open({
              name: "opponent",
              id: side.id,
              game,
              key: chosen(side.items, reads?.[side.id])?.finding.key,
            })
          }
        />
      )}
      {direct && (
        <Strip
          paint="steel"
          sign={<Swords />}
          name="Lines"
          fact={direct.name}
          onPress={() => open({ name: "match", id: direct.id, game })}
        />
      )}
    </Board>
  );
}
