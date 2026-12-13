import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { CalendarDays, ChevronLeft, ClipboardList, Trophy } from "lucide-react";
import { useState } from "react";
import {
  acceptMatches,
  EXEMPT,
  gamesOfMinimum,
  MARK_EXEMPT,
  REMOVE_EXEMPTION,
  SEASON_TYPE,
  SEASON_TYPE_CHANGE,
  SEASON_TYPES,
  SHORT_FOR_PLAYOFFS,
} from "../../src/copy";
import type { SeasonView } from "../../src/team/season";
import { Crest, FactsRow, JerseyDisc } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryFailure } from "../dashboard";
import { ListRow, PageActions, RowList } from "../list";
import { RowMenuItem } from "../row-menu";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  Modal,
  PageHeading,
  Panel,
  Pending,
  SelectField,
  StatusBadge,
  toast,
} from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";
import { plural } from "./format";
import { useScheduleWrite } from "./schedule";
import { SeasonDecision, SeasonImpact } from "./season-decision";
import { LeagueStyles, seasonDates } from "./season-list";

type View = SeasonView & { timeZone: string; csrf: string; guildId: string };
type Dialog =
  | "rename"
  | "start"
  | "removal"
  | { type: string }
  | {
      teamId: string;
      personId: string;
      name: string;
      team: string;
      games: string;
    };

export function SeasonPage() {
  const { guild, administrator, manager, enabledModules } = useWorkspace();
  const { seasonId } = useParams({ from: "/league/seasons/$seasonId" });
  const search = useSearch({ strict: false });
  const id = search.season ?? seasonId;
  const allowed = manager && enabledModules.includes("team");
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-season", id, administrator],
    enabled: allowed,
    queryFn: ({ signal }) =>
      get<View>("/api/team/season", { guild, values: { id }, signal }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  const back = (
    <Link
      className="button"
      to="/league"
      search={scopedSearch(search, guild, { part: "seasons", q: search.q })}
    >
      All seasons
    </Link>
  );
  if (!allowed) return <Empty>Season unavailable.</Empty>;
  if (query.isPending) return <Pending page />;
  if (query.isError)
    return (
      <QueryFailure
        error={query.error}
        retry={() => void query.refetch()}
        action={
          query.error instanceof ApiError && query.error.status < 500
            ? back
            : undefined
        }
      />
    );
  const data = query.data;
  if (
    data.guildId !== guild ||
    data.id !== seasonId ||
    (search.season && data.key !== id) ||
    (!administrator && data.removal?.deletedAt != null)
  )
    return <Empty action={back}>Season unavailable.</Empty>;
  return (
    <Season
      key={`${guild}:${data.key}:${administrator}:${data.version}`}
      data={data}
      onRefresh={() => void query.refetch()}
    />
  );
}

function Season({ data, onRefresh }: { data: View; onRefresh: () => void }) {
  const { guild, administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const write = useScheduleWrite(guild, data.csrf, "team-season");
  const [dialog, setDialog] = useState<Dialog | null>(null);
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
    done: string | ((saved: { started?: boolean }) => string),
  ) => {
    if (write.isPending || deleted) return;
    write.mutate(
      { ...payload, season: data.key, version: data.version },
      {
        onSuccess: (saved) => {
          toast(typeof done === "string" ? done : done(saved));
          setDialog(null);
        },
        onError: (error) => {
          if (!dialog) toast(error.message, "error");
        },
      },
    );
  };
  const before = data.previous?.name ?? null;
  const logoOf = (id: string) =>
    data.teams.find((team) => team.id === id)?.logo ?? null;
  const short = (data.playoff?.teams ?? [])
    .flatMap((team) => {
      const minimum = team.minimumGames;
      return minimum === null
        ? []
        : team.players
            .filter((player) => player.short || player.exempt !== null)
            .map((player) => ({ ...player, team, minimum }));
    })
    .sort((a, b) => Number(a.exempt !== null) - Number(b.exempt !== null));
  const games = data.schedule.reduce((count, team) => count + team.games, 0);
  const dates = seasonDates(data.firstGameAt, data.lastGameAt, data.timeZone);
  const startDisabled = write.isPending || !data.start.games;
  const primary = deleted ? (
    <Button variant="primary" onClick={() => show("removal")}>
      Restore season
    </Button>
  ) : open ? (
    <Button
      variant="primary"
      disabled={startDisabled}
      onClick={() => show("start")}
    >
      Start season
    </Button>
  ) : undefined;
  const dialogProps = {
    busy: write.isPending,
    error: write.error,
    onClose: close,
  };
  const choice = dialog && typeof dialog === "object" ? dialog : null;
  return (
    <div className="office-season">
      <LeagueStyles />
      <div className="season-heading">
        <Link
          className="button button--quiet"
          to="/league"
          search={scopedSearch(search, guild, { part: "seasons", q: search.q })}
          aria-label="All seasons"
        >
          <ChevronLeft size={22} aria-hidden />
        </Link>
        <PageHeading title={data.name}>
          <PageActions primary={primary}>
            {!deleted && (
              <RowMenuItem
                disabled={write.isPending}
                onClick={() => show("rename")}
              >
                Rename
              </RowMenuItem>
            )}
            {removal && !deleted && (
              <RowMenuItem
                destructive
                disabled={write.isPending}
                onClick={() => show("removal")}
              >
                Delete season
              </RowMenuItem>
            )}
          </PageActions>
        </PageHeading>
      </div>
      <div className="stack league-desk">
        <FactsRow
          leading={
            deleted ? (
              <Badge>Deleted</Badge>
            ) : archived ? (
              <Badge>Ended</Badge>
            ) : undefined
          }
          items={[
            { icon: Trophy, text: data.source ?? "" },
            {
              icon: CalendarDays,
              text: data.schedule.length === 1 && !deleted ? "" : dates,
            },
            {
              icon: ClipboardList,
              text:
                data.schedule.length > 1 && !deleted
                  ? plural(games, "game")
                  : "",
            },
          ]}
        />
        {deleted && removal ? (
          <section className="season-record">
            <SeasonImpact preview={removal} />
            <p>
              {removal.connected
                ? plural(removal.connected, "current team link")
                : "No current team links"}
            </p>
          </section>
        ) : (
          <>
            <div className="league-columns">
              <Panel
                title="Teams"
                className="season-teams"
                actions={
                  open && suggestions > 0 ? (
                    <Button
                      disabled={write.isPending}
                      onClick={() =>
                        send(
                          { action: "season-link" },
                          (saved) =>
                            `${plural("linked" in saved ? Number(saved.linked) : suggestions, "team")} linked.`,
                        )
                      }
                    >
                      {acceptMatches(suggestions)}
                    </Button>
                  ) : undefined
                }
              >
                {!data.teams.length ? (
                  <Empty
                    action={
                      open ? (
                        <Link
                          className="button"
                          to="/settings/$section"
                          params={{ section: "teams" }}
                          search={scopedSearch(search, guild, {
                            part: "league",
                          })}
                        >
                          Link a team
                        </Link>
                      ) : undefined
                    }
                  >
                    No teams linked to this season.
                  </Empty>
                ) : (
                  <RowList
                    label="Teams"
                    cells={{
                      lead: true,
                      badge: true,
                      action: true,
                      last: true,
                    }}
                  >
                    {data.teams.map((team) => {
                      const link = {
                        to: "/teams/$teamId" as const,
                        params: { teamId: team.id },
                        search: scopedSearch(search, guild),
                      };
                      return (
                        <ListRow
                          key={team.id}
                          className="list-row--wrap"
                          lead={
                            <Crest
                              team={{ name: team.name, logoUrl: team.logo }}
                              size={32}
                              decorative
                            />
                          }
                          name={team.name}
                          open={
                            !team.missing || archived ? (
                              <Link {...link} />
                            ) : undefined
                          }
                          meta={
                            team.current
                              ? team.current === team.name
                                ? null
                                : team.current
                              : team.suggestion
                                ? `${team.suggestion} suggested`
                                : team.previous && before
                                  ? `${team.previous} in ${before}`
                                  : team.previous
                          }
                          badge={
                            team.suggestion ? (
                              <StatusBadge status="not-linked" />
                            ) : team.missing ? (
                              <StatusBadge status="not-in-season" />
                            ) : null
                          }
                          action={
                            team.missing && !archived ? (
                              <Link
                                className="button button--secondary"
                                {...link}
                              >
                                Link
                              </Link>
                            ) : null
                          }
                        />
                      );
                    })}
                  </RowList>
                )}
              </Panel>
              <Panel title="Schedule" className="season-schedule">
                {archived ? (
                  <dl className="season-summary">
                    {data.playoff?.seasonType && (
                      <div>
                        <dt>{SEASON_TYPE}</dt>
                        <dd>
                          {SEASON_TYPES.find(
                            (item) => item.value === data.playoff?.seasonType,
                          )?.label ?? "Not set"}
                        </dd>
                      </div>
                    )}
                    {data.rules.options.length > 0 && (
                      <div>
                        <dt>Rules</dt>
                        <dd>
                          {data.rules.options.find(
                            (item) => item.id === data.rules.value,
                          )?.name ?? "No rules"}
                        </dd>
                      </div>
                    )}
                  </dl>
                ) : (
                  (data.playoff || data.rules.options.length > 0) && (
                    <div className="season-settings">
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
                          label="Rules"
                          empty="No rules"
                          value={data.rules.value ?? ""}
                          disabled={write.isPending}
                          options={data.rules.options.map((set) => ({
                            value: set.id,
                            label: set.name,
                          }))}
                          onValueChange={(value) =>
                            send(
                              { action: "season-rules", setId: value || null },
                              "Rules saved.",
                            )
                          }
                        />
                      )}
                    </div>
                  )
                )}
                {!data.schedule.length ? (
                  <Empty>No games yet.</Empty>
                ) : (
                  <RowList
                    label="Schedule"
                    cells={{ lead: data.schedule.length > 1, badge: true }}
                  >
                    {data.schedule.map((team) => (
                      <ListRow
                        key={team.teamId}
                        className="list-row--wrap"
                        lead={
                          <Crest
                            team={{
                              name: team.name,
                              logoUrl: logoOf(team.teamId),
                            }}
                            size={32}
                            decorative
                          />
                        }
                        name={
                          data.schedule.length > 1
                            ? team.name
                            : plural(team.games, "game")
                        }
                        meta={[
                          data.schedule.length > 1
                            ? plural(team.games, "game")
                            : null,
                          seasonDates(team.first, team.last, data.timeZone),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        badge={
                          team.overlaps > 0 ? (
                            <Badge tone="warning">
                              {plural(team.overlaps, "overlap")}
                            </Badge>
                          ) : null
                        }
                      />
                    ))}
                  </RowList>
                )}
              </Panel>
            </div>
            {short.length > 0 && (
              <Panel title={SHORT_FOR_PLAYOFFS} className="season-playoffs">
                <RowList
                  label={SHORT_FOR_PLAYOFFS}
                  cells={{ lead: true, badge: true, action: !archived }}
                >
                  {short.map((player) => (
                    <ListRow
                      key={`${player.team.teamId}:${player.personId}`}
                      className="list-row--wrap"
                      lead={<JerseyDisc number={player.number} size={32} />}
                      name={player.name}
                      meta={
                        <>
                          {data.playoff && data.playoff.teams.length > 1 && (
                            <span>{player.team.name}</span>
                          )}
                          <span>
                            {gamesOfMinimum(player.skaterGames, player.minimum)}
                          </span>
                        </>
                      }
                      badge={
                        player.exempt !== null ? <Badge>{EXEMPT}</Badge> : null
                      }
                      action={
                        player.exempt !== null ? (
                          <Button
                            disabled={write.isPending}
                            onClick={() =>
                              send(
                                {
                                  action: "season-unexempt",
                                  teamId: player.team.teamId,
                                  personId: player.personId,
                                },
                                `${player.name} is no longer exempt.`,
                              )
                            }
                          >
                            {REMOVE_EXEMPTION}
                          </Button>
                        ) : (
                          <Button
                            disabled={write.isPending}
                            onClick={() =>
                              show({
                                teamId: player.team.teamId,
                                personId: player.personId,
                                name: player.name,
                                team: player.team.name,
                                games: gamesOfMinimum(
                                  player.skaterGames,
                                  player.minimum,
                                ),
                              })
                            }
                          >
                            {MARK_EXEMPT}
                          </Button>
                        )
                      }
                    />
                  ))}
                </RowList>
              </Panel>
            )}
          </>
        )}
      </div>
      {dialog === "removal" && removal && (
        <SeasonDecision
          key={removal.token}
          data={data}
          preview={removal}
          onClose={close}
          onRefresh={onRefresh}
        />
      )}
      {choice && "type" in choice && !archived && !deleted && (
        <ConfirmDialog
          {...dialogProps}
          title={
            choice.type
              ? `Change to ${SEASON_TYPES.find((type) => type.value === choice.type)?.label ?? ""}?`
              : "Clear season type?"
          }
          confirm="Change"
          onConfirm={() =>
            send(
              { action: "season-type", type: choice.type },
              "Season type saved.",
            )
          }
        >
          <p>{SEASON_TYPE_CHANGE}</p>
        </ConfirmDialog>
      )}
      {choice && "personId" in choice && !archived && !deleted && (
        <ConfirmDialog
          {...dialogProps}
          title={`Mark ${choice.name} exempt?`}
          confirm={MARK_EXEMPT}
          onConfirm={() =>
            send(
              {
                action: "season-exempt",
                teamId: choice.teamId,
                personId: choice.personId,
              },
              `${choice.name} marked exempt.`,
            )
          }
        >
          <dl className="season-summary">
            <div>
              <dt>{data.name}</dt>
              <dd>{choice.team}</dd>
            </div>
            <div>
              <dt>{SHORT_FOR_PLAYOFFS}</dt>
              <dd>{choice.games}</dd>
            </div>
          </dl>
        </ConfirmDialog>
      )}
      {!deleted && dialog === "rename" && (
        <Modal
          title="Rename season"
          onClose={close}
          busy={write.isPending}
          footer={
            <>
              <Button onClick={close} disabled={write.isPending}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="rename-season"
                variant="primary"
                disabled={write.isPending}
              >
                Save
              </Button>
            </>
          }
        >
          <Form
            id="rename-season"
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(
                new FormData(event.currentTarget).get("name") ?? "",
              ).trim();
              send({ action: "season-name", name }, "Season renamed.");
            }}
          >
            <Field
              label="Name for players and staff"
              error={write.error?.message}
            >
              <input
                name="name"
                required
                maxLength={40}
                disabled={write.isPending}
                onChange={() => {
                  if (write.error) write.reset();
                }}
                defaultValue={data.name.length <= 40 ? data.name : ""}
                placeholder={data.name.length > 40 ? data.name : undefined}
              />
            </Field>
          </Form>
        </Modal>
      )}
      {!deleted && open && dialog === "start" && (
        <ConfirmDialog
          {...dialogProps}
          title={`Start ${data.name}?`}
          confirm="Start season"
          disabled={startDisabled}
          onConfirm={() =>
            send({ action: "season-start" }, (saved) =>
              saved.started === false
                ? "Already started."
                : `${data.name} started.`,
            )
          }
        >
          <dl className="season-summary">
            <div>
              <dt>Schedule</dt>
              <dd>
                {plural(data.start.games, "game")} ·{" "}
                {plural(data.start.teams, "team")}
              </dd>
            </div>
            <div>
              <dt>Discord</dt>
              <dd>
                {plural(data.start.posts, "post")} in{" "}
                {plural(data.start.channels, "channel")}
              </dd>
            </div>
            {data.start.previousLeft && (
              <div>
                <dt>{data.start.previousLeft.name}</dt>
                <dd>{plural(data.start.previousLeft.games, "game")} left</dd>
              </div>
            )}
          </dl>
        </ConfirmDialog>
      )}
    </div>
  );
}
