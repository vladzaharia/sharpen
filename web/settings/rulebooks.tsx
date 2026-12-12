import { Link, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import type { RulebookSettings } from "../../src/team/rules/books/settings";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Modal,
  Panel,
  SelectField,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";

type Team = RulebookSettings["teams"][number];

export function RulebookControls({
  data,
  csrf,
  administrator,
}: {
  data: RulebookSettings;
  csrf: string;
  administrator: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const write = useWrite(guild, csrf, "team");
  const [editing, setEditing] = useState<Team | null>(null);
  const [choice, setChoice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const enabled = data.books.filter((book) => book.enabled);
  const current = data.serverDefault ?? { choice: "none", version: 0 };
  const nameOf = (id: string) =>
    data.books.find((book) => book.id === id)?.name ?? "None";
  const server: Team = {
    id: "",
    name: "Server default",
    rulebook: current.choice,
    version: current.version,
    inherited: false,
    suspensions: Number(data.teams.some((t) => t.inherited && t.suspensions)),
  };
  const edit = (team: Team) => {
    write.reset();
    setChoice(team.inherited ? "default" : team.rulebook);
    setEditing(team);
  };
  const save = () => {
    if (!editing) return;
    write.mutate(
      {
        action: "team-rulebook-set",
        ...(editing.id ? { teamId: editing.id } : { scope: "server" }),
        rulebook: choice,
        expectedVersion: editing.version,
        confirmed: confirming,
      },
      {
        onSuccess: () => {
          setConfirming(false);
          setEditing(null);
          toast("Rulebook saved.");
        },
      },
    );
  };
  return (
    <Panel title="Rulebooks">
      {administrator && (
        <div className="record-list">
          {data.books.map((book) => {
            const used = data.teams.filter((team) => team.rulebook === book.id);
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
                    write.isPending ||
                    used.length > 0 ||
                    current.choice === book.id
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
      <div className="record-list">
        <div className="record">
          <div className="record-label">
            <strong>Server default</strong>
            <span>{nameOf(current.choice)}</span>
          </div>
          {administrator && (
            <Button
              aria-label="Change default rulebook"
              disabled={!enabled.length}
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
                {nameOf(team.rulebook)}
              </span>
            </div>
            <Button
              id={`team-rulebook-${team.id}`}
              aria-label={`Change rulebook for ${team.name}`}
              disabled={!enabled.length && team.rulebook === "none"}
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
            <Link
              className="button"
              to="/teams"
              search={scopedSearch(search, guild, { action: "add-team" })}
            >
              Add team
            </Link>
          }
        >
          No teams yet
        </Empty>
      )}
      {editing && !confirming && (
        <Modal
          title={editing.name}
          busy={write.isPending}
          onClose={() => setEditing(null)}
          footer={
            <Button
              variant="primary"
              disabled={
                write.isPending ||
                choice === (editing.inherited ? "default" : editing.rulebook)
              }
              onClick={() =>
                editing.suspensions &&
                (choice === "default" ? current.choice : choice) !==
                  editing.rulebook
                  ? setConfirming(true)
                  : save()
              }
            >
              Save
            </Button>
          }
        >
          <SelectField
            label="Rulebook"
            value={choice}
            options={[
              ...(editing.id
                ? [
                    {
                      value: "default",
                      label: `Server default · ${nameOf(current.choice)}`,
                    },
                  ]
                : []),
              { value: "none", label: "None" },
              ...enabled.map((book) => ({ value: book.id, label: book.name })),
            ]}
            onValueChange={setChoice}
          />
          {write.error && <Failure error={write.error} />}
        </Modal>
      )}
      {editing && confirming && (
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
    </Panel>
  );
}
