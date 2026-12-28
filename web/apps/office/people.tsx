import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis, Eye, EyeOff, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AddButton,
  Button,
  DataTable,
  Failure,
  Fault,
  IconButton,
  InFlight,
  Menu,
  MenuItem,
  Plate,
  type Sort,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  counted,
  DIFFERENT_PEOPLE,
  JOIN_RECORDS,
  NO_REPLY,
  PLAYER_ADD,
} from "../../../src/copy";
import { answerWord } from "../../../src/core/answers";
import { dayLabel } from "../../../src/core/game-clock";
import { officeAccess } from "../../../src/core/office";
import { playerHollow } from "../../../src/hollows";
import type { PeopleRow } from "../../../src/people";
import type { PlayerRow } from "../../../src/team/players";
import { ApiError, directoryQuery, workspaceKey } from "../../client";
import { RosterStyles, useRosterDenial } from "../../office-roster";
import { useSignal } from "../../offline/signal";
import { KnownFrom } from "../../parts/known-from";
import { accessRefused } from "../../query-client";
import { RowMenu } from "../../row-menu";
import { useSide } from "../../shell/area";
import { Place } from "../../shell/place";
import type { Leaving } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { HollowValue, when } from "../../ui";
import { usePageQuery } from "../../use-page-search";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useJoinAsks } from "../join-requests";
import { AddPlayer } from "./add-player";
import { AskedToJoin } from "./asked";
import { ImportPositions } from "./import";
import { JoinPane } from "./join";
import {
  NameCell,
  orNone,
  PersonCellStyles,
  TeamCell,
} from "./parts/person-cells";
import { type Narrow, PeopleFilters } from "./people-filters";
import { PEOPLE_PAGE, peopleQuery } from "./people-query";
import { STATE_WORDS } from "./people-state";
import { PersonMenuItems } from "./person";
import css from "./players.css?url";
import {
  type Batch,
  type Bulk,
  conflicted,
  MATCH_ACCEPT,
  paneStep,
  playerRef,
  selectionKey,
  statusWord,
} from "./players-list";
import { playersQuery } from "./players-query";
import { ReviewPane } from "./review";
import { EmptyPage, FailedRead, LoadingRows } from "./states";

/** The most one press can act on. */
const MOST = 200;

/** Captain or Alternate, as the letter worn and in words. */
function Letters({ letters }: { letters: PlayerRow["letters"] }) {
  return [...new Set(Object.values(letters ?? {}))].sort().map((letter) => (
    <b key={letter} className="office-players__letter">
      <span aria-hidden>{letter}</span>
      <span className="sr-only">
        {letter === "C" ? "Captain" : "Alternate"}
      </span>
    </b>
  ));
}

/** What they said for their next game; nothing while nobody has been asked. */
function Reply({ next }: { next: PlayerRow["next"] }) {
  if (!next?.asked) return orNone();
  if (next.answer) return answerWord(next.answer);
  return <b className="office-players__noreply">{NO_REPLY}</b>;
}

// An explicit sync clears completedAt. A scheduled pass can keep the previous date while it imports.
const syncing = (sync?: {
  completedAt: number | null;
  count: number;
  error?: string;
}) =>
  Boolean(sync && !sync.error && (sync.completedAt === null || sync.count > 0));

const STATS = [
  { key: "games", label: "Games" },
  { key: "goals", label: "Goals" },
  { key: "assists", label: "Assists" },
] as const;

/** A count is asked for from the top: most first, then fewest. */
const mostFirst = (sort: string, next: Sort): Sort =>
  next.column !== sort && STATS.some(({ key }) => key === next.column)
    ? { column: next.column, direction: "descending" }
    : next;

export function PeoplePage() {
  const scope = useWorkspace();
  const { guild } = scope;
  const access = officeAccess(scope);
  const { sharpening } = access;
  const manager = scope.manager && access.teams;
  const route = useSearch({ strict: false });
  const client = useQueryClient();
  const { text, change } = usePageQuery();
  const navigate = useNavigate();
  const value = (key: string) =>
    String((route as Record<string, unknown>)[key] ?? "");
  const narrow: Narrow = {
    show: value("show") || undefined,
    known: value("known") || undefined,
    team: value("team") === "all" ? undefined : value("team") || undefined,
  };
  const sort = value("sort");
  const dir = value("dir");
  // The address says how far the list was read.
  const offset = Math.max(0, Number(value("offset")) || 0);
  const to = (
    changes: Record<string, string | undefined>,
    replace = false,
    resetScroll = true,
  ) =>
    void navigate({
      to: "/people",
      replace,
      resetScroll,
      search: scopedSearch(route, guild, {
        ...narrow,
        q: text || undefined,
        sort: sort || undefined,
        dir: dir || undefined,
        offset: undefined,
        ...changes,
      } as never),
    });
  const asked = Object.fromEntries(
    Object.entries({
      q: text.trim(),
      show: narrow.show,
      known: narrow.known,
      team: narrow.team,
      sort,
      dir,
      offset: offset ? String(offset) : "",
    }).filter((one): one is [string, string] => !!one[1]),
  );
  const query = useQuery({
    ...peopleQuery(guild, asked),
    enabled: access.people || manager,
    placeholderData: (previous) =>
      previous?.guildId === guild ? previous : undefined,
    refetchInterval: ({ state }) =>
      sharpening && !state.error && syncing(state.data?.sync ?? undefined)
        ? 3000
        : false,
  });
  const restoring = narrow.show === "hidden";
  // Ticks, the side and every write stand on the team's own record.
  const roster = useQuery({
    ...playersQuery(guild, "", restoring ? "ignored" : ""),
    enabled: manager,
  });
  // What is asked of the manager stands over the list, so the two are drawn together.
  const asks = useJoinAsks(guild, undefined, manager);
  const data = query.isError || asks.loading ? undefined : query.data;
  const record = manager ? roster.data : undefined;
  const csrf = data?.csrf ?? "";
  // A team that is gone narrows nothing: the address loses it.
  const unknownTeam =
    !!data &&
    !!narrow.team &&
    narrow.team !== "none" &&
    !data.teams.some((item) => item.id === narrow.team);
  useEffect(() => {
    if (unknownTeam)
      void navigate({
        to: ".",
        replace: true,
        search: (now: object) => ({ ...now, team: undefined }) as never,
      });
  }, [unknownTeam, navigate]);
  const denied = useRosterDenial(guild, "team-players");
  const write = useWrite(guild, record?.csrf ?? "", "team");
  const sync = useWrite(guild, csrf, true);
  const busy = syncing(data?.sync ?? undefined) || sync.isPending;
  const startSync = () =>
    sync.mutate(
      { action: "sync-members" },
      {
        onSuccess: () => toast("Syncing members."),
        onError: (error) => toast(error.message, "error"),
      },
    );
  const side = useSide();
  const ref = side.name === "person" ? (side.rest.split("/")[0] ?? "") : "";
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [pane, setPane] = useState<"add" | "import" | Batch>();
  const [joining, setJoining] = useState<string>();
  // A selection holds across pages of one list.
  const filter = JSON.stringify(narrow);
  const [listed, setListed] = useState(filter);
  const drop = () => {
    setPicked(new Set());
    // A batch on its way stays, to say how it went.
    if (!write.isPending)
      setPane((open) => (typeof open === "object" ? undefined : open));
  };
  if (listed !== filter) {
    setListed(filter);
    drop();
  }
  const teams = useMemo(
    () => new Map((record?.teams ?? []).map((item) => [item.id, item])),
    [record],
  );
  const records = useMemo(
    () => new Map((record?.players ?? []).map((row) => [playerRef(row), row])),
    [record],
  );
  const chosen = (record?.players ?? []).filter(
    (row) => row.personId && picked.has(selectionKey(row)),
  );
  const run = (payload: object, done?: () => void) => {
    if (write.isPending) return;
    write.mutate(payload, {
      onSuccess: (result) => {
        toast((result as { message?: string }).message || "Saved.");
        done?.();
      },
      onError: (error) => {
        if (denied(error)) return;
        if (error instanceof ApiError && error.field === "matches")
          void client.invalidateQueries({
            queryKey: [...workspaceKey(guild), "team-players"],
          });
      },
    });
  };
  const adding = useRef<Leaving>(null);
  const close = () => {
    write.reset();
    setJoining(undefined);
    setPane(undefined);
  };
  const show = (next?: typeof pane, then?: () => void) => {
    const step = paneStep(pane, next, write.isPending);
    if (step === "stay") return;
    const go = () => {
      write.reset();
      setJoining(undefined);
      setPane(next);
      then?.();
    };
    if (step === "ask" && adding.current) adding.current(go);
    else go();
  };
  const select = (ids: readonly (string | number)[]) => {
    const next = ids
      .flatMap((id) => records.get(String(id)) ?? [])
      .filter((row) => row.personId)
      .slice(0, MOST);
    setPicked(new Set(next.map(selectionKey)));
    if (typeof pane === "object") show();
  };
  const batch = (kind: Bulk) =>
    show({
      kind,
      rows: chosen.filter(
        (row) => kind === "player-ignore" || row.suggestions.length,
      ),
    });
  const again = async () => {
    if (typeof pane !== "object") return;
    const now = (await roster.refetch()).data;
    if (!now) return;
    write.reset();
    if (pane.kind === "all") {
      const review = now.matchReview;
      return setPane(
        review?.matches.length ? { kind: "all", review } : undefined,
      );
    }
    const keys = new Set(pane.rows.map((row) => row.key));
    const rows = now.players.filter(
      (row) =>
        keys.has(row.key) &&
        row.personId &&
        (pane.kind === "player-ignore" || row.suggestions.length),
    );
    setPicked(new Set(rows.map(selectionKey)));
    setPane(rows.length ? { kind: pane.kind, rows } : undefined);
  };
  const open = (next: string) =>
    show(undefined, () => side.open(`person/${next}`));
  // Other places name a person by `player=`: the same, in the side.
  const named = value("player");
  useEffect(() => {
    if (named)
      void navigate({
        to: ".",
        search: (now: Record<string, unknown>) =>
          ({ ...now, player: undefined, side: `person/${named}` }) as never,
        replace: true,
      });
  }, [named, navigate]);
  /** A word in a row names something to do: pressing it opens that step. */
  const wordStep = ({ ref, state }: PeopleRow) => {
    const player = records.get(ref);
    if (state === "suspended" || state === "likely")
      return player?.personId && player.teams[0]
        ? () =>
            void navigate({
              to: "/suspensions",
              search: (now: Record<string, unknown>) =>
                ({
                  ...now,
                  side: undefined,
                  show: undefined,
                  team: player.teams[0],
                  player: player.personId,
                }) as never,
            })
        : undefined;
    const step =
      state === "review" || state === "waiting" || state === "conflict"
        ? "match"
        : state === "not-on-league"
          ? "keep"
          : state === "unlinked"
            ? "link"
            : undefined;
    return step && (() => open(`${ref}/${step}`));
  };
  const catalog = useQuery({
    ...directoryQuery(guild),
    enabled: sharpening && !access.teams,
  }).data?.hollows;
  const joinRow = record?.players.find((row) => row.key === joining);
  const review = record?.matchReview?.matches.length
    ? record.matchReview
    : undefined;
  const canMatch = chosen.some((row) => row.suggestions.length > 0);
  const join = () => {
    show();
    setJoining(chosen[0]?.key);
  };
  const several = (data?.teams.length ?? 0) > 1;
  const hollows = sharpening && !access.teams;
  const registered = narrow.show === "registered";
  const narrowed = !!(narrow.show || narrow.known || narrow.team);
  const people = data?.people ?? [];
  /** A column that says nothing about anybody here is left out. */
  const said = (of: (person: PeopleRow) => unknown) =>
    people.some((person) => (of(person) ?? "") !== "");
  const plays = manager && said((person) => person.positions);
  const next = manager && said((person) => person.next);
  const stats = STATS.filter(
    ({ key }) =>
      manager && (sort === key || said((person) => person.stats?.[key])),
  );
  const columns = [
    { key: "number", label: "No.", sort: true },
    { key: "name", label: "Name", sort: true },
    { key: "known", label: "Known from" },
    ...(several ? [{ key: "team", label: "Team" }] : []),
    ...(plays ? [{ key: "plays", label: "Plays", extra: true }] : []),
    ...(registered
      ? [{ key: "registered", label: "Registered", extra: true }]
      : []),
    ...(hollows ? [{ key: "hollow", label: "Hollow" }] : []),
    ...(next ? [{ key: "next", label: "Next game", extra: true }] : []),
    ...stats.map((stat) => ({ ...stat, num: true, extra: true, sort: true })),
    ...(manager ? [{ key: "actions", label: "Actions" }] : []),
  ];
  const cells = (person: PeopleRow) => {
    const row = records.get(person.ref);
    const word =
      person.state === "conflict" && row
        ? statusWord(row)
        : person.state && STATE_WORDS[person.state];
    const on = (person.teams.length ? person.teams : []).flatMap(
      (id) =>
        teams.get(id) ??
        (data?.teams ?? [])
          .filter((one) => one.id === id)
          .map((one) => ({ ...one, logo_emoji_id: null })),
    );
    return [
      <span key="number" className="office-players__plate">
        <Plate
          number={person.number}
          name={person.name}
          size={36}
          label={
            person.number ? `${person.name}, ${person.number}` : person.name
          }
        />
      </span>,
      <NameCell
        key="name"
        name={person.name}
        word={word || null}
        below={person.state === "conflict"}
        mark={<Letters letters={person.letters} />}
        onWord={wordStep(person)}
        under={person.positions}
        beside
        onOpen={() => open(person.ref)}
      />,
      // A missing sign says nothing without a guess: its place stays empty.
      <KnownFrom key="known" known={{ ...person.known, missing: null }} />,
      ...(several
        ? [
            on.length ? (
              <TeamCell key="team" teams={on} />
            ) : (
              person.team || orNone()
            ),
          ]
        : []),
      ...(plays ? [orNone(person.positions)] : []),
      ...(registered
        ? [
            person.registeredAt
              ? dayLabel(
                  person.registeredAt / 1000,
                  Date.now() / 1000,
                  data?.timeZone ?? "",
                )
              : orNone(),
          ]
        : []),
      ...(hollows
        ? [
            <HollowValue
              key="hollow"
              id={playerHollow({
                current_hollow: person.currentHollow ?? "",
                preferred_hollow: person.preferredHollow ?? "",
              } as never)}
              catalog={catalog ?? []}
            />,
          ]
        : []),
      ...(next ? [<Reply key="next" next={person.next ?? null} />] : []),
      ...stats.map(({ key }) => person.stats?.[key] ?? orNone()),
      ...(manager
        ? [
            row ? (
              hideOnly(person, row) ? (
                // A menu of one is the act itself.
                <IconButton
                  key="actions"
                  label={`${row.status === "ignored" ? "Unhide" : "Hide"} ${person.name}`}
                  disabled={write.isPending || !(row.personId || row.links[0])}
                  onClick={() =>
                    run({
                      action: "player-ignore",
                      subjects: [
                        row.personId
                          ? `person:${row.personId}`
                          : `league:${row.links[0]?.ref}`,
                      ],
                      clear: row.status === "ignored",
                    })
                  }
                >
                  {row.status === "ignored" ? (
                    <Eye aria-hidden />
                  ) : (
                    <EyeOff aria-hidden />
                  )}
                </IconButton>
              ) : (
                <RowMenu key="actions" label={`Actions for ${person.name}`}>
                  <PersonMenuItems
                    row={row}
                    unlinked={
                      person.known.discord === null || !person.known.league
                    }
                    busy={write.isPending}
                    run={run}
                    onLink={() => open(person.ref)}
                  />
                </RowMenu>
              )
            ) : null,
          ]
        : []),
    ];
  };
  /** Nothing to link and no team to hold a letter on. */
  const hideOnly = (person: PeopleRow, row: PlayerRow) =>
    person.known.discord !== null &&
    !!person.known.league &&
    !row.teams.length &&
    !row.leagueTeams.length;
  const clear = () => {
    change("");
    setPicked(new Set());
    to({ show: undefined, known: undefined, team: undefined, q: undefined });
  };
  // Whatever stands at the side has the one lime button.
  const beside = !!(pane || ref || joining);
  const online = useSignal().on;
  const refused = accessRefused(query.error ?? roster.error);
  const blank = !!data && !people.length && !text.trim() && !narrowed;
  return (
    <Place
      id="office-people"
      title="People"
      paint="snow"
      low
      sign={<Sign of="members" />}
      fact={data && (text.trim() ? `${data.total} of ${data.all}` : data.total)}
      action={
        <div className="office-players__do" data-holds-line>
          {(sharpening || manager) && (
            <Menu
              label="More"
              trigger={
                <IconButton label="More">
                  <Ellipsis aria-hidden />
                </IconButton>
              }
            >
              {blank &&
                sharpening &&
                manager &&
                (record?.teams.length ?? 0) > 0 && (
                  <MenuItem disabled={!online} onClick={() => show("add")}>
                    {PLAYER_ADD}
                  </MenuItem>
                )}
              {manager && (
                <MenuItem onClick={() => show("import")}>
                  Import positions
                </MenuItem>
              )}
              {sharpening && (
                <MenuItem disabled={!data || busy} onClick={startSync}>
                  <span className="office-players__option">
                    Sync members
                    {data?.sync?.completedAt && (
                      <small>
                        Synced{" "}
                        {when(data.sync.completedAt / 1000, data.timeZone)}
                      </small>
                    )}
                  </span>
                </MenuItem>
              )}
            </Menu>
          )}
          {/* In its place from the first moment, dimmed until the list is there. */}
          {!blank &&
            manager &&
            !refused &&
            (!record || record.teams.length > 0) && (
              <AddButton
                // What is chosen has the one lime button.
                variant={beside || chosen.length ? "secondary" : "primary"}
                disabled={!data || !record || !online}
                onClick={() => show("add")}
              >
                {PLAYER_ADD}
              </AddButton>
            )}
        </div>
      }
      wide
    >
      <Styles href={css} />
      <PersonCellStyles />
      <div
        className="office-players"
        data-tour="office-people"
        data-teams={several || undefined}
        data-menu={manager || undefined}
      >
        <span className="sr-only" aria-live="polite">
          {data && counted(data.total, "person", "people")}
        </span>
        {sharpening && busy && <InFlight>Syncing members</InFlight>}
        {sharpening && data?.sync?.error && (
          <Failure error={data.sync.error} retry={startSync} />
        )}
        {manager && data && (
          <AskedToJoin asks={asks} timeZone={data.timeZone} />
        )}
        {review && people.length > 0 && (
          <ul className="office-players__jobs">
            <Fault
              sign={<Sparkles />}
              name={counted(review.matches.length, "match", "matches")}
              action={
                <Button
                  disabled={write.isPending}
                  onClick={() => show({ kind: "all", review })}
                >
                  Review
                </Button>
              }
            />
          </ul>
        )}
        {!blank && (
          <PeopleFilters
            data={data}
            manager={manager}
            narrow={narrow}
            text={text}
            onText={(next) => {
              change(next);
              if (offset) to({ q: next || undefined }, true);
            }}
            apply={(next) =>
              to({
                show: undefined,
                known: undefined,
                team: undefined,
                ...next,
              })
            }
          ></PeopleFilters>
        )}
        {query.isError || roster.isError ? (
          <FailedRead
            what="people"
            error={query.error ?? roster.error}
            retry={() => {
              void query.refetch();
              void roster.refetch();
            }}
          />
        ) : !data ? (
          <LoadingRows what="people" />
        ) : !people.length ? (
          text.trim() || narrowed ? (
            <EmptyPage
              sign={<Sign of="members" />}
              action={
                <Button
                  onClick={
                    narrowed && text.trim()
                      ? () =>
                          to({
                            show: undefined,
                            known: undefined,
                            team: undefined,
                          })
                      : clear
                  }
                >
                  {!narrowed
                    ? "Clear search"
                    : text.trim()
                      ? "Search everybody"
                      : "Clear filters"}
                </Button>
              }
            >
              No players match
            </EmptyPage>
          ) : (
            <EmptyPage
              sign={<Sign of="members" />}
              action={
                sharpening ? (
                  <Button variant="primary" disabled={busy} onClick={startSync}>
                    Sync members
                  </Button>
                ) : manager && (record?.teams.length ?? 0) > 0 ? (
                  <AddButton
                    variant={beside ? "secondary" : "primary"}
                    disabled={!online}
                    onClick={() => show("add")}
                  >
                    {PLAYER_ADD}
                  </AddButton>
                ) : (
                  <Link
                    className={buttonClass({ variant: "primary" })}
                    to="/teams"
                    search={scopedSearch(route, guild)}
                  >
                    Teams
                  </Link>
                )
              }
            >
              No people yet
            </EmptyPage>
          )
        ) : (
          <div
            className="office-players__table"
            data-tour="office-player-selection"
          >
            <DataTable
              label="People"
              fold
              // Every row that was read stands: Load more is the one way to more.
              size={people.length}
              found={text}
              columns={columns}
              sort={
                sort
                  ? {
                      column: sort,
                      direction: dir === "desc" ? "descending" : "ascending",
                    }
                  : undefined
              }
              onSort={(next) => {
                const asked = mostFirst(sort, next);
                to({
                  sort: asked.column,
                  dir: asked.direction === "descending" ? "desc" : undefined,
                });
              }}
              selected={chosen.map(playerRef)}
              onSelect={manager ? select : undefined}
              onOpen={(id) => open(String(id))}
              bulk={
                <>
                  {chosen.length === 1 && (
                    <Button
                      className={canMatch ? "office-players__spare" : undefined}
                      onClick={join}
                    >
                      {JOIN_RECORDS}
                    </Button>
                  )}
                  <Button
                    disabled={write.isPending}
                    onClick={() => batch("player-ignore")}
                  >
                    {restoring ? "Unhide" : "Hide"}
                  </Button>
                  {canMatch && (
                    <>
                      <Button
                        className="office-players__spare"
                        disabled={write.isPending}
                        onClick={() => batch("player-dismiss")}
                      >
                        {DIFFERENT_PEOPLE}
                      </Button>
                      <Button
                        variant={beside ? "secondary" : "primary"}
                        disabled={write.isPending}
                        blocked={
                          chosen.every(conflicted)
                            ? "These matches conflict. Open one to choose"
                            : undefined
                        }
                        onClick={() => batch("player-link")}
                      >
                        {MATCH_ACCEPT}
                      </Button>
                      {/* A narrow bar is one line: what is pressed less is here. */}
                      <span className="office-players__rest">
                        <RowMenu label="More actions">
                          {chosen.length === 1 && (
                            <MenuItem onClick={join}>{JOIN_RECORDS}</MenuItem>
                          )}
                          <MenuItem
                            disabled={write.isPending}
                            onClick={() => batch("player-dismiss")}
                          >
                            {DIFFERENT_PEOPLE}
                          </MenuItem>
                        </RowMenu>
                      </span>
                    </>
                  )}
                </>
              }
              rows={people.map((person) => ({
                id: person.ref,
                name: person.name,
                className: person.personId
                  ? undefined
                  : "office-players__league",
                current: person.ref === ref,
                fixed: manager && !records.get(person.ref)?.personId,
                cells: cells(person),
              }))}
            />
          </div>
        )}
        {data &&
          !query.isError &&
          !roster.isError &&
          people.length < data.total && (
            <div className="office-players__more">
              <Button
                disabled={query.isPlaceholderData}
                onClick={() =>
                  to({ offset: String(offset + PEOPLE_PAGE) }, true, false)
                }
              >
                Load more
              </Button>
            </div>
          )}
        {pane === "import" && record && (
          <ImportPositions
            guild={guild}
            csrf={record?.csrf ?? ""}
            onClose={close}
          />
        )}
        {pane === "add" && record && record.teams.length > 0 && (
          <AddPlayer
            guild={guild}
            csrf={record?.csrf ?? ""}
            teams={record.teams}
            players={record.players}
            onPerson={(player) => open(playerRef(player))}
            selectedTeam={teams.get(narrow.team ?? "")?.id}
            leaving={adding}
            onClose={close}
          />
        )}
        {typeof pane === "object" && record && (
          <ReviewPane
            batch={pane}
            latest={review}
            players={record.players}
            conflicts={record.players.filter(
              (row) => row.status === "conflict",
            )}
            teams={teams}
            restoring={restoring}
            busy={write.isPending}
            error={write.error}
            refresh={() => void again()}
            submit={(payload) =>
              run(payload, () => {
                setPicked(new Set());
                close();
              })
            }
            onClose={close}
          />
        )}
        {joinRow && record && (
          <>
            <RosterStyles />
            <JoinPane
              key={joinRow.key}
              guild={guild}
              csrf={record.csrf ?? ""}
              row={joinRow}
              onClose={() => setJoining(undefined)}
            />
          </>
        )}
      </div>
    </Place>
  );
}
