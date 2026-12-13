import { Link, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import type { RulebookSettings } from "../../src/team/rules/books/settings";
import { Button, ConfirmDialog, Empty, Failure, Modal, toast } from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";

type Team = RulebookSettings["teams"][number];

export function RulebookControls({
  data,
  csrf,
  administrator,
  paused,
}: {
  data: RulebookSettings;
  csrf: string;
  administrator: boolean;
  paused: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const write = useWrite(guild, csrf, "team");
  const [editing, setEditing] = useState<Team | null>(null);
  const [selected, setSelected] = useState<Team["selected"]>([]);
  const [inherit, setInherit] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const enabled = data.books.filter((book) => book.enabled);
  const current = data.serverDefault;
  const effective = inherit ? current.selected : selected;
  const changed =
    editing &&
    (editing.selected.length !== effective.length ||
      effective.some((id) => !editing.selected.includes(id)));
  const nameOf = (id: string) =>
    data.books.find((book) => book.id === id)?.name ?? "None";
  const names = (ids: string[]) =>
    ids.length ? ids.map(nameOf).join(", ") : "None";
  const server: Team = {
    selected: current.selected,
    id: "",
    name: "Server default",
    rulebook: current.choice,
    version: current.version,
    inherited: false,
    suspensions: Number(data.teams.some((t) => t.inherited && t.suspensions)),
  };
  const edit = (team: Team) => {
    write.reset();
    setInherit(!!team.inherited);
    setSelected(team.selected);
    setEditing(team);
  };
  const save = () => {
    if (!editing || paused || write.isPending) return;
    write.mutate(
      {
        action: "team-rulebook-set",
        ...(editing.id ? { teamId: editing.id } : { scope: "server" }),
        ...(inherit ? { rulebook: "default" } : { rulebooks: selected }),
        expectedVersion: editing.version,
        confirmed: confirming,
      },
      {
        onSuccess: () => {
          setConfirming(false);
          setEditing(null);
          toast("Rulebooks saved.");
        },
      },
    );
  };
  return (
    <>
      {administrator && (
        <div className="record-list settings-books">
          {data.books.map((book) => {
            const used = data.teams.filter((team) =>
              team.selected.includes(book.id),
            );
            const action = book.enabled ? "Disable" : "Enable";
            return (
              <div className="record" key={book.id}>
                <div className="record-label">
                  <strong>{book.name}</strong>
                  <span>{book.edition}</span>
                  {used.length > 0 && (
                    <span>
                      Used by{" "}
                      {used.map((team, i) => (
                        <span key={team.id}>
                          {i ? ", " : ""}
                          <a href={`#team-rulebook-${team.id}`}>{team.name}</a>
                        </span>
                      ))}
                    </span>
                  )}
                </div>
                <Button
                  disabled={
                    paused ||
                    write.isPending ||
                    used.length > 0 ||
                    current.selected.includes(book.id)
                  }
                  aria-label={`${action} ${book.name}`}
                  onClick={() =>
                    write.mutate(
                      {
                        action: "rulebooks-set",
                        rulebook: book.id,
                        enabled: !book.enabled,
                      },
                      {
                        onSuccess: () =>
                          toast(
                            `${book.name} ${book.enabled ? "disabled" : "enabled"}.`,
                          ),
                        onError: (e) => toast(e.message, "error"),
                      },
                    )
                  }
                >
                  {action}
                </Button>
              </div>
            );
          })}
        </div>
      )}
      <div className="record-list settings-rulebook-choices">
        <div className="record">
          <div className="record-label">
            <strong>Server default</strong>
            <span>{names(current.selected)}</span>
          </div>
          {administrator && (
            <Button
              aria-label="Change default rulebook"
              disabled={paused || !enabled.length}
              onClick={() => edit(server)}
            >
              Change
            </Button>
          )}
        </div>
        {data.teams.map((team) => (
          <div className="record" key={team.id}>
            <div className="record-label">
              <strong>{team.name}</strong>
              <span>
                {team.inherited ? "Server default · " : ""}
                {names(team.selected)}
              </span>
            </div>
            <Button
              id={`team-rulebook-${team.id}`}
              aria-label={`Change rulebook for ${team.name}`}
              disabled={paused || (!enabled.length && team.rulebook === "none")}
              onClick={() => edit(team)}
            >
              Change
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
          No teams yet
        </Empty>
      )}
      {editing && !paused && (
        <Modal
          title={editing.name}
          busy={write.isPending}
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button
                disabled={write.isPending}
                onClick={() => setEditing(null)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={
                  write.isPending ||
                  (!changed && inherit === !!editing.inherited)
                }
                onClick={() =>
                  editing.suspensions && changed ? setConfirming(true) : save()
                }
              >
                Save
              </Button>
            </>
          }
        >
          <fieldset
            className="fieldset-plain setting-choices"
            disabled={write.isPending}
          >
            {editing.id && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={inherit}
                  onChange={(e) => setInherit(e.target.checked)}
                />
                Server default
              </label>
            )}
            {enabled.map((book) => (
              <label key={book.id} className="check-row">
                <input
                  type="checkbox"
                  checked={effective.includes(book.id)}
                  onChange={(e) => {
                    setInherit(false);
                    setSelected(
                      e.target.checked
                        ? [...effective, book.id]
                        : effective.filter((id) => id !== book.id),
                    );
                  }}
                />
                {book.name}
                {effective.length > 1 &&
                  effective.includes(book.id) &&
                  !enabled.some(
                    (other) =>
                      effective.includes(other.id) && other.parent === book.id,
                  ) && <span className="muted">Governing</span>}
              </label>
            ))}
            <label className="check-row">
              <input
                type="checkbox"
                checked={!effective.length && !inherit}
                onChange={() => {
                  setInherit(false);
                  setSelected([]);
                }}
              />
              None
            </label>
          </fieldset>
          {write.error && !confirming && <Failure error={write.error} />}
          {confirming && (
            <ConfirmDialog
              title={
                editing.id
                  ? `Change rulebook for ${editing.name}?`
                  : "Change the default rulebook?"
              }
              confirm="Change"
              busy={write.isPending}
              error={write.error}
              onClose={() => setConfirming(false)}
              onConfirm={save}
            >
              <p>
                {!editing.id
                  ? "Teams using the server default will recalculate open suspensions. A first rulebook applies to earlier games."
                  : editing.version === 0
                    ? "The first rulebook applies to earlier games. Open suspensions will be recalculated."
                    : "Open suspensions will be recalculated using the rulebook for their game date."}
              </p>
            </ConfirmDialog>
          )}
        </Modal>
      )}
    </>
  );
}
