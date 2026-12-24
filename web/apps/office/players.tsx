import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AddButton,
  Button,
  DataTable,
  Empty,
  IconButton,
  Menu,
  MenuItem,
  Plate,
  toast,
} from "../../../packages/ui/src";
import { counted, JOIN_RECORDS, NO_REPLY, PLAYER_ADD } from "../../../src/copy";
import { answerWord } from "../../../src/core/answers";
import type { PlayerRow } from "../../../src/team/players";
import { ApiError, workspaceKey } from "../../client";
import { QueryFailure } from "../../dashboard";
import { RosterStyles, useRosterDenial } from "../../office-roster";
import { Place } from "../../shell/place";
import type { Leaving } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Pending } from "../../ui";
import { usePageDetail, usePageQuery } from "../../use-page-search";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AddPlayer } from "./add-player";
import { ImportPositions } from "./import";
import { JoinPane } from "./join";
import { useSwap } from "./parts/office-pane";
import {
  NameCell,
  orNone,
  PersonCellStyles,
  TeamCell,
} from "./parts/person-cells";
import { PersonPane } from "./person";
import { PlayerFilters } from "./player-filters";
import css from "./players.css?url";
import {
  type Batch,
  type Bulk,
  conflicted,
  FROM_ROSTER,
  found,
  leagueWords,
  matchVerb,
  type Order,
  ordered,
  type PlayersView,
  paneStep,
  playerName,
  playerRef,
  STATUSES,
  selectionKey,
  statusWord,
  teamIds,
} from "./players-list";
import { playersQuery } from "./players-query";
import { ReviewPane } from "./review";

const COLUMNS = [
  { key: "number", label: "No.", sort: true },
  { key: "name", label: "Name", sort: true },
  { key: "team", label: "Team" },
  { key: "plays", label: "Plays" },
  { key: "discord", label: "Discord" },
  { key: "next", label: "Next game" },
  { key: "games", label: "Games", num: true },
  { key: "goals", label: "Goals", num: true },
  { key: "assists", label: "Assists", num: true },
];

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

function Frame({
  fact,
  action,
  children,
}: {
  fact?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Place
      id="office-players"
      title="Players"
      paint="snow"
      low
      sign={<Sign of="people" />}
      fact={fact}
      action={
        action && (
          <div className="office-players__do" data-holds-line>
            {action}
          </div>
        )
      }
      wide
    >
      <Styles href={css} />
      <PersonCellStyles />
      <div className="office-players">{children}</div>
    </Place>
  );
}

export function PlayersPage() {
  const { guild, manager } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const team = search.team === "all" ? "" : (search.team ?? "");
  const status =
    STATUSES.find((option) => option.value === search.status)?.value ?? "";
  const q = search.q ?? "";
  const query = useQuery({
    ...playersQuery(guild, team, status),
    enabled: manager,
    placeholderData: (previous) =>
      previous?.guildId === guild && previous.manager ? previous : undefined,
  });
  // What each chip would show comes from the whole club.
  const all = useQuery({
    ...playersQuery(guild, "", ""),
    enabled: manager && !!(team || status),
  });
  const { data } = query;
  const invalidTeam =
    !!team &&
    team !== "none" &&
    !query.isPlaceholderData &&
    !!data &&
    !data.teams.some((row) => row.id === team);
  const invalidStatus =
    FROM_ROSTER.includes(status) && !!data && !data.league.roster;
  const apply = useCallback(
    (nextTeam: string, nextStatus: string, text: string, replace = false) =>
      void navigate({
        to: "/players",
        replace,
        search: scopedSearch(search, guild, {
          team: nextTeam || undefined,
          status: nextStatus || undefined,
          q: text || undefined,
        }),
      }),
    [navigate, search, guild],
  );
  useEffect(() => {
    if (invalidTeam || invalidStatus)
      apply(invalidTeam ? "" : team, invalidStatus ? "" : status, q, true);
  }, [invalidTeam, invalidStatus, team, status, q, apply]);
  if (query.isError || !manager || !data)
    return (
      <Frame>
        {query.isError || !manager ? (
          <QueryFailure
            error={query.error ?? new Error("Players unavailable.")}
            retry={() => void query.refetch()}
          />
        ) : (
          <Pending />
        )}
      </Frame>
    );
  return (
    <Players
      key={guild}
      data={data}
      everyone={(team || status ? all.data : data)?.players}
      filtering={query.isPlaceholderData || invalidTeam || invalidStatus}
      team={team}
      status={status}
      apply={apply}
      refresh={async () => (await query.refetch()).data}
    />
  );
}

function Players({
  data,
  everyone,
  filtering,
  team,
  status,
  apply,
  refresh,
}: {
  data: PlayersView;
  everyone?: PlayerRow[];
  filtering: boolean;
  team: string;
  status: string;
  apply(team: string, status: string, text: string, replace?: boolean): void;
  refresh(): Promise<PlayersView | undefined>;
}) {
  const { guild } = useWorkspace();
  const route = useSearch({ strict: false });
  const client = useQueryClient();
  const denied = useRosterDenial(guild, "team-players");
  const write = useWrite(guild, data.csrf, "team");
  const { text, change } = usePageQuery();
  const detail = usePageDetail("player");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [order, setOrder] = useState<Order>(null);
  const [pane, setPane] = useState<"add" | "import" | Batch>();
  const [joining, setJoining] = useState<string>();
  // A selection belongs to the list it was made in.
  const filter = `${team}:${status}`;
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
    () => new Map(data.teams.map((item) => [item.id, item])),
    [data.teams],
  );
  const shown = useMemo(
    () => (filtering ? [] : ordered(found(data.players, text), order)),
    [data.players, text, order, filtering],
  );
  const chosen = shown.filter(
    (row) => row.personId && picked.has(selectionKey(row)),
  );
  const run = (payload: object, done?: () => void) => {
    if (write.isPending || filtering) return;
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
    const next = shown.filter((row) => row.personId && ids.includes(row.key));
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
    const now = await refresh();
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
  const { swap, Held } = useSwap();
  const open = (row: PlayerRow) => {
    const next = () =>
      show(undefined, () =>
        detail.open(playerRef(row), { q: text || undefined }),
      );
    if (playerRef(row) === detail.value) next();
    else swap(next);
  };
  const openRow =
    !filtering && detail.value
      ? data.players.find((row) => playerRef(row) === detail.value)
      : undefined;
  // An old link to a player who has since gone.
  const gone =
    !!detail.value &&
    !!everyone &&
    !everyone.some((row) => playerRef(row) === detail.value);
  const joinRow = data.players.find((row) => row.key === joining);
  const review = data.matchReview?.matches.length
    ? data.matchReview
    : undefined;
  const canMatch = chosen.some((row) => row.suggestions.length > 0);
  const restoring = status === "ignored";
  const several = data.teams.length > 1;
  const bare = team && !status && !text.trim() ? teams.get(team) : undefined;
  const clear = () => {
    change("");
    drop();
    apply("", "", "");
  };
  return (
    <Frame
      fact={filtering ? undefined : shown.length}
      action={
        <>
          <Menu
            label="More"
            trigger={
              <IconButton label="More" disabled={filtering}>
                <Ellipsis aria-hidden />
              </IconButton>
            }
          >
            <MenuItem onClick={() => show("import")}>Import positions</MenuItem>
          </Menu>
          {data.teams.length > 0 && (
            <AddButton
              variant={pane ? "secondary" : "primary"}
              disabled={filtering}
              onClick={() => show("add")}
            >
              {PLAYER_ADD}
            </AddButton>
          )}
        </>
      }
    >
      <span className="sr-only" aria-live="polite">
        {!filtering && counted(shown.length, "player")}
      </span>
      <PlayerFilters
        data={data}
        everyone={everyone}
        team={team}
        status={status}
        text={text}
        onText={(value) => {
          change(value);
          drop();
        }}
        apply={(nextTeam, nextStatus) => apply(nextTeam, nextStatus, text)}
      >
        {review && (
          <Button
            disabled={filtering || write.isPending}
            onClick={() => show({ kind: "all", review })}
          >
            Accept {counted(review.matches.length, "match", "matches")}
          </Button>
        )}
      </PlayerFilters>
      {gone && (
        <Empty action={<Button onClick={detail.close}>Close</Button>}>
          Player not found
        </Empty>
      )}
      {filtering ? (
        <Pending />
      ) : shown.length === 0 ? (
        !bare && (text.trim() || team || status) ? (
          <Empty action={<Button onClick={clear}>Clear filters</Button>}>
            No matching players
          </Empty>
        ) : (
          <Empty
            action={
              data.teams.length === 0 ? (
                <Link
                  className="button"
                  to="/teams"
                  search={scopedSearch(route, guild)}
                >
                  Teams
                </Link>
              ) : (
                bare && (
                  <Link
                    className="button"
                    to="/teams/$teamId"
                    params={{ teamId: bare.id }}
                    search={scopedSearch(route, guild)}
                  >
                    {`Open ${bare.name}`}
                  </Link>
                )
              )
            }
          >
            {bare ? `No players on ${bare.name}` : "No players"}
          </Empty>
        )
      ) : (
        <div
          className="office-players__table"
          data-teams={several || undefined}
          data-tour="office-player-selection"
        >
          <DataTable
            label="Players"
            found={text}
            columns={COLUMNS.filter((one) => several || one.key !== "team")}
            sort={order ?? undefined}
            onSort={setOrder}
            selected={chosen.map((row) => row.key)}
            onSelect={select}
            onOpen={(key) => {
              const row = shown.find((one) => one.key === key);
              if (row) open(row);
            }}
            bulk={
              <>
                {chosen.length === 1 && (
                  <Button
                    onClick={() => {
                      show();
                      setJoining(chosen[0]?.key);
                    }}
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
                      disabled={write.isPending}
                      onClick={() => batch("player-dismiss")}
                    >
                      Dismiss
                    </Button>
                    <Button
                      variant={pane ? "secondary" : "primary"}
                      disabled={write.isPending || chosen.every(conflicted)}
                      onClick={() => batch("player-link")}
                    >
                      {matchVerb(
                        chosen
                          .filter((row) => !conflicted(row))
                          .map((row) => row.suggestions.some((s) => s.claim)),
                      )}
                    </Button>
                  </>
                )}
              </>
            }
            rows={shown.map((row) => {
              const name = playerName(row);
              const league = row.links[0];
              return {
                id: row.key,
                name,
                className: row.personId ? undefined : "office-players__league",
                current: row === openRow,
                fixed: !row.personId,
                cells: [
                  <span key="number" className="office-players__plate">
                    <Plate
                      number={row.number}
                      size={36}
                      label={row.number ? `${name}, ${row.number}` : name}
                    />
                    <Letters letters={row.letters} />
                  </span>,
                  <NameCell
                    key="name"
                    name={name}
                    word={statusWord(row)}
                    under={
                      (league && leagueWords(row, league)) || row.positions
                    }
                    onOpen={() => open(row)}
                  />,
                  ...(several
                    ? [
                        <TeamCell
                          key="team"
                          teams={teamIds(row).flatMap(
                            (id) => teams.get(id) ?? [],
                          )}
                        />,
                      ]
                    : []),
                  orNone(row.positions),
                  orNone(row.discord?.name),
                  <Reply key="next" next={row.next} />,
                  row.stats?.games ?? orNone(),
                  row.stats?.goals ?? orNone(),
                  row.stats?.assists ?? orNone(),
                ],
              };
            })}
          />
        </div>
      )}
      {pane === "import" && (
        <ImportPositions guild={guild} csrf={data.csrf} onClose={close} />
      )}
      {pane === "add" && data.teams.length > 0 && (
        <AddPlayer
          guild={guild}
          csrf={data.csrf}
          teams={data.teams}
          selectedTeam={teams.get(team)?.id}
          leaving={adding}
          onClose={close}
        />
      )}
      {typeof pane === "object" && (
        <ReviewPane
          batch={pane}
          latest={review}
          players={data.players}
          conflicts={(everyone ?? []).filter(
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
      {(joinRow || openRow) && <RosterStyles />}
      {joinRow && (
        <JoinPane
          key={joinRow.key}
          guild={guild}
          csrf={data.csrf}
          row={joinRow}
          onClose={() => setJoining(undefined)}
        />
      )}
      {openRow && !joinRow && (
        <Held>
          <PersonPane
            key={selectionKey(openRow)}
            row={openRow}
            data={data}
            error={write.error}
            reset={write.reset}
            teams={teams}
            busy={write.isPending}
            run={run}
            onJoin={() => {
              write.reset();
              setJoining(openRow.key);
            }}
            onClose={detail.close}
          />
        </Held>
      )}
    </Frame>
  );
}
