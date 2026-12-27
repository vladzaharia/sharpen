import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Building2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Crest,
  Empty,
  Failure,
  Group,
  ListRow,
  RadioGroup,
  RowList,
  Switch,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  COULDNT_SAVE,
  editionWords,
  NO_RULEBOOK,
  ROLE_UNSET,
} from "../../../src/copy";
import type { RulebookSettings } from "../../../src/team/rules/books/settings";
import { Place } from "../../shell/place";
import { Task } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { useWrite } from "../../use-write";
import { scopedSearch, teamOverviewQuery, useWorkspace } from "../../workspace";
import {
  type BookId,
  type BookTeam,
  choices,
  namesOf,
  sameBooks,
  settles,
  teamLine,
  usedLine,
} from "./rulebook-choice";
import css from "./rulebooks.css?url";
import { bookWords } from "./settings-facts";
import { leagueSourcesQuery } from "./settings-sections/league-data";
import { EmptyPage, Read } from "./states";

type Access = { administrator: boolean; paused: boolean };

export function RulebooksPage({
  notice,
  ...access
}: Access & { notice?: ReactNode }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useQuery(leagueSourcesQuery(guild));
  const books = query.data?.rulebooks?.books;
  const on = books?.filter((book) => book.enabled).length;
  return (
    <Place
      id="office-rulebooks"
      title="Rulebooks"
      paint="snow"
      low
      sign={<Sign of="rulebooks" />}
      fact={on ? bookWords(on) : undefined}
      wide
    >
      <Styles href={css} />
      <div className="office-rulebooks">
        {notice}
        <Read what="rulebooks" query={query}>
          {(items) =>
            items.rulebooks ? (
              <Matrix
                key={String(access.paused)}
                {...access}
                data={items.rulebooks}
                csrf={items.csrf}
                refresh={async () => (await query.refetch()).data?.rulebooks}
              />
            ) : (
              <EmptyPage
                sign={<Sign of="rulebooks" />}
                action={
                  <Link
                    to="/settings"
                    search={scopedSearch(search, guild)}
                    className={buttonClass({})}
                  >
                    All settings
                  </Link>
                }
              >
                No rulebooks yet
              </EmptyPage>
            )
          }
        </Read>
      </div>
    </Place>
  );
}

type Refresh = () => Promise<RulebookSettings | undefined>;

/** The server's own choice reads as a team without an id. */
const serverOf = (data: RulebookSettings): BookTeam => ({
  id: "",
  name: "Server default",
  selected: data.serverDefault.selected,
  rulebook: data.serverDefault.choice,
  version: data.serverDefault.version,
  inherited: false,
  suspensions: Number(
    data.teams.some((team) => team.inherited && team.suspensions),
  ),
});

function Matrix({
  data,
  csrf,
  administrator,
  paused,
  refresh,
}: Access & { data: RulebookSettings; csrf: string; refresh: Refresh }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const write = useWrite(guild, csrf, "team");
  const overview = useQuery(teamOverviewQuery(guild));
  const [editing, setEditing] = useState<string>();
  // Another team's "Change" replaces the pane, so it asks what Close would.
  const unsaved = useRef(false);
  const [next, setNext] = useState<string>();
  const failed = (error: Error) => toast(error.message, "error");
  /** Puts a team's books back, unless they were changed again since. */
  const putBack = async (before: BookTeam, saved: BookId[]) => {
    const read = await refresh();
    const now =
      read && [serverOf(read), ...read.teams].find((t) => t.id === before.id);
    if (!now) return;
    if (!sameBooks(now.selected, saved))
      return toast(`The books of ${now.name} changed since`, "error");
    write.mutate(
      {
        action: "team-rulebook-set",
        ...(before.id ? { teamId: before.id } : { scope: "server" }),
        ...(before.inherited
          ? { rulebook: "default" }
          : { rulebooks: before.selected }),
        expectedVersion: now.version,
        confirmed: true,
      },
      { onError: failed },
    );
  };
  const setBook = (id: BookId, on: boolean, after?: () => void) =>
    write.mutate(
      { action: "rulebooks-set", rulebook: id, enabled: on },
      { onSuccess: after, onError: failed },
    );
  const server = serverOf(data);
  const columns = [server, ...data.teams];
  const enabled = data.books.filter((book) => book.enabled);
  const open = columns.find((team) => team.id === editing);
  return (
    <>
      <RowList label="Teams" cells={{ lead: true, last: true }}>
        {columns.map((team) => (
          <ListRow
            key={team.id}
            item={team.id}
            lead={
              team.id ? (
                <Crest
                  decorative
                  size={28}
                  team={
                    overview.data?.teams.find((one) => one.id === team.id) ?? {
                      name: team.name,
                    }
                  }
                />
              ) : (
                <Building2 size={24} aria-hidden />
              )
            }
            name={team.name}
            meta={teamLine(data.books, team)}
            open={
              team.id || administrator ? (
                <button
                  type="button"
                  id={`team-rulebook-${team.id || "server"}`}
                  aria-label={`Change the books of ${team.id ? team.name : "the server"}`}
                  aria-pressed={editing === team.id || undefined}
                  disabled={
                    paused ||
                    (!enabled.length && (!team.id || team.rulebook === "none"))
                  }
                  onClick={() =>
                    unsaved.current && editing !== team.id
                      ? setNext(team.id)
                      : setEditing(team.id)
                  }
                />
              ) : undefined
            }
          />
        ))}
      </RowList>
      <Group
        name="Books"
        fact={administrator ? undefined : ROLE_UNSET.administrators}
      >
        <RowList label="Books" cells={{ action: true }}>
          {data.books.map((book) => (
            <ListRow
              key={book.id}
              item={book.id}
              name={book.name}
              meta={usedLine(book, data.teams)}
              action={
                <Switch
                  label={book.name}
                  hideLabel
                  checked={!!book.enabled}
                  disabled={!administrator || paused || write.isPending}
                  onCheckedChange={() => {
                    const by = columns
                      .filter((team) => team.selected.includes(book.id))
                      .map((team) => (team.id ? team.name : "the server"));
                    if (book.enabled && by.length)
                      return toast(
                        `${book.name} is used by ${new Intl.ListFormat("en-US").format(by)}`,
                        "error",
                      );
                    setBook(book.id, !book.enabled, () =>
                      toast(
                        `${book.name} turned ${book.enabled ? "off" : "on"}`,
                        "success",
                        { undo: () => setBook(book.id, !!book.enabled) },
                      ),
                    );
                  }}
                />
              }
            />
          ))}
        </RowList>
      </Group>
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
          No teams yet
        </Empty>
      )}
      {open && !paused && (
        <Chooser
          key={open.id}
          data={data}
          csrf={csrf}
          team={open}
          refresh={refresh}
          onUnsaved={(value) => {
            unsaved.current = value;
          }}
          onClose={() => setEditing(undefined)}
          onSaved={(before, saved) =>
            // A first book counts earlier games, which nothing takes back.
            toast(
              "Rulebooks saved",
              "success",
              before.selected.length
                ? { undo: () => void putBack(before, saved) }
                : {},
            )
          }
        />
      )}
      {next !== undefined && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard changes"
          onClose={() => setNext(undefined)}
          onConfirm={() => {
            setEditing(next);
            setNext(undefined);
          }}
        />
      )}
    </>
  );
}

function Chooser({
  data,
  csrf,
  team,
  refresh,
  onUnsaved,
  onClose,
  onSaved,
}: {
  data: RulebookSettings;
  csrf: string;
  team: BookTeam;
  refresh: Refresh;
  onUnsaved(value: boolean): void;
  onClose(): void;
  onSaved(before: BookTeam, saved: BookId[]): void;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, csrf, "team");
  // The choice stands on the books as they were when the pane opened.
  const [from, setFrom] = useState(team);
  const [selected, setSelected] = useState(team.selected);
  const [inherit, setInherit] = useState(!!team.inherited);
  const [confirming, setConfirming] = useState(false);
  const [reading, setReading] = useState(false);
  const shared = data.serverDefault.selected;
  const chosen = inherit ? shared : selected;
  const offered = choices(data.books);
  // A choice of before that is no longer offered still shows as the one held.
  if (
    from.selected.length &&
    !from.inherited &&
    !offered.some((one) => sameBooks(one, from.selected))
  )
    offered.unshift(from.selected);
  const names = (ids: readonly BookId[]) =>
    namesOf(data.books, ids).join(", then ") || NO_RULEBOOK;
  const held = offered.findIndex((one) => sameBooks(one, selected));
  const changed = !sameBooks(from.selected, chosen);
  const stale = /changed\. Reload/.test(write.error?.message ?? "");
  const busy = write.isPending || reading;
  const unsettled = settles(
    { selected: from.selected, inherited: !!from.inherited },
    chosen,
    inherit,
  );
  useEffect(() => {
    onUnsaved(unsettled);
    return () => onUnsaved(false);
  }, [unsettled, onUnsaved]);
  const whose = from.id ? from.name : "the server";
  const choose = (next: BookId[], asServer = false) => {
    write.reset();
    setInherit(asServer);
    setSelected(next);
  };
  const save = () => {
    if (busy) return;
    write.mutate(
      {
        action: "team-rulebook-set",
        ...(from.id ? { teamId: from.id } : { scope: "server" }),
        ...(inherit ? { rulebook: "default" } : { rulebooks: selected }),
        expectedVersion: from.version,
        confirmed: confirming,
      },
      {
        onSuccess: () => {
          onSaved(from, chosen);
          onClose();
        },
        onError: () => setConfirming(false),
      },
    );
  };
  const reload = async () => {
    setReading(true);
    const next = await refresh();
    setReading(false);
    const now = next && [serverOf(next), ...next.teams];
    const fresh = now?.find((one) => one.id === from.id);
    if (!fresh) return next && onClose();
    write.reset();
    setFrom(fresh);
    setInherit(!!fresh.inherited);
    setSelected(fresh.selected);
  };
  return (
    <Task
      links
      title={from.name}
      onClose={onClose}
      busy={write.isPending}
      footer={
        <div className="office-rulebooks__foot">
          {stale && (
            <p role="alert">
              <span>The books of {whose} changed while you chose.</span>
              <Button disabled={busy} onClick={() => void reload()}>
                Refresh
              </Button>
            </p>
          )}
          <Button
            variant="primary"
            disabled={busy || stale || !unsettled}
            onClick={() =>
              from.suspensions && changed ? setConfirming(true) : save()
            }
          >
            Save
          </Button>
        </div>
      }
    >
      <RadioGroup
        label="Rulebook"
        hideLabel
        className="office-rulebooks__choices"
        disabled={busy}
        value={inherit ? "server" : held < 0 ? "none" : String(held)}
        onValueChange={(value) =>
          value === "server"
            ? choose(chosen, true)
            : choose(offered[Number(value)] ?? [])
        }
        options={[
          ...(from.id
            ? [
                {
                  value: "server",
                  label: `As the server: ${names(shared)}`,
                  content: (
                    <span>
                      <b>As the server</b>
                      <small>{names(shared)}</small>
                    </span>
                  ),
                },
              ]
            : []),
          ...offered.map((ids, index) => ({
            value: String(index),
            label: names(ids),
            content: (
              <span>
                <b>{names(ids)}</b>
                <small>
                  {editionWords(
                    data.books.find((book) => book.id === ids[0])?.edition ??
                      "",
                  )}
                </small>
              </span>
            ),
          })),
          { value: "none", label: NO_RULEBOOK, content: <b>{NO_RULEBOOK}</b> },
        ]}
      />
      {write.error && !stale && (
        <Failure error={write.error} fallback={COULDNT_SAVE} />
      )}
      {confirming && (
        <ConfirmDialog
          title={`Change the books of ${whose}?`}
          confirm="Change"
          cancel="Keep the books"
          busy={write.isPending}
          onClose={() => setConfirming(false)}
          onConfirm={save}
        >
          <p>
            {!from.id
              ? "Teams on the server default have their open suspensions counted again. A first rulebook applies to earlier games."
              : from.version === 0
                ? "The first rulebook applies to earlier games. Open suspensions are counted again."
                : "Open suspensions are counted again, by the book in use on the day of each game."}
          </p>
        </ConfirmDialog>
      )}
    </Task>
  );
}
