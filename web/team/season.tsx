import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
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
import { Crest, JerseyDisc } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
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
  Notice,
  PageHeading,
  Panel,
  SelectField,
  StatusBadge,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { dayLabel, plural } from "./format";

type View = SeasonView & { timeZone: string; csrf: string; guildId: string };

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Couldn’t do that. Try again.";

export function SeasonPage() {
  const { guild } = useWorkspace();
  const { seasonId } = useParams({ from: "/league/seasons/$seasonId" });
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-season", seasonId],
    queryFn: ({ signal }) =>
      get<View>("/api/team/season", {
        guild,
        values: { id: seasonId },
        signal,
      }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  return (
    <QueryContent query={query}>
      {(data) => <Season key={data.key} data={data} />}
    </QueryContent>
  );
}

/** "Jan 31": a date without its weekday. */
function scheduleDates(first: number, last: number, zone: string) {
  const start = dayLabel(first, zone).slice(4);
  const end = dayLabel(last, zone).slice(4);
  return start === end ? start : `${start} – ${end}`;
}

function Season({ data }: { data: View }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [typing, setTyping] = useState<string | null>(null);
  const [exempting, setExempting] = useState<{
    teamId: string;
    personId: string;
    name: string;
  } | null>(null);
  const open = data.status === "not-started";
  const archived = data.status === "archived";
  const rename = () => {
    write.reset();
    setRenaming(true);
  };
  const showStart = () => {
    write.reset();
    setConfirming(true);
  };
  const suggestions = data.teams.filter((team) => team.suggestion).length;
  const send = (
    payload: object,
    done: string | ((saved: { started?: boolean }) => string),
    after?: () => void,
  ) =>
    write.mutate(payload, {
      onSuccess: (saved) => {
        toast(typeof done === "string" ? done : done(saved));
        after?.();
      },
      onError: (error) => {
        if (!confirming && !renaming && !exempting && typing === null)
          toast(message(error), "error");
      },
    });
  const before = data.previous?.name ?? null;
  const logoOf = (id: string) =>
    data.teams.find((team) => team.id === id)?.logo ?? null;
  const listed = (data.playoff?.teams ?? []).flatMap((team) => {
    const minimum = team.minimumGames;
    return minimum === null
      ? []
      : team.players
          .filter((player) => player.short || player.exempt !== null)
          .map((player) => ({ ...player, team, minimum }));
  });
  const short = [
    ...listed.filter((player) => player.exempt === null),
    ...listed.filter((player) => player.exempt !== null),
  ];
  return (
    <>
      <PageHeading title={data.name}>
        {!archived && (
          <PageActions
            primary={
              open ? (
                <Button
                  variant="primary"
                  disabled={write.isPending || data.start.games === 0}
                  onClick={showStart}
                >
                  Start season
                </Button>
              ) : (
                <Button
                  variant="primary"
                  disabled={write.isPending}
                  onClick={rename}
                >
                  Rename
                </Button>
              )
            }
          >
            {open && (
              <RowMenuItem disabled={write.isPending} onClick={rename}>
                Rename
              </RowMenuItem>
            )}
          </PageActions>
        )}
      </PageHeading>
      <div className="stack league-desk">
        {archived && <Notice>This season is over.</Notice>}
        <div className="league-columns">
          <Panel
            title="Teams"
            actions={
              open && suggestions > 0 ? (
                <Button
                  disabled={write.isPending}
                  onClick={() =>
                    send(
                      { action: "season-link", season: data.id },
                      `${plural(suggestions, "team")} linked.`,
                    )
                  }
                >
                  {acceptMatches(suggestions)}
                </Button>
              ) : undefined
            }
          >
            {data.teams.length === 0 ? (
              <Empty>No teams linked to this season.</Empty>
            ) : (
              <RowList
                label="Teams"
                cells={{ lead: true, badge: true, action: true, last: true }}
              >
                {data.teams.map((team) => (
                  <ListRow
                    key={team.id}
                    lead={
                      <Crest
                        team={{ name: team.name, logoUrl: team.logo }}
                        size={32}
                        decorative
                      />
                    }
                    name={team.name}
                    open={
                      !team.missing ? (
                        <Link
                          to="/teams/$teamId"
                          params={{ teamId: team.id }}
                          search={scopedSearch({}, guild)}
                        />
                      ) : undefined
                    }
                    meta={
                      team.current
                        ? team.current === team.name
                          ? null
                          : team.current
                        : team.suggestion
                          ? `${team.suggestion} suggested`
                          : team.previous
                            ? before
                              ? `${team.previous} in ${before}`
                              : team.previous
                            : null
                    }
                    badge={
                      team.suggestion ? (
                        <StatusBadge status="not-linked" />
                      ) : team.missing ? (
                        <StatusBadge status="not-in-season">
                          Not in {data.name}
                        </StatusBadge>
                      ) : null
                    }
                    action={
                      !team.suggestion && team.missing ? (
                        <Link
                          className="button button--secondary"
                          to="/teams/$teamId"
                          params={{ teamId: team.id }}
                          search={scopedSearch({}, guild)}
                        >
                          Link
                        </Link>
                      ) : null
                    }
                  />
                ))}
              </RowList>
            )}
          </Panel>
          <Panel
            title="Schedule"
            actions={
              data.playoff || data.rules.options.length > 0 ? (
                <div className="season-controls">
                  {data.playoff && (
                    <SelectField
                      label={SEASON_TYPE}
                      hideLabel
                      empty={SEASON_TYPE}
                      value={data.playoff.seasonType ?? ""}
                      disabled={write.isPending || archived}
                      options={SEASON_TYPES.map((type) => ({
                        value: type.value,
                        label: type.label,
                      }))}
                      onValueChange={(value) => {
                        if (value === (data.playoff?.seasonType ?? "")) return;
                        write.reset();
                        if (data.schedule.length > 0) setTyping(value);
                        else
                          send(
                            {
                              action: "season-type",
                              season: data.id,
                              type: value,
                            },
                            "Season type saved.",
                          );
                      }}
                    />
                  )}
                  {data.rules.options.length > 0 ? (
                    <SelectField
                      label="Rules"
                      hideLabel
                      empty="No rules"
                      value={data.rules.value ?? ""}
                      disabled={write.isPending || archived}
                      options={data.rules.options.map((set) => ({
                        value: set.id,
                        label: set.name,
                      }))}
                      onValueChange={(value) =>
                        send(
                          {
                            action: "season-rules",
                            season: data.key,
                            setId: value || null,
                          },
                          "Rules saved.",
                        )
                      }
                    />
                  ) : null}
                </div>
              ) : undefined
            }
          >
            {data.schedule.length === 0 ? (
              <Empty>No games yet.</Empty>
            ) : (
              <RowList label="Schedule" cells={{ lead: true, badge: true }}>
                {data.schedule.map((team) => (
                  <ListRow
                    key={team.teamId}
                    lead={
                      <Crest
                        team={{ name: team.name, logoUrl: logoOf(team.teamId) }}
                        size={32}
                        decorative
                      />
                    }
                    name={team.name}
                    meta={`${plural(team.games, "game")} · ${scheduleDates(team.first, team.last, data.timeZone)}`}
                    badge={
                      team.overlaps > 0 ? (
                        <Badge>{plural(team.overlaps, "overlap")}</Badge>
                      ) : null
                    }
                  />
                ))}
              </RowList>
            )}
          </Panel>
        </div>
        {short.length > 0 && (
          <Panel title={SHORT_FOR_PLAYOFFS}>
            <RowList
              label={SHORT_FOR_PLAYOFFS}
              cells={{ lead: true, badge: true, action: true }}
            >
              {short.map((player) => (
                <ListRow
                  key={`${player.team.teamId}:${player.personId}`}
                  lead={<JerseyDisc number={player.number} size={32} />}
                  name={player.name}
                  meta={`${
                    data.playoff && data.playoff.teams.length > 1
                      ? `${player.team.name} · `
                      : ""
                  }${gamesOfMinimum(player.skaterGames, player.minimum)}`}
                  badge={
                    player.exempt !== null ? <Badge>{EXEMPT}</Badge> : null
                  }
                  action={
                    player.exempt !== null ? (
                      <Button
                        disabled={write.isPending || archived}
                        onClick={() =>
                          send(
                            {
                              action: "season-unexempt",
                              season: data.id,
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
                        disabled={write.isPending || archived}
                        onClick={() => {
                          write.reset();
                          setExempting({
                            teamId: player.team.teamId,
                            personId: player.personId,
                            name: player.name,
                          });
                        }}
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
      </div>
      {typing !== null && !archived && (
        <ConfirmDialog
          title={
            typing
              ? `Change to ${SEASON_TYPES.find((type) => type.value === typing)?.label ?? ""}?`
              : "Clear season type?"
          }
          confirm="Change"
          busy={write.isPending}
          error={write.error}
          onClose={() => setTyping(null)}
          onConfirm={() =>
            send(
              { action: "season-type", season: data.id, type: typing },
              "Season type saved.",
              () => setTyping(null),
            )
          }
        >
          <p>{SEASON_TYPE_CHANGE}</p>
        </ConfirmDialog>
      )}
      {exempting && !archived && (
        <ConfirmDialog
          title={`Mark ${exempting.name} exempt?`}
          confirm={MARK_EXEMPT}
          busy={write.isPending}
          error={write.error}
          onClose={() => setExempting(null)}
          onConfirm={() =>
            send(
              {
                action: "season-exempt",
                season: data.id,
                teamId: exempting.teamId,
                personId: exempting.personId,
              },
              `${exempting.name} marked exempt.`,
              () => setExempting(null),
            )
          }
        />
      )}
      {renaming && !archived && (
        <Modal
          title="Rename season"
          onClose={() => setRenaming(false)}
          busy={write.isPending}
          footer={
            <Button
              type="submit"
              form="rename-season"
              variant="primary"
              disabled={write.isPending}
            >
              Save
            </Button>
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
              send(
                { action: "season-name", season: data.id, name },
                "Season renamed.",
                () => setRenaming(false),
              );
            }}
          >
            <Field
              label="Name"
              error={write.error instanceof Error ? write.error.message : null}
            >
              <input
                name="name"
                required
                maxLength={40}
                disabled={write.isPending}
                onChange={() => {
                  if (write.error) write.reset();
                }}
                defaultValue={data.name}
              />
            </Field>
          </Form>
        </Modal>
      )}
      {open && confirming && (
        <ConfirmDialog
          title={`Start ${data.name}?`}
          confirm="Start season"
          disabled={data.start.games === 0}
          busy={write.isPending}
          error={write.error}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            send(
              { action: "season-start", season: data.id },
              (saved) =>
                saved.started === false
                  ? "Already started."
                  : `${data.name} started.`,
              () => setConfirming(false),
            )
          }
        >
          <p>
            {plural(data.start.games, "game")} ·{" "}
            {plural(data.start.teams, "team")}
          </p>
          <p>
            {plural(data.start.posts, "post")} in{" "}
            {plural(data.start.channels, "channel")}
          </p>
          {data.start.previousLeft && (
            <p>
              {data.start.previousLeft.name}:{" "}
              {plural(data.start.previousLeft.games, "game")} left
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
