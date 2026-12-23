import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Building2, Check, ClipboardCheck, Pencil } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Crest,
  Empty,
  Failure,
  Switch,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import type { RulebookSettings } from "../../../src/team/rules/books/settings";
import { QueryContent } from "../../dashboard";
import { Place } from "../../shell/place";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { useWrite } from "../../use-write";
import { scopedSearch, teamOverviewQuery, useWorkspace } from "../../workspace";
import {
  type BookId,
  type BookTeam,
  goTogether,
  governing,
  sameBooks,
  settles,
} from "./rulebook-choice";
import css from "./rulebooks.css?url";
import { leagueSourcesQuery } from "./settings-sections/league-data";

type Access = { administrator: boolean; paused: boolean };

export function RulebooksPage({
  notice,
  ...access
}: Access & { notice?: ReactNode }) {
  const { guild } = useWorkspace();
  const query = useQuery(leagueSourcesQuery(guild));
  const books = query.data?.rulebooks?.books;
  return (
    <Place
      id="office-rulebooks"
      title="Rulebooks"
      paint="snow"
      low
      sign={<ClipboardCheck />}
      fact={books && `${books.filter((book) => book.enabled).length} on`}
      wide
    >
      <Styles href={css} />
      <div className="office-rulebooks">
        {notice}
        <QueryContent query={query}>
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
              <Empty>No rulebooks available</Empty>
            )
          }
        </QueryContent>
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
  const server = serverOf(data);
  const columns = [server, ...data.teams];
  const enabled = data.books.filter((book) => book.enabled);
  const open = columns.find((team) => team.id === editing);
  const short = (team: BookTeam) => (team.id ? team.name : "Server");
  return (
    <>
      <div className="office-rulebooks__wide">
        {/* biome-ignore-start lint/a11y/noRedundantRoles: the narrow layout turns the table into blocks, which drops its roles */}
        <table role="table" data-many={columns.length > 3 || undefined}>
          <caption className="sr-only">Rulebooks</caption>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">
                Book
              </th>
              <th role="columnheader" scope="col">
                On
              </th>
              {columns.map((team) => (
                <th role="columnheader" scope="col" key={team.id}>
                  {team.id ? (
                    <Crest
                      decorative
                      size={28}
                      team={
                        overview.data?.teams.find(
                          (one) => one.id === team.id,
                        ) ?? { name: team.name }
                      }
                    />
                  ) : (
                    <Building2 size={24} aria-hidden />
                  )}
                  <span>{short(team)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {data.books.map((book) => {
              const used = data.teams.filter((team) =>
                team.selected.includes(book.id),
              );
              return (
                <tr role="row" key={book.id}>
                  <th role="rowheader" scope="row">
                    <b>{book.name}</b>
                    <small>{book.edition}</small>
                    {used.length > 0 && (
                      <small>
                        Used by {used.map((team) => team.name).join(", ")}
                      </small>
                    )}
                  </th>
                  <td role="cell">
                    <Switch
                      label={book.name}
                      hideLabel
                      checked={!!book.enabled}
                      disabled={
                        !administrator ||
                        paused ||
                        write.isPending ||
                        used.length > 0 ||
                        server.selected.includes(book.id)
                      }
                      onCheckedChange={() =>
                        write.mutate(
                          {
                            action: "rulebooks-set",
                            rulebook: book.id,
                            enabled: !book.enabled,
                          },
                          {
                            onSuccess: () =>
                              toast(
                                `${book.name} ${book.enabled ? "off" : "on"}`,
                              ),
                            onError: (error) => toast(error.message, "error"),
                          },
                        )
                      }
                    />
                  </td>
                  {columns.map((team) => (
                    <td role="cell" key={team.id} data-of={short(team)}>
                      {team.selected.includes(book.id) ? (
                        <span className="office-rulebooks__has">
                          <Check size={20} aria-label="Yes" />
                          {governing(data.books, team.selected) === book.id && (
                            <small>Governs</small>
                          )}
                        </span>
                      ) : (
                        <span className="office-rulebooks__not">
                          <span aria-hidden>–</span>
                          <span className="sr-only">No</span>
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          <tfoot role="rowgroup">
            <tr role="row">
              <td role="cell" colSpan={2} />
              {columns.map((team) => (
                <td role="cell" key={team.id} data-of={short(team)}>
                  <small>
                    {!team.id
                      ? "Default"
                      : team.inherited
                        ? "As the server"
                        : "Its own"}
                  </small>
                  {(team.id || administrator) && (
                    <Button
                      id={`team-rulebook-${team.id || "server"}`}
                      aria-label={`Change the books of ${team.id ? team.name : "the server"}`}
                      aria-pressed={editing === team.id || undefined}
                      disabled={
                        paused ||
                        (!enabled.length &&
                          (!team.id || team.rulebook === "none"))
                      }
                      onClick={() =>
                        unsaved.current && editing !== team.id
                          ? setNext(team.id)
                          : setEditing(team.id)
                      }
                    >
                      <Pencil size={18} aria-hidden />
                      <span>Change</span>
                    </Button>
                  )}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
        {/* biome-ignore-end lint/a11y/noRedundantRoles: the narrow layout turns the table into blocks, which drops its roles */}
      </div>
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
        />
      )}
      {next !== undefined && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard"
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
}: {
  data: RulebookSettings;
  csrf: string;
  team: BookTeam;
  refresh: Refresh;
  onUnsaved(value: boolean): void;
  onClose(): void;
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
  const enabled = data.books.filter((book) => book.enabled);
  const nameOf = (id: BookId) =>
    data.books.find((book) => book.id === id)?.name ?? "None";
  const clash = !goTogether(data.books, chosen);
  const governs = governing(data.books, chosen);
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
          toast("Rulebooks saved");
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
          {clash && (
            <p role="alert">
              {new Intl.ListFormat("en-US").format(chosen.map(nameOf))} don’t go
              together
            </p>
          )}
          {stale && (
            <p role="alert">
              <span>The books of {whose} changed while you chose.</span>
              <Button disabled={busy} onClick={() => void reload()}>
                Refresh
              </Button>
            </p>
          )}
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy || clash || stale || !unsettled}
            onClick={() =>
              from.suspensions && changed ? setConfirming(true) : save()
            }
          >
            Save
          </Button>
        </div>
      }
    >
      <fieldset className="office-rulebooks__choices" disabled={busy}>
        <legend className="sr-only">Books</legend>
        {from.id && (
          <Checkbox
            name="as-server"
            checked={inherit}
            onCheckedChange={(on) => choose(chosen, on)}
            label={
              <span>
                <b>As the server</b>
                <small>
                  {shared.length ? shared.map(nameOf).join(", ") : "None"}
                </small>
              </span>
            }
          />
        )}
        {enabled.map((book) => (
          <Checkbox
            key={book.id}
            name="book"
            value={book.id}
            checked={chosen.includes(book.id)}
            onCheckedChange={(on) =>
              choose(
                on
                  ? [...chosen, book.id]
                  : chosen.filter((id) => id !== book.id),
              )
            }
            label={
              <span>
                <b>{book.name}</b>
                <small>{book.edition}</small>
                {governs === book.id && !clash && <em>Governs</em>}
              </span>
            }
          />
        ))}
        <Checkbox
          name="none"
          checked={!chosen.length && !inherit}
          onCheckedChange={() => choose([])}
          label={<b>None</b>}
        />
      </fieldset>
      {write.error && !stale && <Failure error={write.error} />}
      {confirming && (
        <ConfirmDialog
          title={`Change the books of ${whose}?`}
          confirm="Change"
          cancel="Keep them"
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
