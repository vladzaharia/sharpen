import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { workspaceKey } from "../client";
import { ListRow, RowList } from "../list";
import { useRosterDenial } from "../office-roster";
import {
  Button,
  Field,
  Form,
  InFlight,
  Modal,
  Notice,
  SelectField,
  toast,
} from "../ui";
import { useMutationPost } from "../use-write";
import { scopedSearch } from "../workspace";
import { plural } from "./format";
import { LeagueStyles } from "./season-list";
import { Segmented } from "./segmented";

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Couldn’t do that. Try again.";

type UploadDone = {
  summary?: string;
  warnings?: string[];
  moves?: string[];
  pending?: { gameId: string; from: number; to: number }[];
};

// Duplicate lines are distinct skipped file rows.
function uploadLines(done: UploadDone) {
  const seen = new Map<string, number>();
  const moves = done.moves ?? [];
  return [...moves, ...(done.warnings ?? [])].map((line, index) => {
    const occurrence = (seen.get(line) ?? 0) + 1;
    seen.set(line, occurrence);
    return { line, id: `${line}:${occurrence}`, move: index < moves.length };
  });
}

export function UploadFile({
  csrf,
  teams,
  initialTeam,
  guild,
  onClose,
}: {
  csrf: string;
  teams: { id: string; name: string; schedule?: boolean; roster?: boolean }[];
  initialTeam: string;
  guild: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const denied = useRosterDenial(guild, "team-league");
  const upload = useMutationPost("/api/team/upload", guild, csrf);
  const sending = useRef(false);
  const [team, setTeam] = useState(initialTeam || (teams[0]?.id ?? ""));
  const selected = teams.find((item) => item.id === team);
  const [preferred, setKind] = useState("schedule");
  const kind =
    selected?.schedule === false
      ? "roster"
      : selected?.roster === false
        ? "schedule"
        : preferred;
  const preview = useRef<{ text: string; kind: string; team: string } | null>(
    null,
  );
  const [done, setDone] = useState<UploadDone | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<(Error & { field?: string }) | null>(null);
  const submit = async (
    chosen: File | null,
    confirmMoves?: UploadDone["pending"],
  ) => {
    if (sending.current) return;
    setError(null);
    if (!selected) {
      setError(new Error("Choose a team."));
      return;
    }
    if (!chosen || chosen.size === 0) {
      setError(Object.assign(new Error("Choose a file."), { field: "file" }));
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const pending = preview.current;
      if (
        confirmMoves &&
        (!pending || pending.kind !== kind || pending.team !== team)
      ) {
        setError(new Error("The team changed. Upload the file again."));
        return;
      }
      const text = confirmMoves && pending ? pending.text : await chosen.text();
      const result = await upload<UploadDone>({
        teamId: team,
        kind,
        text,
        confirmMoves,
      });
      preview.current = result.pending?.length ? { team, kind, text } : null;
      await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      // Rows that were skipped or need a decision stay on screen; a clean upload is a toast.
      if (result.warnings?.length || result.moves?.length) setDone(result);
      else {
        toast(result.summary ?? "File added.");
        onClose();
      }
    } catch (failure) {
      if (denied(failure)) {
        onClose();
        return;
      }
      setError(failure as Error & { field?: string });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const problem = (field: string) =>
    error?.field === field ? error.message : null;
  return (
    <Modal
      className="league-upload"
      title="Upload"
      onClose={onClose}
      busy={busy}
      footer={
        done ? (
          <>
            {done.moves?.length ? (
              <Button
                variant="primary"
                disabled={busy || !done.pending?.length}
                onClick={() => void submit(file, done.pending)}
              >
                Move {plural(done.moves.length, "game")}
              </Button>
            ) : null}
            <Link
              className="button button--quiet"
              disabled={busy}
              to={kind === "schedule" ? "/games" : "/players"}
              search={scopedSearch({}, guild, { team })}
            >
              {kind === "schedule" ? "Open games" : "Open players"}
            </Link>
            <Button disabled={busy} onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="league-upload"
              variant="primary"
              disabled={busy}
            >
              Upload
            </Button>
          </>
        )
      }
    >
      <LeagueStyles />
      {done ? (
        <div className="stack">
          <strong>{selected?.name}</strong>
          <p role="status">{done.summary}</p>
          <RowList label="Rows to check" cells={{}}>
            {uploadLines(done).map(({ line, id, move }) => (
              <ListRow
                key={id}
                name={line}
                className="list-row--wrap"
                meta={move ? "Pending move" : undefined}
              />
            ))}
          </RowList>
        </div>
      ) : (
        <Form
          id="league-upload"
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(file);
          }}
        >
          {teams.length === 1 && <strong>{selected?.name}</strong>}
          {teams.length > 1 && (
            <SelectField
              label="Team"
              required
              disabled={busy}
              value={team}
              onValueChange={(value) => {
                setError(null);
                setTeam(value);
              }}
              options={teams.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
            />
          )}
          <Segmented label="Type" fill>
            <Button
              aria-pressed={kind === "schedule"}
              disabled={busy || selected?.schedule === false}
              onClick={() => {
                setError(null);
                setKind("schedule");
              }}
            >
              Schedule
            </Button>
            <Button
              aria-pressed={kind === "roster"}
              disabled={busy || selected?.roster === false}
              onClick={() => {
                setError(null);
                setKind("roster");
              }}
            >
              Roster
            </Button>
          </Segmented>
          <Field label="File" error={problem("file")}>
            <input
              name="file"
              type="file"
              accept=".csv,.txt,.html,text/*"
              required
              disabled={busy}
              onChange={(event) => {
                setError(null);
                setFile(event.target.files?.[0] ?? null);
              }}
            />
          </Field>
          {error && error.field !== "file" && (
            <Notice tone="error">{error.message}</Notice>
          )}
        </Form>
      )}
      {busy && <InFlight>{done ? "Moving games" : "Uploading"}</InFlight>}
      {done && error && <Notice tone="error">{error.message}</Notice>}
    </Modal>
  );
}
