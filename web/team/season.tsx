import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { acceptMatches } from "../../src/copy";
import type { SeasonView } from "../../src/team/season";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import {
  Badge,
  Button,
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
  Table,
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
  const settings = useWrite(guild, data.csrf, "settings");
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const open = data.status === "not-started";
  const suggestions = data.teams.filter((team) => team.suggestion).length;
  const problems = data.teams.some((team) => team.suggestion || team.missing);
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
  const widths = (columns: number) =>
    columns === 4
      ? ["24%", "24%", "24%", "28%"]
      : columns === 3
        ? ["34%", "33%", "33%"]
        : ["50%", "50%"];
  const headers = [
    "Team",
    ...(before ? [before] : []),
    data.name,
    ...(problems ? ["Problem"] : []),
  ];
  return (
    <>
      <PageHeading title={data.name}>
        {data.status !== "archived" && (
          <Button disabled={write.isPending} onClick={() => setRenaming(true)}>
            Rename
          </Button>
        )}
        {data.status === "running" && data.autoRollover !== null && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={data.autoRollover}
              disabled={settings.isPending}
              onChange={(event) => {
                const on = event.target.checked;
                settings.mutate(
                  {
                    action: "settings-section",
                    section: "teams",
                    values: { autoRollover: on },
                    base: { autoRollover: data.autoRollover },
                  },
                  {
                    onSuccess: () =>
                      toast(
                        on
                          ? "Next seasons start automatically."
                          : "Next seasons wait for you.",
                      ),
                    onError: (error) => toast(message(error), "error"),
                  },
                );
              }}
            />
            Start next season automatically
          </label>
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
            <Table
              label="Teams"
              wide
              widths={widths(headers.length)}
              headers={headers}
              rows={data.teams.map((team) => ({
                key: team.id,
                cells: [
                  team.name,
                  ...(before ? [team.previous ?? "None"] : []),
                  team.current ?? "None",
                  ...(problems
                    ? [
                        team.suggestion ? (
                          <span key="problem" className="actions">
                            <Badge tone="warning">Not linked</Badge>
                            <span className="muted">
                              {team.suggestion} suggested
                            </span>
                          </span>
                        ) : team.missing ? (
                          <span key="problem" className="actions">
                            <Badge tone="warning">Not in {data.name}</Badge>
                            <Link
                              className="button"
                              to="/teams/$teamId"
                              params={{ teamId: team.id }}
                              search={scopedSearch({}, guild)}
                            >
                              Link
                            </Link>
                          </span>
                        ) : (
                          ""
                        ),
                      ]
                    : []),
                ],
              }))}
            />
          )}
        </Panel>
        <Panel
          title="Schedule"
          actions={
            data.rules.options.length > 0 ? (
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
            ) : undefined
          }
        >
          {data.schedule.length === 0 ? (
            <Empty>No games yet.</Empty>
          ) : (
            <Table
              label="Schedule"
              wide
              widths={["40%", "60%"]}
              headers={["Team", "Games"]}
              rows={data.schedule.map((team) => ({
                key: team.teamId,
                cells: [
                  team.name,
                  <span key="games" className="actions">
                    {plural(team.games, "game")} ·{" "}
                    {day(team.first, data.timeZone)} –{" "}
                    {day(team.last, data.timeZone)}
                    {team.overlaps > 0 && (
                      <Badge tone="warning">
                        {plural(team.overlaps, "overlap")}
                      </Badge>
                    )}
                  </span>,
                ],
              }))}
            />
          )}
        </Panel>
      </div>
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
