import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type Ref, useRef, useState } from "react";
import {
  Button,
  Field,
  Form,
  Group,
  Notice,
  SelectField,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import { workspaceKey } from "../../client";
import { useRosterDenial } from "../../office-roster";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { InFlight } from "../../ui";
import { useMutationPost } from "../../use-write";
import { scopedSearch } from "../../workspace";
import { tellsLine } from "./told";
import css from "./upload.css?url";

type UploadDone = {
  summary?: string;
  warnings?: string[];
  adds?: string[];
  moves?: string[];
  told?: number;
  pending?: { gameId: string; from: number; to: number }[];
  held?: string[];
  rows?: number;
  added?: number;
  updated?: number;
  skipped?: number;
};

/** A group of rows the file left to decide. Two rows may read the same, so each is counted. */
function Rows({ name, lines }: { name: string; lines: string[] }) {
  const seen = new Map<string, number>();
  if (!lines.length) return null;
  return (
    <Group name={name} fact={String(lines.length)}>
      <ul className="office-upload__rows">
        {lines.map((line) => {
          const occurrence = (seen.get(line) ?? 0) + 1;
          seen.set(line, occurrence);
          const at = line.indexOf(": ");
          return (
            <li key={`${line}:${occurrence}`}>
              {at < 0 ? (
                <b>{line}</b>
              ) : (
                <>
                  <b>{line.slice(0, at)}</b>
                  <span>{line.slice(at + 2)}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </Group>
  );
}

export function UploadFile({
  csrf,
  teams,
  initialTeam,
  guild,
  onClose,
  leaving,
}: {
  csrf: string;
  teams: { id: string; name: string; schedule?: boolean; roster?: boolean }[];
  initialTeam: string;
  guild: string;
  onClose: () => void;
  leaving?: Ref<(next: () => void) => void>;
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
  // What the file would do, shown before anything is added.
  const [look, setLook] = useState<UploadDone | null>(null);
  const [done, setDone] = useState<UploadDone | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<(Error & { field?: string }) | null>(null);
  const submit = async (
    chosen: File | null,
    confirmMoves?: UploadDone["pending"],
    check = false,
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
      // Once the file has been shown, what is added is the text that was shown.
      const again = !check && (!!look || !!confirmMoves);
      if (
        again &&
        (!pending || pending.kind !== kind || pending.team !== team)
      ) {
        setError(new Error("The team changed. Upload the file again."));
        return;
      }
      const text = again && pending ? pending.text : await chosen.text();
      const result = await upload<UploadDone>({
        teamId: team,
        kind,
        text,
        confirmMoves,
        ...(check && { check: true }),
      });
      if (check) {
        preview.current = { team, kind, text };
        setLook(result);
        return;
      }
      setLook(null);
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
  const shown = done ?? look;
  const moves = shown?.moves ?? [];
  const noun = kind === "schedule" ? "game" : "player";
  const { rows = 0, added = 0, updated = 0, skipped = 0 } = shown ?? {};
  const already = Math.max(0, rows - added - updated - skipped);
  // The one thing the shown file can still do, if anything.
  const act = added
    ? `Add ${plural(added, noun)}`
    : updated
      ? `Update ${plural(updated, noun)}`
      : moves.length
        ? `Move ${plural(moves.length, "game")}`
        : look?.held?.length
          ? "Add file"
          : null;
  const sum = look
    ? [
        `${plural(rows, noun)} in the file`,
        already && `${already} already there`,
      ]
        .filter(Boolean)
        .join(", ")
    : added && skipped
      ? [`${added} added`, updated && `${updated} updated`, `${skipped} not`]
          .filter(Boolean)
          .join(", ")
      : done?.summary;
  const spinner = busy && (
    <InFlight>{done ? "Moving games" : look ? "Adding" : "Uploading"}</InFlight>
  );
  return (
    <Task
      links
      title="Add from a file"
      fact={
        done && selected
          ? `${selected.name} ${kind}`
          : look
            ? selected?.name
            : undefined
      }
      onClose={onClose}
      leaving={leaving}
      busy={busy}
      unsaved={!done && !!file}
      footer={
        done ? (
          <div className="office-upload__foot">
            <Link
              className={buttonClass({ wide: true })}
              disabled={busy}
              to={kind === "schedule" ? "/games" : "/players"}
              search={scopedSearch({}, guild, { team })}
            >
              {kind === "schedule" ? "Open games" : "Open players"}
            </Link>
            {moves.length ? (
              <Button
                variant="primary"
                wide
                disabled={busy || !done.pending?.length}
                onClick={() => void submit(file, done.pending)}
              >
                Move {plural(moves.length, "game")}
              </Button>
            ) : (
              <Button wide disabled={busy} onClick={onClose}>
                Done
              </Button>
            )}
          </div>
        ) : look ? (
          <div className="office-upload__foot">
            <Button
              wide
              disabled={busy}
              onClick={() => {
                setError(null);
                setFile(null);
                setLook(null);
              }}
            >
              Back
            </Button>
            {act && (
              <Button
                variant="primary"
                wide
                disabled={busy}
                onClick={() =>
                  void submit(file, added || updated ? undefined : look.pending)
                }
              >
                {act}
              </Button>
            )}
          </div>
        ) : (
          <Button
            type="submit"
            form="office-upload"
            variant="primary"
            wide
            disabled={busy || !file}
          >
            Upload
          </Button>
        )
      }
    >
      <Styles href={css} />
      {shown ? (
        <div className="office-upload">
          {sum && (
            <p className="office-upload__sum" role="status">
              {sum}
            </p>
          )}
          {look && <Rows name="To add" lines={shown.adds ?? []} />}
          <Rows name="To move" lines={moves} />
          {/* Who hears is said beside the button that moves, and only there. */}
          {moves.length > 0 && (done || (!added && !updated)) && (
            <p>
              {tellsLine({ players: shown.told ?? 0, channel: false }, true)}
            </p>
          )}
          <Rows name="Not added" lines={shown.warnings ?? []} />
          {error && <Notice tone="error">{error.message}</Notice>}
          {spinner}
        </div>
      ) : (
        <Form
          id="office-upload"
          className="office-upload"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(file, undefined, true);
          }}
        >
          <div className="office-upload__pick">
            <span aria-hidden>Team</span>
            {teams.length > 3 ? (
              <SelectField
                label="Team"
                hideLabel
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
            ) : (
              <Slab
                label="Team"
                disabled={busy}
                value={team}
                onChange={(value) => {
                  setError(null);
                  setTeam(value);
                }}
                options={teams.map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
              />
            )}
          </div>
          <div className="office-upload__pick">
            <span aria-hidden>What's in it</span>
            <Slab
              label="What's in it"
              disabled={busy}
              value={kind}
              onChange={(value) => {
                setError(null);
                setKind(value);
              }}
              options={[
                {
                  value: "schedule",
                  label: "Schedule",
                  disabled: selected?.schedule === false,
                },
                {
                  value: "roster",
                  label: "Roster",
                  disabled: selected?.roster === false,
                },
              ]}
            />
          </div>
          <Field
            label="File"
            error={error?.field === "file" ? error.message : null}
          >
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
          {spinner}
        </Form>
      )}
    </Task>
  );
}
