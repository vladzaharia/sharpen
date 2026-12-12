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
  const edit = (team: Team) => {
    write.reset();
    setChoice(team.rulebook);
    setEditing(team);
  };
  const save = () => {
    if (!editing) return;
    write.mutate(
      {
        action: "team-rulebook-set",
        teamId: editing.id,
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
                  disabled={write.isPending || used.length > 0}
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
      {data.teams.length > 0 ? (
        <div className="record-list">
          {data.teams.map((team) => (
            <div className="record" key={team.id}>
              <div className="record-label">
                <strong>{team.name}</strong>
                <span>
                  {data.books.find((book) => book.id === team.rulebook)?.name ??
                    "None"}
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
      ) : (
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
              disabled={write.isPending || choice === editing.rulebook}
              onClick={() =>
                editing.suspensions ? setConfirming(true) : save()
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
          title={`Change rulebook for ${editing.name}?`}
          confirm="Change"
          busy={write.isPending}
          error={write.error}
          onClose={() => setConfirming(false)}
          onConfirm={save}
        >
          <p>
            {editing.version === 0
              ? "The first rulebook applies to earlier games. Open suspensions will be recalculated."
              : "Open suspensions will be recalculated using the rulebook for their game date."}
          </p>
        </ConfirmDialog>
      )}
    </Panel>
  );
}
