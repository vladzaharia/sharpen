import { queryOptions, useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import {
  CAL_CANCEL,
  CAL_LINK,
  CAL_LINK_FAILED,
  CAL_LINK_SEEN,
  CAL_REPLACE,
  CAL_ZONE,
  CAL_ZONE_SAVED,
  LEAGUE_EDIT,
  LEAGUE_FIELD,
  LEAGUE_NO_TEAMS,
  LEAGUE_NONE,
  LEAGUE_RECEIVES,
  LEAGUE_SAVE,
  LEAGUE_SAVED,
  LEAGUE_STOP,
  LEAGUE_STOP_EFFECT,
  LEAGUE_STOPPED,
  LEAGUE_TEAM_LINK,
  leagueEditLabel,
  leagueStopTitle,
} from "../../src/copy";
import type { LeagueSourceView } from "../../src/team/league/source-view";
import type { RulebookSettings } from "../../src/team/rules/books/settings";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import { get, workspaceKey } from "../client";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  Options,
  Pending,
  SelectField,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { ZONES } from "./fields";
import { RinkScheduleRead } from "./rink-schedule";

export type LeagueSources = LeagueSourceView & {
  csrf: string;
  rulebooks: RulebookSettings;
};

/** `GET /api/team/league-source`: the sources a manager may choose and each team's choice. */
export const leagueSourcesQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team-league-source"],
    queryFn: ({ signal }) =>
      get<LeagueSources>("/api/team/league-source", { guild, signal }),
  });

type Team = LeagueSourceView["teams"][number];

/** The reader's words for what a team stores: the league's name, or None. */
const sourceName = (data: LeagueSourceView, id: string) =>
  [...data.sources, ...(data.linkSource ? [data.linkSource] : [])].find(
    (source) => source.id === id,
  )?.name ?? LEAGUE_NONE;

/** One team's league: the choice, its link, and stopping. */
function TeamLeague({
  team,
  data,
  onClose,
}: {
  team: Team;
  data: LeagueSources;
  onClose: () => void;
}) {
  const { guild, administrator } = useWorkspace();
  const write = useWrite(guild, data.csrf, "league-source");
  const linkWrite = useWrite(guild, data.csrf, "league-link");
  const zoneWrite = useWrite(guild, data.csrf, "league-link");
  const initial = team.inherited ? "default" : team.source;
  const [selection, setSource] = useState(initial);
  const fallback = data.serverDefault?.choice ?? "none";
  const source = selection === "default" ? fallback : selection;
  const [stopping, setStopping] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const linking = source !== "none";
  const changed = selection !== initial;
  // The calendar is offered to an administrator on a server that may use it, and to a team that already has it.
  const calendar = data.linkSource;
  const mayLink = administrator && !!data.links;
  const onCalendar = !!calendar && source === calendar.id;
  const held = data.links?.find((link) => link.teamId === team.id);
  const [chosenZone, setZone] = useState(held?.zone ?? "");
  // The zone the calendar is read in: the saved one, else the one that will apply.
  const zone = chosenZone || held?.zone || DEFAULT_TIMEZONE;
  const editing = onCalendar && mayLink && (!held || replacing);
  const busy = write.isPending || linkWrite.isPending || zoneWrite.isPending;
  const save = (url: string) =>
    write.mutate(
      { teamId: team.id, source: selection, ...(url ? { url } : {}) },
      {
        onSuccess: () => {
          setStopping(false);
          onClose();
          toast(source === "none" ? LEAGUE_STOPPED : LEAGUE_SAVED);
        },
      },
    );
  return (
    <Modal
      title={team.name}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="league-form"
            variant="primary"
            disabled={busy}
          >
            {LEAGUE_SAVE}
          </Button>
        </>
      }
    >
      <Form
        id="league-form"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (source === "none" && team.source !== "none") {
            write.reset();
            setStopping(true);
            return;
          }
          const url = String(
            new FormData(event.currentTarget).get("url") ?? "",
          ).trim();
          if (onCalendar) {
            if (!editing) return onClose();
            linkWrite.mutate(
              { teamId: team.id, url },
              {
                onSuccess: () => {
                  onClose();
                  toast(LEAGUE_SAVED);
                },
              },
            );
            return;
          }
          if (!changed && !url) return onClose();
          save(url);
        }}
      >
        <div>
          <SelectField
            label={LEAGUE_FIELD}
            value={selection}
            onValueChange={(next) => {
              write.reset();
              linkWrite.reset();
              setReplacing(false);
              setSource(next);
            }}
            options={[
              {
                value: "default",
                label: `Server default · ${sourceName(data, fallback)}`,
              },
              { value: "none", label: LEAGUE_NONE },
              ...data.sources.map((item) => ({
                value: item.id,
                label: item.name,
              })),
              ...(calendar && (mayLink || team.source === calendar.id)
                ? [{ value: calendar.id, label: calendar.name }]
                : []),
            ]}
            disabled={busy}
          />
          {!onCalendar && (
            <p className="setup-note">
              {source === "none"
                ? LEAGUE_RECEIVES.none
                : LEAGUE_RECEIVES.synced}
            </p>
          )}
        </div>
        {onCalendar && mayLink && (
          <>
            <div className="inline-form">
              <Field
                label={CAL_LINK}
                error={
                  linkWrite.error instanceof Error
                    ? linkWrite.error.message
                    : null
                }
              >
                {editing ? (
                  <input
                    key="edit"
                    name="url"
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    required
                    disabled={busy}
                  />
                ) : (
                  <input key="held" readOnly value={held?.host ?? ""} />
                )}
              </Field>
              {held && editing ? (
                <Button
                  disabled={busy}
                  onClick={() => {
                    linkWrite.reset();
                    setReplacing(false);
                  }}
                >
                  {CAL_CANCEL} replacement
                </Button>
              ) : (
                <Button
                  disabled={!held || busy}
                  onClick={() => setReplacing(true)}
                >
                  {CAL_REPLACE}
                </Button>
              )}
            </div>
            {held?.failure && !editing ? (
              <Failure error={new Error(CAL_LINK_FAILED[held.failure])} />
            ) : (
              <p
                className="setup-note"
                aria-hidden={!held}
                style={held ? undefined : { visibility: "hidden" }}
              >
                {CAL_LINK_SEEN}
              </p>
            )}
            <Field
              label={CAL_ZONE}
              error={
                zoneWrite.error instanceof Error
                  ? zoneWrite.error.message
                  : null
              }
            >
              <Options
                value={zone}
                options={
                  ZONES.some((item) => item.id === zone)
                    ? ZONES
                    : [{ id: zone, name: zone }, ...ZONES]
                }
                disabled={!held || busy}
                onChange={(event) => {
                  const next = event.target.value;
                  setZone(next);
                  zoneWrite.mutate(
                    { teamId: team.id, zone: next },
                    {
                      onSuccess: () => toast(CAL_ZONE_SAVED),
                      onError: () => setZone(held?.zone ?? ""),
                    },
                  );
                }}
              />
            </Field>
          </>
        )}
        {linking && !onCalendar && (
          <Field
            label={LEAGUE_TEAM_LINK}
            error={
              write.error instanceof Error && !stopping
                ? write.error.message
                : null
            }
          >
            <input
              name="url"
              type="url"
              inputMode="url"
              autoComplete="off"
              required={selection !== "default" && !team.linked}
              disabled={busy}
              placeholder={team.linked ?? undefined}
            />
          </Field>
        )}
      </Form>
      <RinkScheduleRead team={team.id} teamName={team.name} />
      {stopping && (
        <ConfirmDialog
          title={leagueStopTitle(team.name)}
          tone="danger"
          confirm={LEAGUE_STOP}
          busy={write.isPending}
          error={write.error}
          onClose={() => setStopping(false)}
          onConfirm={() => save("")}
        >
          <p>{LEAGUE_STOP_EFFECT}</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}

/** The teams of this server, each with the league it follows; the dashboard is the only place this is changed. */
export function LeagueSourceList({
  data,
  paused = false,
}: {
  data: LeagueSources;
  paused?: boolean;
}) {
  const search = useSearch({ strict: false });
  const [open, setOpen] = useState<string | null>(null);
  const team = data.teams.find((item) => item.id === open);
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "league-source");
  const current = data.serverDefault ?? { choice: "none", version: 0 };
  const [editing, setEditing] = useState<typeof current>();
  const close = () => setEditing(undefined);
  return (
    <>
      <div className="record-list settings-leagues">
        <div className="record">
          <div className="record-label">
            <strong>Server default</strong>
            <span>{sourceName(data, current.choice)}</span>
          </div>
          <Button
            aria-label="Change default league"
            disabled={paused}
            onClick={() => {
              write.reset();
              setEditing(current);
            }}
          >
            Change
          </Button>
        </div>
        {data.teams.map((item) => (
          <div className="record" key={item.id}>
            <div className="record-label">
              <strong>{item.name}</strong>
              <span>
                {[
                  item.inherited ? "Server default" : null,
                  sourceName(data, item.source),
                  item.source !== "none" ? item.linked : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <Button
              aria-label={leagueEditLabel(item.name)}
              disabled={paused}
              onClick={() => setOpen(item.id)}
            >
              {LEAGUE_EDIT}
            </Button>
          </div>
        ))}
      </div>
      {!data.teams.length && (
        <Empty
          action={
            !paused && (
              <Link
                className="button"
                to="/teams"
                search={scopedSearch(search, guild, { action: "add-team" })}
              >
                Add team
              </Link>
            )
          }
        >
          {LEAGUE_NO_TEAMS}
        </Empty>
      )}
      {editing && !paused && (
        <Modal
          title="Default league"
          busy={write.isPending}
          onClose={close}
          footer={
            <>
              <Button disabled={write.isPending} onClick={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={
                  write.isPending ||
                  editing.choice === current.choice ||
                  editing.version !== current.version
                }
                onClick={() =>
                  write.mutate(
                    {
                      scope: "server",
                      source: editing.choice,
                      expectedVersion: editing.version,
                    },
                    {
                      onSuccess: () => {
                        close();
                        toast(LEAGUE_SAVED);
                      },
                    },
                  )
                }
              >
                Save
              </Button>
            </>
          }
        >
          <SelectField
            label={LEAGUE_FIELD}
            value={editing.choice}
            disabled={write.isPending}
            onValueChange={(choice) => {
              write.reset();
              setEditing({ ...current, choice });
            }}
            options={[
              { value: "none", label: LEAGUE_NONE },
              ...data.sources.map((item) => ({
                value: item.id,
                label: item.name,
              })),
            ]}
          />
          {editing.version !== current.version ? (
            <p role="alert">The default league changed. Choose again.</p>
          ) : (
            editing.choice !== current.choice &&
            current.choice !== "none" && (
              <p>
                Teams using the server default will stop syncing with{" "}
                {sourceName(data, current.choice)}.
              </p>
            )
          )}
          {write.error && <Failure error={write.error} />}
        </Modal>
      )}
      {team && !paused && (
        <TeamLeague team={team} data={data} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

/** The list once it is read. */
export function LeagueSourceRead() {
  const { guild } = useWorkspace();
  const query = useQuery(leagueSourcesQuery(guild));
  if (query.isPending) return <Pending />;
  if (query.error)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return <LeagueSourceList data={query.data} />;
}
