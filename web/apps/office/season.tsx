import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { ArrowLeft, Ellipsis } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  Group,
  IconButton,
  Menu,
  MenuItem,
  Plate,
  SelectField,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  acceptMatches,
  EXEMPT,
  gamesOfMinimum,
  MARK_EXEMPT,
  NO_RULEBOOK,
  REMOVE_EXEMPTION,
  RULEBOOK,
  SEASON_TYPE,
  SEASON_TYPE_CHANGE,
  SEASON_TYPES,
} from "../../../src/copy";
import { ApiError } from "../../client";
import { PageBack } from "../../shell/back";
import { Place } from "../../shell/place";
import { Task } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { useScheduleWrite } from "../../team/schedule";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "./season.css?url";
import {
  Facts,
  type Removal,
  SeasonDecision,
  teamLinks,
} from "./season-decision";
import { Lanes, type SeasonData, seasonDates, useSeason } from "./season-lanes";
import { EmptyPage, FailedRead, LoadingRows } from "./states";

type Exempt = {
  teamId: string;
  personId: string;
  name: string;
  team: string;
  games: string;
};
type Dialog = "rename" | "start" | "removal" | { type: string } | Exempt;

export function SeasonPage() {
  const { guild, administrator, manager, enabledModules } = useWorkspace();
  const { seasonId } = useParams({ from: "/league/seasons/$seasonId" });
  const search = useSearch({ strict: false });
  const id = search.season ?? seasonId;
  const allowed = manager && enabledModules.includes("team");
  const query = useSeason(id, allowed);
  const navigate = useNavigate();
  const all = {
    to: "/league" as const,
    search: scopedSearch(search, guild, { part: "seasons", q: search.q }),
  };
  const back = (
    <Link className="button button--primary" {...all}>
      All seasons
    </Link>
  );
  const way = (go: () => void) => (
    <IconButton label="All seasons" onClick={go}>
      <ArrowLeft size={20} aria-hidden />
    </IconButton>
  );
  const state = (children: ReactNode) => (
    <Place
      id="league"
      title="Season"
      paint="snow"
      low
      way={way(() => void navigate(all))}
      sign={<Sign of="seasons" />}
    >
      <PageBack onBack={() => void navigate(all)} />
      <Styles href={css} />
      <div className="office-season">{children}</div>
    </Place>
  );
  if (!allowed)
    return state(
      <EmptyPage sign={<Sign of="seasons" />} action={back}>
        Season not found
      </EmptyPage>,
    );
  if (query.isPending) return state(<LoadingRows what="the season" />);
  // A failed reread keeps the page already read; a refusal does not.
  const refused =
    query.error instanceof ApiError &&
    [401, 403, 404].includes(query.error.status);
  if (query.error instanceof ApiError && query.error.status === 404)
    return state(
      <EmptyPage sign={<Sign of="seasons" />} action={back}>
        Season not found
      </EmptyPage>,
    );
  if (query.isError && (!query.data || refused))
    return state(
      <FailedRead
        what="the season"
        error={query.error}
        retry={() => void query.refetch()}
        action={
          query.error instanceof ApiError && query.error.status < 500
            ? back
            : undefined
        }
      />,
    );
  const data = query.data;
  if (
    data.guildId !== guild ||
    data.id !== seasonId ||
    (search.season && data.key !== id) ||
    (!administrator && data.removal?.deletedAt != null)
  )
    return state(
      <EmptyPage sign={<Sign of="seasons" />} action={back}>
        Season not found
      </EmptyPage>,
    );
  return (
    <Season
      key={`${guild}:${data.key}:${administrator}:${data.version}`}
      data={data}
      onBack={() => void navigate(all)}
      onRefresh={() => void query.refetch()}
    />
  );
}

function Season({
  data,
  onBack,
  onRefresh,
}: {
  data: SeasonData;
  onBack: () => void;
  onRefresh: () => void;
}) {
  const { guild, administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const write = useScheduleWrite(guild, data.csrf, "team-season");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [linked, setLinked] = useState(false);
  const show = (next: Dialog | null) => {
    write.reset();
    setDialog(next);
  };
  const close = () => show(null);
  const removal = administrator ? data.removal : undefined;
  const deleted = removal?.deletedAt != null;
  const open = data.status === "not-started";
  const archived = data.status === "archived";
  const suggestions = data.teams.filter((team) => team.suggestion).length;
  const send = (
    payload: object,
    done: string | ((saved: object) => string),
    after?: () => void,
  ) => {
    if (write.isPending || deleted) return;
    write.mutate(
      { ...payload, season: data.key, version: data.version },
      {
        onSuccess: (saved) => {
          toast(typeof done === "string" ? done : done(saved as object));
          after?.();
          setDialog(null);
        },
        onError: (error) => {
          if (!dialog) toast(error.message, "error");
        },
      },
    );
  };
  const games = data.schedule.reduce((sum, team) => sum + team.games, 0);
  const dates = seasonDates(
    data.firstGameAt ?? removal?.first ?? data.schedule[0]?.first ?? null,
    data.lastGameAt ?? removal?.last ?? data.schedule[0]?.last ?? null,
    data.timeZone,
  );
  const short = (data.playoff?.teams ?? [])
    .flatMap((team) =>
      team.minimumGames === null
        ? []
        : team.players
            .filter((player) => player.short || player.exempt !== null)
            .map((player) => ({
              team,
              player,
              minimum: team.minimumGames as number,
            })),
    )
    .sort(
      (a, b) =>
        Number(a.player.exempt !== null) - Number(b.player.exempt !== null),
    );
  const owing = short.filter((row) => row.player.exempt === null).length;
  const start = () => show("start");
  // The page's step, which gives way while a side or a question is open.
  const step = dialog ? undefined : "primary";
  const primary = deleted ? (
    <Button variant={step} onClick={() => show("removal")}>
      Restore season
    </Button>
  ) : open ? (
    <Button
      variant={step}
      disabled={write.isPending || !data.start.games}
      onClick={start}
    >
      Start season
    </Button>
  ) : null;
  const typed = typeof dialog === "object" ? dialog : null;
  const retype = typed && "type" in typed ? typed.type : null;
  const exempt = typed && "personId" in typed ? typed : null;
  const typeOf = (value?: string | null) =>
    SEASON_TYPES.find((type) => type.value === value)?.label;
  const asServer = `As the server: ${data.rules.server ?? NO_RULEBOOK}`;
  const retypeLabel = typeOf(retype);
  return (
    <div className="office-season__page">
      <Place
        id="league"
        title={data.name}
        paint="snow"
        low
        wide
        way={
          <IconButton label="All seasons" onClick={onBack}>
            <ArrowLeft size={20} aria-hidden />
          </IconButton>
        }
        sign={<Sign of="seasons" />}
        fact={[
          deleted ? "Deleted" : archived && "Past",
          data.source,
          games > 0 && !deleted && plural(games, "game"),
          dates,
        ]
          .filter(Boolean)
          .join(" · ")}
        action={
          <div
            className="office-season__do"
            data-step={primary ? true : undefined}
          >
            {!deleted && (
              <Menu
                label="More"
                trigger={
                  <IconButton label="More">
                    <Ellipsis aria-hidden />
                  </IconButton>
                }
              >
                <MenuItem onClick={() => show("rename")}>Rename</MenuItem>
                {removal && (
                  <MenuItem destructive onClick={() => show("removal")}>
                    Delete season
                  </MenuItem>
                )}
              </Menu>
            )}
            {primary}
          </div>
        }
      >
        <Styles href={css} />
        <PageBack onBack={onBack} />
        <div className="office-season">
          {removal && deleted ? (
            <Deleted removal={removal} timeZone={data.timeZone} />
          ) : (
            <Group
              name="Teams"
              fact={String(data.teams.length)}
              action={
                open && suggestions > 0 ? (
                  <Button
                    disabled={write.isPending}
                    onClick={() =>
                      send(
                        { action: "season-link" },
                        (saved) =>
                          `${plural("linked" in saved ? Number(saved.linked) : suggestions, "team")} linked.`,
                        () => setLinked(true),
                      )
                    }
                  >
                    {acceptMatches(suggestions)}
                  </Button>
                ) : undefined
              }
            >
              {data.teams.length || data.schedule.length ? (
                <Lanes
                  data={data}
                  fresh={linked}
                  act={(team) => (
                    <Link
                      className={buttonClass({})}
                      to="/teams/$teamId"
                      params={{ teamId: team.id }}
                      search={scopedSearch(search, guild)}
                    >
                      Link
                    </Link>
                  )}
                />
              ) : (
                <Empty
                  action={
                    open ? (
                      <Link
                        className={buttonClass({})}
                        to="/settings/$section"
                        params={{ section: "teams" }}
                        search={scopedSearch(search, guild, { part: "league" })}
                      >
                        Link a team
                      </Link>
                    ) : undefined
                  }
                >
                  No teams in this season
                </Empty>
              )}
            </Group>
          )}
          <div className="office-season__feet">
            {short.length > 0 && !deleted && (
              <Group name="Short for playoffs" fact={String(owing)}>
                <ul className="office-season__short">
                  {short.map(({ team, player, minimum }) => (
                    <li key={`${team.teamId}:${player.personId}`}>
                      <Plate
                        number={player.number}
                        name={player.name}
                        size={34}
                      />
                      <span className="office-season__short-who">
                        <b>{player.name}</b>
                        <small>{team.name}</small>
                      </span>
                      <span className="office-season__short-ticks" aria-hidden>
                        {Array.from({ length: minimum }, (_, spot) => (
                          <i
                            // biome-ignore lint/suspicious/noArrayIndexKey: the games are a fixed count
                            key={spot}
                            data-on={spot < player.skaterGames || undefined}
                          />
                        ))}
                      </span>
                      <span className="office-season__short-count">
                        {player.exempt !== null ? (
                          EXEMPT
                        ) : (
                          <>
                            <span aria-hidden>
                              {player.skaterGames} of {minimum}
                            </span>
                            <span className="sr-only">
                              {gamesOfMinimum(player.skaterGames, minimum)}
                            </span>
                          </>
                        )}
                      </span>
                      {!archived && (
                        <Button
                          disabled={write.isPending}
                          onClick={() =>
                            player.exempt !== null
                              ? send(
                                  {
                                    action: "season-unexempt",
                                    teamId: team.teamId,
                                    personId: player.personId,
                                  },
                                  `${player.name} is no longer exempt.`,
                                )
                              : show({
                                  teamId: team.teamId,
                                  personId: player.personId,
                                  name: player.name,
                                  team: team.name,
                                  games: `${player.skaterGames} of ${minimum}`,
                                })
                          }
                        >
                          {player.exempt !== null
                            ? REMOVE_EXEMPTION
                            : MARK_EXEMPT}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </Group>
            )}
            {!deleted &&
              (data.playoff?.seasonType ||
                data.rules.options.length > 0 ||
                (!archived && data.playoff)) && (
                <Group name="Type and rules">
                  {archived ? (
                    <Facts
                      rows={[
                        [SEASON_TYPE, typeOf(data.playoff?.seasonType) ?? ""],
                        [
                          RULEBOOK,
                          data.rules.options.length
                            ? (data.rules.options.find(
                                (set) => set.id === data.rules.value,
                              )?.name ?? asServer)
                            : "",
                        ],
                      ]}
                    />
                  ) : (
                    <div className="office-season__set">
                      {data.playoff && (
                        <SelectField
                          label={SEASON_TYPE}
                          empty="Not set"
                          value={data.playoff.seasonType ?? ""}
                          disabled={write.isPending}
                          options={SEASON_TYPES.map((type) => ({
                            value: type.value,
                            label: type.label,
                          }))}
                          onValueChange={(value) => {
                            if (value === (data.playoff?.seasonType ?? ""))
                              return;
                            if (games) show({ type: value });
                            else
                              send(
                                { action: "season-type", type: value },
                                "Season type saved.",
                              );
                          }}
                        />
                      )}
                      {data.rules.options.length > 0 && (
                        <SelectField
                          label={RULEBOOK}
                          empty={asServer}
                          value={data.rules.value ?? ""}
                          disabled={write.isPending}
                          options={data.rules.options.map((set) => ({
                            value: set.id,
                            label: set.name,
                          }))}
                          onValueChange={(value) => {
                            if (value === (data.rules.value ?? "")) return;
                            send(
                              { action: "season-rules", setId: value || null },
                              "Rulebook saved.",
                            );
                          }}
                        />
                      )}
                    </div>
                  )}
                </Group>
              )}
          </div>
        </div>
        {retype !== null && (
          <ConfirmDialog
            title={retype ? `Change to ${retypeLabel}?` : "Clear season type?"}
            confirm={retype ? "Change" : "Clear"}
            cancel={
              data.playoff?.seasonType
                ? `Keep ${typeOf(data.playoff.seasonType)}`
                : "Cancel"
            }
            tone="primary"
            onClose={close}
            onConfirm={() =>
              send(
                { action: "season-type", type: retype },
                "Season type saved.",
              )
            }
            busy={write.isPending}
            error={write.error}
          >
            <p>{SEASON_TYPE_CHANGE}</p>
          </ConfirmDialog>
        )}
        {exempt && (
          <ConfirmDialog
            title={`Mark ${exempt.name} exempt?`}
            confirm={MARK_EXEMPT}
            cancel="Cancel"
            tone="primary"
            onClose={close}
            onConfirm={() =>
              send(
                {
                  action: "season-exempt",
                  teamId: exempt.teamId,
                  personId: exempt.personId,
                },
                `${exempt.name} marked exempt.`,
              )
            }
            busy={write.isPending}
            error={write.error}
          >
            <Facts
              rows={[
                ["Team", exempt.team],
                ["Played", exempt.games],
              ]}
            />
          </ConfirmDialog>
        )}
        {dialog === "start" && !deleted && open && (
          <ConfirmDialog
            title={`Start ${data.name}?`}
            confirm="Start season"
            cancel="Cancel"
            tone="primary"
            onClose={close}
            onConfirm={() =>
              send({ action: "season-start" }, (saved) =>
                "started" in saved && saved.started === false
                  ? "Already started."
                  : `${data.name} started.`,
              )
            }
            busy={write.isPending}
            disabled={!data.start.games}
            error={write.error}
          >
            <Facts
              rows={[
                [
                  "Schedule",
                  `${plural(data.start.games, "game")}, ${plural(data.start.teams, "team")}`,
                ],
                [
                  "Discord",
                  `${plural(data.start.posts, "post")} in ${plural(data.start.channels, "channel")}`,
                ],
                [
                  data.start.previousLeft?.name ?? "Last season",
                  data.start.previousLeft
                    ? `${plural(data.start.previousLeft.games, "game")} left`
                    : "",
                ],
              ]}
            />
          </ConfirmDialog>
        )}
        {dialog === "rename" && !deleted && (
          <Rename
            name={data.name}
            busy={write.isPending}
            error={write.error}
            onClose={close}
            onSave={(name) =>
              send({ action: "season-name", name }, "Season renamed.")
            }
          />
        )}
        {dialog === "removal" && removal && (
          <SeasonDecision
            key={removal.token}
            data={data}
            preview={removal}
            onClose={close}
            onRefresh={onRefresh}
          />
        )}
      </Place>
    </div>
  );
}

function Deleted({
  removal,
  timeZone,
}: {
  removal: Removal;
  timeZone: string;
}) {
  return (
    <Group name="Season" className="office-season__gone">
      <Facts
        rows={[
          ["Team links", teamLinks(removal)],
          [
            "Deleted",
            [
              seasonDates(removal.deletedAt, removal.deletedAt, timeZone),
              removal.deletedBy && `by ${removal.deletedBy}`,
            ]
              .filter(Boolean)
              .join(" "),
          ],
          [
            "Schedule",
            `${plural(removal.games, "game")}, ${plural(removal.teams.length, "team")}`,
          ],
          ["Teams", removal.teams.join(", ")],
        ]}
      />
    </Group>
  );
}

function Rename({
  name,
  busy,
  error,
  onClose,
  onSave,
}: {
  name: string;
  busy: boolean;
  error: Error | null;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const initial = name.length <= 40 ? name : "";
  const [value, setValue] = useState(initial);
  const changed = value.trim() !== "" && value.trim() !== name;
  return (
    <Task
      links
      title="Rename season"
      onClose={onClose}
      busy={busy}
      unsaved={value !== initial}
      footer={
        <Button
          type="submit"
          form="office-season-name"
          variant="primary"
          wide
          disabled={!changed || busy}
        >
          Save
        </Button>
      }
    >
      <Form
        id="office-season-name"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed && !busy) onSave(value.trim());
        }}
      >
        <Field label="Name for players and staff" error={error?.message}>
          <input
            required
            maxLength={40}
            value={value}
            placeholder={name}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
      </Form>
    </Task>
  );
}
