import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  BookOpen,
  Mail,
  MessageSquare,
  Phone,
  TriangleAlert,
  UserRound,
  Users,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  Action,
  Actions,
  Band,
  Clock,
  Group,
  ListRow,
  Poster,
  RowList,
  Sweater,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { wearOf } from "../../../packages/ui/src/wear";
import {
  APPEAL_RECORD,
  EVENT_TO_SEND,
  GAME_LEAGUE_DECIDES,
  GAME_NOT_SERVED,
  GAME_SERVED,
  gamesLeft,
  NO_GAMES_TO_MARK,
} from "../../../src/copy";
import { nightWord } from "../../../src/core/game-clock";
import { ruleKey } from "../../../src/mobile/model";
import type { rulesView } from "../../../src/team/rules/api";
import { Crest, clubCrest } from "../../brand";
import { get } from "../../client";
import { useRinkDay } from "../../session-clock";
import { useFrame } from "../../shell/frame";
import { Task, Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { dayLabel } from "../../team/format";
import { Button, ConfirmDialog, Pending, toast } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { scopedSearch } from "../../workspace";
import { calendarDay } from "../calendar/dates";
import { timeParts } from "../player/next/words";
import {
  disciplineQuery,
  type Home,
  readFailure,
  retryRead,
  type TeamDiscipline,
  todayKey,
  useHome,
} from "./data";
import { ACTION, inAction, ourDeepPaint } from "./day/parts";
import { firstName } from "./day/words";
import { type DisciplinePayload, isDiscipline } from "./discipline-ops";
import { TopPaint } from "./events-page";
import { gameLink } from "./game-links";
import { useOnline, type ViewProps } from "./gameday";
import { ListFailure } from "./home";
import { PhoneRow, useContact } from "./phone";
import { useNumbers } from "./players-read";
import { useRallyQueues } from "./queues";
import {
  appealLine,
  sitsOut,
  tally,
  ticks,
  weekDate,
} from "./suspension-words";
import styles from "./suspensions.css?url";
import { RallyTells } from "./tells";

type Suspension = TeamDiscipline["open"][number];
type Match = Suspension["matches"][number];
type Mark = "served" | "not-served";
type Freed = { row: Suspension; at: number };

const MARKS = [
  { value: "served", label: GAME_SERVED },
  { value: "not-served", label: GAME_NOT_SERVED },
] as const;
const snow = paintProps("snow");
const isServed = (row: Suspension) => row.remaining === 0;

/** The next one may have less to say. The page keeps the height it takes to stay where it is. */
function holdPlace(seat: HTMLElement) {
  const page = seat.closest<HTMLElement>(".rally-suspensions");
  if (!page) return;
  // Measured with the last hold on: without it the page is short for a moment, and moves.
  const { top, height } = page.getBoundingClientRect();
  page.style.minBlockSize = `${Math.min(height, window.innerHeight - top)}px`;
}

/** What a suspended player asks about, by its place in any league's book. */
const RULES = [
  { key: "major", topic: "suspensions", sign: <BookOpen aria-hidden /> },
  { key: "appeals", topic: "appeals", sign: <Mail aria-hidden /> },
] as const;

/** The team's own book on majors and appeals. A team without one has no rows. */
function useBoxRules(guild: string, team: string) {
  const { data } = useQuery({
    queryKey: [...todayKey(guild), "rules", team],
    queryFn: ({ signal }) =>
      get<ReturnType<typeof rulesView>>("/api/gameday/rules", {
        guild,
        values: { team },
        signal,
      }),
    retry: retryRead,
  });
  return RULES.flatMap(({ key, topic, sign }) => {
    const entry = data?.entries.find(
      (rule) => rule.key === key && rule.topic === topic,
    );
    return entry ? [{ entry, sign }] : [];
  });
}
const firstSentence = (text: string) =>
  (text.split(/(?<=[.!?])\s/)[0] ?? "").replace(/\.$/, "");

/** What this device has asked for and the server has not answered yet. */
function useWaiting(team: string) {
  const { offline } = useRallyQueues().game;
  return useMemo(() => {
    const marks = new Map<string, Mark>();
    const appeals = new Set<string>();
    for (const { payload } of offline.ops) {
      if (!isDiscipline(payload) || (payload.teamId && payload.teamId !== team))
        continue;
      if (payload.action === "susp-game-mark")
        marks.set(`${payload.personId}:${payload.gameId}`, payload.state);
      else appeals.add(payload.id);
    }
    return { marks, appeals };
  }, [offline.ops, team]);
}

/** Who sits in the box, how long, and what the reader may do about it. */
export function Suspensions({ team, guild }: ViewProps) {
  const online = useOnline();
  const query = disciplineQuery(guild, team.id);
  const read = useQuery({ ...query, refetchOnMount: "always" });
  const { offline } = useRallyQueues().game;
  const waiting = useWaiting(team.id);
  const today = useRinkDay(read.data?.timeZone, read.data?.serverClock);
  const home = useHome(guild, team.id);
  const numbers = useNumbers(guild, team.id);
  const rules = useBoxRules(guild, team.id);
  const seat = usePageDetail("suspension");
  const [recording, setRecording] = useState<Suspension | null>(null);
  const [person, setPerson] = useState<Suspension | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const [freed, setFreed] = useState<Freed | null>(null);
  const { pane } = useFrame();
  const search = useSearch({ strict: false });
  const tell = useContext(RallyTells);
  const boxedCount = read.data?.open.filter((row) => !isServed(row)).length;
  useLayoutEffect(() => {
    if (boxedCount !== undefined)
      tell({ suspended: { team: team.id, count: boxedCount } });
  }, [boxedCount, team.id, tell]);

  const paint = ourDeepPaint({ team } as unknown as Home);
  const colors = team.jerseyColors?.home;
  const page = (children: ReactNode, extra?: ReactNode) => (
    <div className="rally-suspensions">
      <Styles href={styles} />
      <TopPaint paint={paint} />
      <Band paint={paint} className="rally-suspensions__band">
        {children}
      </Band>
      {extra}
    </div>
  );
  const view = (name: string) => ({
    to: "/apps/gameday/team/$view" as const,
    params: { view: name },
    search: scopedSearch(search, guild, { team: team.id }),
  });
  const player = (personId: string) => {
    const link = view("players");
    return {
      ...link,
      search: { ...link.search, side: `player/${personId}` },
    };
  };

  const failed = read.error || (!read.data && read.isPaused);
  if (failed) {
    const error = readFailure(read.error, online, "Couldn’t load suspensions");
    const status = (read.error as { status?: number } | null)?.status;
    if (status === 401 || status === 403)
      return (
        <ListFailure
          error={read.error}
          online={online}
          retry={() => void read.refetch()}
        />
      );
    return page(
      <>
        <div className="rally-suspensions__zero" aria-hidden>
          <Clock time={null} />
        </div>
        <div
          {...snow}
          className="rally-suspensions__boards rally-suspensions__boards--none"
          role="alert"
        >
          <i
            className="rally-suspensions__kick"
            data-paint="warning"
            aria-hidden
          />
          <Poster
            as="h2"
            lines={
              /load suspensions/.test(error.message)
                ? ["Couldn’t load", "suspensions"]
                : [error.message.replace(/\.$/, "")]
            }
            cap={0.2}
          />
          <Button
            variant="primary"
            size="big"
            wide
            className="rally-suspensions__main"
            onClick={() => void read.refetch()}
          >
            Try again
          </Button>
        </div>
      </>,
    );
  }
  if (!read.data) return <Pending page />;

  const { open } = read.data;
  const send = async (payload: DisciplinePayload, row: Suspension) => {
    const opId = crypto.randomUUID();
    try {
      await offline.queue.enqueue(payload, opId);
    } catch (error) {
      toast((error as Error).message, "error");
      return null;
    }
    void offline.queue.replay();
    const end = await offline.queue.outcome(opId);
    // It waits, or the queue has told the refusal.
    if (!end) return null;
    if (!("result" in end)) {
      if (/changed/i.test(String((end as { error?: unknown }).error)))
        setChanged(row.id);
      return null;
    }
    const result = end.result as {
      conflict?: unknown;
      current?: { version?: number };
    };
    if (result.conflict) {
      setChanged(row.id);
      return null;
    }
    return result.current ?? {};
  };
  const mark = async (row: Suspension, match: Match, state: Mark) => {
    setChanged(null);
    const saved = await send(
      {
        action: "susp-game-mark",
        teamId: team.id,
        gameId: match.gameId,
        personId: row.personId,
        state,
        expectedVersion: match.version,
      },
      row,
    );
    if (!saved) return;
    if (state !== "served") {
      setFreed(null);
      return;
    }
    if (row.remaining !== 1 || match.state === "served") return;
    // Only now is the last game on the server's books.
    setFreed({
      row: { ...row, served: row.served + 1, remaining: 0 },
      at: Math.max(0, open.indexOf(row)),
    });
    toast(`${firstName(row.name)} can play again`, "success", {
      scope: `freed:${row.id}`,
      undo: () =>
        void mark(
          row,
          { ...match, state: "served", version: Number(saved.version) },
          "not-served",
        ),
    });
  };

  const listed = open.filter(({ id }) => id !== freed?.row.id);
  // A served suspension stays listed so its marks can be put right, after everyone who still sits out.
  const boxed = listed.filter((row) => !isServed(row));
  const seated = [...boxed, ...listed.filter(isServed)];
  if (freed) seated.splice(freed.at, 0, freed.row);
  const shown =
    seated.find(({ id }) => id === seat.value) ??
    (freed && !seat.value ? freed.row : seated[0]);

  if (!shown) {
    return page(
      <>
        <div className="rally-suspensions__zero" aria-hidden>
          <Clock time="0:00" />
        </div>
        <div
          {...snow}
          className="rally-suspensions__boards rally-suspensions__boards--none"
        >
          <i
            className="rally-suspensions__kick"
            data-paint="warning"
            aria-hidden
          />
          <Poster as="h2" lines={["No open", "suspensions"]} cap={0.2} />
          <Link
            {...view("players")}
            className={`${buttonClass({ variant: "primary", size: "big", wide: true })} rally-suspensions__main`}
          >
            <Users aria-hidden /> Players
          </Link>
        </div>
      </>,
    );
  }

  const free = shown.id === freed?.row.id;
  const plays = free || isServed(shown);
  const appeal = free ? null : appealLine(shown, today);
  const sending = waiting.appeals.has(shown.id);
  const mayAppeal = !free && shown.canAppeal && !shown.appealSentOn;
  const name = firstName(shown.name);
  const tonight = home.data?.today;
  const coming = free
    ? []
    : sitsOut(
        [
          ...(tonight &&
          tonight.status === "scheduled" &&
          !tonight.result &&
          !shown.matches.some(
            ({ gameId, state }) => gameId === tonight.id && state,
          )
            ? [{ ...tonight, opponent: String(tonight.opponent ?? "") }]
            : []),
          ...(home.data?.upcoming ?? []).filter(({ id }) => id !== tonight?.id),
        ],
        shown.remaining,
      );
  const below = (
    <div className="rally-suspensions__below">
      {!free && (
        <Group
          name="Games"
          fact={tally(shown)}
          none={shown.matches.length ? undefined : NO_GAMES_TO_MARK}
        >
          {shown.matches.length > 0 && (
            <ul className="rally-suspensions__games">
              {[...shown.matches].reverse().map((match) => {
                const held = waiting.marks.get(
                  `${shown.personId}:${match.gameId}`,
                );
                return (
                  <li key={match.gameId} data-wear={wearOf(match.gameId)}>
                    <Crest
                      team={clubCrest({
                        name: match.opponent || "TBD",
                        logo: null,
                        color: null,
                      })}
                      size={40}
                      decorative
                    />
                    <span className="rally-suspensions__against">
                      <strong>{match.opponent || "TBD"}</strong>
                      <small>
                        {weekDate(match.date)}
                        {held
                          ? ` · ${EVENT_TO_SEND}`
                          : match.state === "league-decides"
                            ? ` · ${GAME_LEAGUE_DECIDES}`
                            : ""}
                      </small>
                    </span>
                    <Slab
                      label={`${weekDate(match.date)} against ${match.opponent || "TBD"}`}
                      options={MARKS}
                      value={
                        match.state === "served" || match.state === "not-served"
                          ? match.state
                          : null
                      }
                      pending={held}
                      disabled={Boolean(held) || !shown.canMark}
                      onChange={(state: Mark) => {
                        if (state !== match.state)
                          void mark(shown, match, state);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </Group>
      )}
      {coming.length > 0 && (
        <Group name="Sits out next">
          <RowList
            label="Sits out next"
            cells={{ lead: true, fact: true, last: true }}
          >
            {coming.map((game) => (
              <ListRow
                key={game.id}
                item={game.id}
                name={game.opponent || "TBD"}
                meta={[
                  calendarDay(game.startsAt, read.data.timeZone) === today
                    ? nightWord(game.startsAt, read.data.timeZone)
                    : dayLabel(
                        game.startsAt,
                        Date.now() / 1000,
                        read.data.timeZone,
                      ),
                  game.rink,
                ]
                  .filter(Boolean)
                  .join(", ")}
                fact={
                  <Clock {...timeParts(game.startsAt, read.data.timeZone)} />
                }
                lead={
                  <Crest
                    team={clubCrest({
                      name: game.opponent || "TBD",
                      logo: game.opponentLogo ?? null,
                      color: game.opponentColor ?? null,
                    })}
                    size={32}
                    decorative
                  />
                }
                open={
                  <Link
                    {...gameLink(
                      search,
                      guild,
                      { id: game.id, teamId: team.id },
                      "game",
                      false,
                    )}
                  />
                }
              />
            ))}
          </RowList>
        </Group>
      )}
      {rules.length > 0 && (
        <Group name="Rules">
          <RowList label="Rules" cells={{ lead: true, last: true }}>
            {rules.map(({ entry, sign }) => {
              const link = view("rules");
              return (
                <ListRow
                  key={entry.key}
                  item={entry.key}
                  name={entry.title}
                  meta={firstSentence(entry.body)}
                  lead={sign}
                  open={
                    <Link
                      {...link}
                      search={{ ...link.search, rule: ruleKey(entry) }}
                    />
                  }
                />
              );
            })}
          </RowList>
        </Group>
      )}
      {pane && (
        <Group name="Player">
          <RowList label="Player" cells={{ lead: true, last: true }}>
            <ListRow
              name={shown.name}
              lead={<UserRound aria-hidden />}
              open={<Link {...player(shown.personId)} />}
            />
          </RowList>
          <PhoneRow
            key={shown.personId}
            guild={guild}
            csrf={read.data.csrf}
            team={team.id}
            personId={shown.personId}
          />
        </Group>
      )}
    </div>
  );

  return page(
    <>
      <p className="rally-suspensions__lede">
        {boxed.length ? `${boxed.length} suspended` : "Suspensions"}
      </p>
      <fieldset
        className="rally-suspensions__seats"
        data-many={
          seated.length > 4 ? "crowd" : seated.length > 2 ? "" : undefined
        }
        style={{ "--n": Math.max(2, seated.length) } as CSSProperties}
      >
        <legend className="sr-only">Suspended players</legend>
        {seated.map((row, at) => (
          <button
            key={row.id}
            type="button"
            className="rally-suspensions__seat"
            data-freed={row.id === freed?.row.id || undefined}
            aria-pressed={row.id === shown.id}
            aria-label={`${row.name}, ${
              row.id === freed?.row.id || isServed(row)
                ? "can play"
                : gamesLeft(row.remaining)
            }`}
            style={{ "--i": at } as CSSProperties}
            onClick={(event) => {
              holdPlace(event.currentTarget);
              if (row.id !== freed?.row.id) setFreed(null);
              setChanged(null);
              seat.open(row.id);
            }}
          >
            <span>
              <Sweater
                number={numbers.get(row.personId)}
                name={row.name}
                colors={colors}
              />
            </span>
            <b aria-hidden>{firstName(row.name)}</b>
          </button>
        ))}
        {seated.length === 1 && (
          <div
            className="rally-suspensions__seat"
            style={{ "--i": 1 } as CSSProperties}
          />
        )}
      </fieldset>
      <div {...snow} className="rally-suspensions__boards">
        <i
          className="rally-suspensions__kick"
          data-paint="warning"
          aria-hidden
        />
        {changed === shown.id && (
          <p className="rally-suspensions__trouble" role="alert">
            <TriangleAlert aria-hidden />
            <span>The ruling changed. Review it again.</span>
            <button type="button" onClick={() => setChanged(null)}>
              OK
            </button>
          </p>
        )}
        <div
          className="rally-suspensions__words"
          key={shown.id}
          data-free={free || undefined}
        >
          <Poster
            as="h2"
            lines={[plays ? `${name} can play` : `${name} sits out`]}
            cap={0.14}
          />
          <p className="rally-suspensions__length">
            <span>{plays ? tally(shown) : gamesLeft(shown.remaining)}</span>
            {ticks(shown).length > 0 && (
              <span className="rally-suspensions__ticks" aria-hidden>
                {ticks(shown).map((on, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a tick is its place
                  <i key={index} data-on={on || undefined} />
                ))}
              </span>
            )}
          </p>
          {!free && (
            <p className="rally-suspensions__line">
              <span>Since {weekDate(shown.onDate)}</span>
              {sending ? (
                <span>Sending appeal</span>
              ) : (
                appeal && (
                  <span data-paint={appeal.soon ? "warning" : undefined}>
                    {appeal.text}
                  </span>
                )
              )}
            </p>
          )}
        </div>
        <div className="rally-suspensions__stand">
          {mayAppeal && (
            <Button
              variant="primary"
              size="big"
              wide
              className="rally-suspensions__main"
              disabled={sending}
              onClick={() => setRecording(shown)}
            >
              {APPEAL_RECORD}
            </Button>
          )}
          {!pane && (
            <Reach
              key={shown.personId}
              guild={guild}
              team={team.id}
              row={shown}
              onPlayer={() => setPerson(shown)}
            />
          )}
        </div>
      </div>
      {recording && (
        <ConfirmDialog
          title={`${firstName(recording.name)}’s appeal sent?`}
          confirm={APPEAL_RECORD}
          cancel="Not yet"
          onClose={() => setRecording(null)}
          onConfirm={() => {
            const row = recording;
            setRecording(null);
            void send(
              {
                action: "susp-appeal",
                teamId: read.data.teamId,
                id: row.id,
                expectedVersion: row.version,
              },
              row,
            );
          }}
        >
          <p>
            Record it only when the league has it. This cannot be taken back.
          </p>
        </ConfirmDialog>
      )}
      {person && (
        <Task
          title={person.name}
          paint={paint}
          onClose={() => setPerson(null)}
          className="rally-suspensions-person"
        >
          <Styles href={styles} />
          <div className="rally-suspensions__person">
            <Poster
              as="p"
              lines={[tally(person), gamesLeft(person.remaining)]}
              cap={0.16}
            />
            <Sweater
              number={numbers.get(person.personId)}
              name={person.name}
              colors={colors}
            />
          </div>
          <PhoneRow
            guild={guild}
            csrf={read.data.csrf}
            team={team.id}
            personId={person.personId}
          />
          <RowList label={person.name} cells={{ last: true }}>
            <ListRow
              name="Player’s page"
              open={<Link {...player(person.personId)} />}
            />
          </RowList>
        </Task>
      )}
    </>,
    pane ? (
      <Touches of={`box:${shown.id}`} title={name} paint="black">
        {below}
      </Touches>
    ) : (
      below
    ),
  );
}

/** The ways to reach the player, and the rest about them. */
function Reach({
  guild,
  team,
  row,
  onPlayer,
}: {
  guild: string;
  team: string;
  row: Suspension;
  onPlayer: () => void;
}) {
  const { contact, failed, again } = useContact(guild, team, row.personId);
  const discord =
    contact?.discordId && /^\d{17,20}$/.test(contact.discordId)
      ? `https://discord.com/users/${contact.discordId}`
      : null;
  if (failed)
    return (
      <div className="rally-suspensions__reach">
        <span role="alert">Couldn’t load contact</span>{" "}
        <Button onClick={() => void again()}>Try again</Button>{" "}
        <Button onClick={onPlayer}>Player</Button>
      </div>
    );
  return (
    <Actions className="rally-suspensions__reach">
      {contact?.phone ? (
        <Action sign={<Phone aria-hidden />} href={`tel:${contact.phone}`}>
          Call
        </Action>
      ) : (
        <Action
          sign={<Phone aria-hidden />}
          disabled={!contact}
          onClick={onPlayer}
        >
          Add phone
        </Action>
      )}
      {discord && (
        <a className={ACTION} href={discord} target="_blank" rel="noreferrer">
          {inAction(<MessageSquare aria-hidden />, "Discord")}
        </a>
      )}
      <Action sign={<UserRound aria-hidden />} onClick={onPlayer}>
        Player
      </Action>
    </Actions>
  );
}
