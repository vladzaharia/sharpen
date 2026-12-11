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
import { ListRow, RowList } from "../list";
import {
  Badge,
  Button,
  badgeTone,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  Notice,
  PageHeading,
  Panel,
  SelectField,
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
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <QueryContent query={query}>
      {(data) => <Season data={data} />}
    </QueryContent>
  );
}

/** "Jan 31": a date without its weekday. */
const day = (seconds: number, timeZone: string) =>
  dayLabel(seconds, timeZone).slice(4);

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
      onError: (error) => toast(message(error), "error"),
    });
  const before = data.previous?.name ?? null;
  const logoOf = (id: string) =>
    data.teams.find((team) => team.id === id)?.logo ?? null;
  const minimum = data.playoff?.minimumGames ?? null;
  const listed =
    minimum === null
      ? []
      : (data.playoff?.teams ?? []).flatMap((team) =>
          team.players
            .filter((player) => player.short || player.exempt !== null)
            .map((player) => ({ ...player, team })),
        );
  const short = [
    ...listed.filter((player) => player.exempt === null),
    ...listed.filter((player) => player.exempt !== null),
  ];
  return (
    <>
      <PageHeading title={data.name}>
        {data.status !== "archived" && (
          <Button disabled={write.isPending} onClick={() => setRenaming(true)}>
            Rename
          </Button>
        )}
        {open && (
          <Button
            variant="primary"
            disabled={write.isPending || data.start.games === 0}
            onClick={() => setConfirming(true)}
          >
            Start season
          </Button>
        )}
      </PageHeading>
      <div className="stack">
        {data.status === "archived" && <Notice>This season is over.</Notice>}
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
              cells={{ lead: true, badge: true, action: true }}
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
                  meta={
                    team.current
                      ? team.current
                      : team.suggestion
                        ? `${team.suggestion} suggested`
                        : team.previous
                          ? `${team.previous} in ${before}`
                          : null
                  }
                  badge={
                    team.suggestion ? (
                      <Badge tone={badgeTone("not-linked")}>Not linked</Badge>
                    ) : team.missing ? (
                      <Badge tone={badgeTone("not-in-season")}>
                        Not in {data.name}
                      </Badge>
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
                    disabled={write.isPending || data.status === "archived"}
                    options={SEASON_TYPES.map((type) => ({
                      value: type.value,
                      label: type.label,
                    }))}
                    onValueChange={(value) => {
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
                    disabled={write.isPending || data.status === "archived"}
                    options={[
                      { value: "", label: "No rules" },
                      ...data.rules.options.map((set) => ({
                        value: set.id,
                        label: set.name,
                      })),
                    ]}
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
                  meta={`${plural(team.games, "game")} · ${day(team.first, data.timeZone)} – ${day(team.last, data.timeZone)}`}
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
        {short.length > 0 && minimum !== null && (
          <Panel title={SHORT_FOR_PLAYOFFS}>
            <RowList
              label={SHORT_FOR_PLAYOFFS}
              cells={{ lead: true, badge: true, action: true }}
            >
              {short.map((player) => (
                <ListRow
                  key={`${player.team.teamId}:${player.personId}`}
                  lead={
                    player.number ? (
                      <JerseyDisc number={player.number} size={32} />
                    ) : (
                      <Crest
                        team={{
                          name: player.team.name,
                          logoUrl: logoOf(player.team.teamId),
                        }}
                        size={32}
                        decorative
                      />
                    )
                  }
                  name={player.name}
                  meta={`${
                    data.playoff && data.playoff.teams.length > 1
                      ? `${player.team.name} · `
                      : ""
                  }${gamesOfMinimum(player.skaterGames, minimum)}`}
                  badge={
                    player.exempt !== null ? <Badge>{EXEMPT}</Badge> : null
                  }
                  action={
                    player.exempt !== null ? (
                      <Button
                        disabled={write.isPending || data.status === "archived"}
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
                        disabled={write.isPending || data.status === "archived"}
                        onClick={() =>
                          setExempting({
                            teamId: player.team.teamId,
                            personId: player.personId,
                            name: player.name,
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
      </div>
      {typing !== null && (
        <ConfirmDialog
          title={`Change to ${SEASON_TYPES.find((type) => type.value === typing)?.label ?? ""}?`}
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
      {exempting && (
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
      {renaming && (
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
                defaultValue={data.name}
              />
            </Field>
          </Form>
        </Modal>
      )}
      {confirming && (
        <ConfirmDialog
          title={`Start ${data.name}?`}
          confirm="Start season"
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
