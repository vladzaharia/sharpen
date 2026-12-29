import {
  Binoculars,
  ChevronDown,
  Film,
  ListChecks,
  Swords,
  TrafficCone,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Button,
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
  directGames,
  forGame,
  gameDates,
} from "../../../src/team/coaching/reads";
import type { Metric } from "../../../src/team/coaching/topics";
import { Task } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { dayLabel, plural, stamp } from "../../team/format";
import { HowTheyPlay } from "./how-they-play";
import { Board, Seen } from "./prep-board";
import { Nothing } from "./prep-rink";
import { Ticks } from "./prep-ticks";
import { chosen, firstOpponent, type Read, result } from "./prep-words";
import { workOn } from "./prep-work";
import { Rated } from "./rated";
import { Control } from "./review/control";
import {
  clubs,
  matchup,
  meetings,
  type Page,
  type Surface,
  scout,
  shownSkating,
  strengthOf,
} from "./review/model";
import { GamePicker } from "./review/personal";
import { retained, tendencies } from "./review/report-model";
import { Strength } from "./strength";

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
      <Nothing lines={["No scouting", "yet"]}>
        {surface.visit && (
          <Button
            variant="primary"
            size="big"
            onClick={() =>
              surface.visit?.({ page: "video", detail: "scouting" })
            }
          >
            Scout games
          </Button>
        )}
      </Nothing>
    );
  return <Opponent surface={surface} id={id} />;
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
  const [menu, setMenu] = useState(false);
  const side = scout(data, id);
  const theirs = strengthOf(data, id);
  const alone = !side && clubs(data).find((s) => s.id === id);
  useTop(side || alone ? "snow" : "steel");
  const opponents = menu && (
    <Opponents surface={surface} current={id} onClose={() => setMenu(false)} />
  );
  if (alone)
    return (
      <>
        <section {...paintProps("snow")} className="hone-prep__list">
          <div className="hone-prep__pick">
            <Who name={alone.name} onClick={() => setMenu(true)} />
          </div>
          {theirs && <Strength block={theirs} />}
          <HowTheyPlay
            surface={surface}
            id={id}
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
        {opponents}
      </>
    );
  if (!side)
    return (
      <Nothing lines={["Scouting", "unavailable"]}>
        <Reports surface={surface} />
      </Nothing>
    );
  const dates = gameDates(side.findings);
  const change = (to?: string) =>
    select({
      name: "opponent",
      id,
      game: to,
      key: selected ?? undefined,
      lead: selected ?? undefined,
    });
  if (game && !dates.some((d) => d.id === game))
    return (
      <Nothing lines={["Game", "unavailable"]}>
        <Button variant="primary" size="big" onClick={() => change()}>
          {ALL_DATES}
        </Button>
      </Nothing>
    );
  const findings = tendencies(side, game, lead);
  if (selected && !side.findings.some((f) => f.key === selected))
    return (
      <Nothing lines={["Finding", "unavailable"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select({ name: "opponent", id, game })}
        >
          All habits
        </Button>
      </Nothing>
    );
  if (selected && findings.length && !findings.some((f) => f.key === selected))
    return (
      <Nothing lines={["No clips", "in this game"]}>
        <Button variant="primary" size="big" onClick={() => change()}>
          {ALL_DATES}
        </Button>
      </Nothing>
    );
  const items = findings.map(
    (finding): Read => ({ finding, game, subject: { kind: "scout", id } }),
  );
  const read = chosen(items, selected);
  const job = read && workOn(surface, read);
  const direct = matchup(data, id);
  const met = direct ? directGames(direct) : [];
  const now = met.filter((g) => !game || g.id === game);
  return (
    <>
      <Board
        surface={surface}
        paint="snow"
        start="rink"
        name="Scouting"
        fact={plural(game ? 1 : side.played, "game")}
        head={
          <div>
            <Who name={side.name} onClick={() => setMenu(true)} />
            <ul className="hone-prep__facts">
              <li>{plural(retained(findings), "clip")}</li>
              {!game && (
                <li>
                  Through{" "}
                  {dayLabel(side.last, Date.now() / 1000, data.timeZone)}
                </li>
              )}
              {data.next?.opponent === id && (
                <li>
                  Plays you{" "}
                  {dayLabel(
                    data.next.startsAt,
                    Date.now() / 1000,
                    data.timeZone,
                  )}
                </li>
              )}
            </ul>
          </div>
        }
        games={
          <Games
            games={dates}
            game={game}
            change={change}
            all={ALL_DATES}
            zone={data.timeZone}
          />
        }
        items={items}
        selected={selected}
        choose={(key) => select({ name: "opponent", id, game, key, lead })}
        label="Habits"
        empty={["No clips yet"]}
        seen={
          read && (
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
          )
        }
        actions={
          <>
            {job && (
              <Action
                sign={<TrafficCone />}
                disabled={job.disabled}
                onClick={job.press}
              >
                {job.words}
              </Action>
            )}
            {id === data.next?.opponent && !game && (
              <Action
                sign={<ListChecks />}
                onClick={() => open({ name: "prep", phase: 1 })}
              >
                Bench cues
              </Action>
            )}
            {surface.visit && (
              <Action
                sign={<Binoculars />}
                onClick={() =>
                  surface.visit?.({ page: "video", detail: "scouting" })
                }
              >
                Scout games
              </Action>
            )}
          </>
        }
      >
        {!game && (theirs || shownSkating(data, id)) && (
          <section {...paintProps("snow")} className="hone-prep__list">
            {theirs && <Strength block={theirs} />}
            <HowTheyPlay surface={surface} id={id} arrive={habits} />
          </section>
        )}
        {game && (
          <Strip
            paint="black"
            name="Game review"
            fact={dayLabel(
              dates.find((d) => d.id === game)?.at ?? side.last,
              Date.now() / 1000,
              data.timeZone,
            )}
            onPress={() => open({ name: "meeting", game })}
          />
        )}
        {now.length > 0 && (
          <Strip
            paint="steel"
            sign={<Swords />}
            name="Head to head"
            fact={data.name}
            onPress={() => open({ name: "match", id, game })}
          />
        )}
      </Board>
      {opponents}
    </>
  );
}

/** Names the club, and opens the others. */
const Who = ({ name, onClick }: { name: string; onClick(): void }) => (
  <div className="hone-prep__who">
    <b>{name}</b>
    <Button onClick={onClick}>
      Opponents <ChevronDown aria-hidden />
    </Button>
  </div>
);

/** Two or three games stand side by side; more of them are a list. */
export function Games(props: React.ComponentProps<typeof GamePicker>) {
  const { games, game, change, all } = props;
  if (!games.length) return null;
  if (games.length > 3 || !all) return <GamePicker {...props} />;
  const when = recordingDates(
    games.map((g) => g.at),
    props.zone,
  );
  return (
    <Slab
      label="Game"
      value={game ?? "all"}
      options={[
        { value: "all", label: all },
        ...games.map((g) => ({
          value: g.id,
          label: dayLabel(g.at, Date.now() / 1000, props.zone),
          say: `${when(g.at)}, ${g.title}`,
        })),
      ]}
      onChange={(id) => change(id === "all" ? undefined : id)}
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

/** Every club with a report, and the games they were seen in. */
function Opponents({
  surface: { data, open },
  current,
  onClose,
}: {
  surface: Surface;
  current: string;
  onClose(): void;
}) {
  const known = clubs(data);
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
  const go = (page: Page) => {
    onClose();
    open(page);
  };
  return (
    <Task title="Opponents" onClose={onClose}>
      <RowList label="Opponents">
        {known.map((s) => (
          <ListRow
            key={s.id}
            item={s.id}
            name={s.name}
            meta={
              s.side &&
              `${plural(s.side.played, "game")}, ${plural(s.side.findings.length, "finding")}, ${dayLabel(s.side.last, Date.now() / 1000, data.timeZone)}`
            }
            open={
              <button
                type="button"
                aria-current={s.id === current || undefined}
                onClick={() => go({ name: "opponent", id: s.id })}
              />
            }
          />
        ))}
      </RowList>
      {recent.length + read.length > 0 && (
        <>
          <h3>Recent games</h3>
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
                    onClick={() => go({ name: "meeting", game: g.id })}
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
                      go({ name: "opponent", id: g.id, habits: true })
                    }
                  />
                }
              />
            ))}
          </RowList>
        </>
      )}
    </Task>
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
          name="Head to head"
          fact={direct.name}
          onPress={() => open({ name: "match", id: direct.id, game })}
        />
      )}
    </Board>
  );
}
