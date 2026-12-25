import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Building2, Check, ChevronRight, CircleMinus } from "lucide-react";
import { useId, useState } from "react";
import {
  Button,
  Crest,
  Empty,
  Form,
  RadioGroup,
  toast,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import {
  CAL_LINK_FAILED,
  LEAGUE_FIELD,
  LEAGUE_NO_TEAMS,
  LEAGUE_NONE,
  LEAGUE_RECEIVES,
  LEAGUE_SAVED,
  leagueEditLabel,
} from "../../../../src/copy";
import { Styles } from "../../../shell/styles";
import { useWrite } from "../../../use-write";
import {
  scopedSearch,
  teamOverviewQuery,
  useWorkspace,
} from "../../../workspace";
import { fetchLeague } from "../league-changes";
import { OfficePane } from "../parts/office-pane";
import { FailedRead, LoadingRows } from "../states";
import css from "./league.css?url";
import {
  type LeagueSources,
  leagueSourcesQuery,
  sourceName,
} from "./league-data";
import { TeamLeague } from "./league-team";

type Default = { choice: string; version: number };

const names = new Intl.ListFormat("en");

/** The league a team follows unless it chose its own. */
function DefaultLeague({
  data,
  opened,
  onClose,
}: {
  data: LeagueSources;
  opened: Default;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const form = useId();
  const write = useWrite(guild, data.csrf, "league-source");
  const current = data.serverDefault ?? { choice: "none", version: 0 };
  const [editing, setEditing] = useState(opened);
  const stale = editing.version !== current.version;
  const changed = editing.choice !== current.choice;
  const stopping =
    !stale && changed && current.choice !== "none"
      ? data.teams.filter((team) => team.inherited).map((team) => team.name)
      : [];
  return (
    <OfficePane
      title="Server default"
      onClose={onClose}
      busy={write.isPending}
      unsaved={changed && !stale}
      refusal={
        stale
          ? "The default league changed. Choose again."
          : write.error?.message
      }
      footer={
        <Button
          type="submit"
          form={form}
          variant="primary"
          wide
          disabled={write.isPending || !changed || stale}
        >
          Save
        </Button>
      }
    >
      <Form
        id={form}
        className="stack office-league__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (write.isPending || !changed || stale) return;
          write.mutate(
            {
              scope: "server",
              source: editing.choice,
              expectedVersion: editing.version,
            },
            {
              onSuccess: () => {
                onClose();
                toast(LEAGUE_SAVED);
              },
            },
          );
        }}
      >
        <RadioGroup
          label={LEAGUE_FIELD}
          hideLabel
          className="office-league__choices"
          value={editing.choice}
          disabled={write.isPending}
          onValueChange={(choice) => {
            write.reset();
            setEditing({ ...current, choice });
          }}
          options={[
            ...data.sources.map((item) => [item.id, item.name] as const),
            ["none", LEAGUE_NONE] as const,
          ].map(([value, name]) => {
            const receives =
              LEAGUE_RECEIVES[value === "none" ? "none" : "synced"];
            return {
              value,
              label: `${name}. ${receives}`,
              content: (
                <span className="office-league__who">
                  <b>{name}</b>
                  <small>{receives}</small>
                </span>
              ),
            };
          })}
        />
        {stopping.length > 0 && (
          <p className="office-league__tells" role="status">
            <CircleMinus aria-hidden size={20} />
            <span>
              {names.format(stopping)} {stopping.length > 1 ? "stop" : "stops"}{" "}
              syncing with {sourceName(data, current.choice)}
            </span>
          </p>
        )}
      </Form>
    </OfficePane>
  );
}

/** The server's default and each team's league; the dashboard is the only place they change. */
export function LeagueList({
  data,
  paused = false,
}: {
  data: LeagueSources;
  paused?: boolean;
}) {
  const search = useSearch({ strict: false });
  const { guild } = useWorkspace();
  const off = useQuery(fetchLeague(guild)).data?.connection.global === "off";
  const overview = useQuery(teamOverviewQuery(guild));
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Default>();
  const team = data.teams.find((item) => item.id === open);
  const current = data.serverDefault ?? { choice: "none", version: 0 };
  return (
    <section className="office-league office-league__group">
      <Styles href={css} />
      <h2>Leagues</h2>
      {off && (
        <p className="office-league__tells office-league__off" role="status">
          <CircleMinus aria-hidden size={20} />
          <span>League updates are off for every server</span>
        </p>
      )}
      <ul className="office-league__rows">
        <li className="office-league__opens">
          <span className="office-league__sign">
            <Building2 aria-hidden size={20} />
          </span>
          <span className="office-league__who">
            <b>Server default</b>
            <small>{sourceName(data, current.choice)}</small>
          </span>
          <button
            type="button"
            className="office-league__open"
            aria-label="Change default league"
            disabled={paused}
            onClick={() => {
              setOpen(null);
              setEditing(current);
            }}
          >
            <ChevronRight aria-hidden size={18} />
          </button>
        </li>
        {data.teams.map((item) => {
          const failure = data.links?.find(
            (link) => link.teamId === item.id,
          )?.failure;
          const calendar = item.source === data.linkSource?.id;
          return (
            <li key={item.id} className="office-league__opens">
              <span className="office-league__sign">
                <Crest
                  decorative
                  size={28}
                  team={
                    overview.data?.teams.find((one) => one.id === item.id) ?? {
                      name: item.name,
                    }
                  }
                />
              </span>
              <span className="office-league__who">
                <b>{item.name}</b>
                <small>
                  {sourceName(data, item.source)}
                  {item.inherited && ", server default"}
                </small>
                {calendar && failure ? (
                  <small className="office-league__bad">
                    {CAL_LINK_FAILED[failure].split(". ")[0]}
                  </small>
                ) : (
                  item.source !== "none" &&
                  item.linked && <small>{item.linked}</small>
                )}
              </span>
              <button
                type="button"
                className="office-league__open"
                aria-label={leagueEditLabel(item.name)}
                disabled={paused}
                onClick={() => {
                  setEditing(undefined);
                  setOpen(item.id);
                }}
              >
                <ChevronRight aria-hidden size={18} />
              </button>
            </li>
          );
        })}
      </ul>
      {!data.teams.length && (
        <Empty
          action={
            !paused && (
              <Link
                className={buttonClass({ variant: "primary" })}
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
        <DefaultLeague
          data={data}
          opened={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      {team && !paused && (
        <TeamLeague
          key={team.id}
          team={team}
          data={data}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

const FETCHED = [
  ["Games and times", ["schedule", "full"]],
  ["Rosters", ["full"]],
  ["Results", ["full"]],
] as const;

/** What the chosen level brings from the league. */
export function LeagueComes({ level }: { level: string }) {
  return (
    <div className="office-league office-league__comes">
      <Styles href={css} />
      <ul className="office-league__rows">
        {FETCHED.map(([name, levels]) => {
          const comes = (levels as readonly string[]).includes(level);
          return (
            <li key={name} data-comes={comes || undefined}>
              <span className="office-league__who">
                <b>{name}</b>
              </span>
              {comes ? (
                <>
                  <Check aria-hidden size={18} />
                  <span className="sr-only">Yes</span>
                </>
              ) : (
                <span className="office-league__by-hand">By hand</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The list once it is read, for setup. */
export function LeagueSourceRead() {
  const { guild } = useWorkspace();
  const query = useQuery(leagueSourcesQuery(guild));
  if (query.isPending) return <LoadingRows what="leagues" />;
  if (query.error)
    return (
      <FailedRead
        what="leagues"
        error={query.error}
        retry={() => void query.refetch()}
      />
    );
  return <LeagueList data={query.data} />;
}
