import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button, Failure, InFlight, toast } from "../../../packages/ui/src";
import { counted } from "../../../src/copy";
import type { PositionsImport } from "../../../src/team/positions-import";
import { workspaceKey } from "../../client";
import { useRosterDenial } from "../../office-roster";
import { useMutationPost } from "../../use-write";
import { OfficePane, PaneRows } from "./parts/office-pane";

const MAX_BYTES = 150_000;
type Answer = { positions: PositionsImport };

/** Positions from the sign-up export: choose it, see who matches, then import. */
export function ImportPositions({
  guild,
  csrf,
  onClose,
}: {
  guild: string;
  csrf: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const denied = useRosterDenial(guild, "team-players");
  const [source, setSource] = useState<File>();
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<PositionsImport | null>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [again, setAgain] = useState(false);
  const submit = useMutationPost("/api/team/action", guild, csrf);
  const send = (dryRun: boolean, text = csv) =>
    submit<Answer>(
      { action: "positions-import", dryRun, csv: text },
      dryRun ? "preview" : "import",
    );
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setPreview(null);
    setCsv("");
    setAgain(false);
    setSource(file);
    if (file.size === 0) return setError(new Error("This file is empty."));
    if (file.size > MAX_BYTES)
      return setError(
        new Error("This file is too large. The limit is 150 KB."),
      );
    setError(null);
    setBusy(true);
    try {
      const text = await file.text();
      setCsv(text);
      setPreview((await send(true, text)).positions);
    } catch (failure) {
      if (!denied(failure)) {
        setError(failure as Error);
        setAgain(true);
      }
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    if (sending.current || busy || !csv || !preview?.matched) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const { positions } = await send(false);
      toast(
        positions.imported
          ? `${counted(positions.imported, "player")} imported.`
          : "Nothing changed.",
      );
      await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      onClose();
    } catch (failure) {
      if (!denied(failure)) setError(failure as Error);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const counts = preview
    ? [
        { label: "Matched", count: preview.matched },
        { label: "Not imported", count: preview.unmatched + preview.invalid },
        { label: "Already set", count: preview.kept },
      ].filter((line, at) => at === 0 || line.count > 0)
    : [];
  return (
    <OfficePane
      title="Import positions"
      onClose={onClose}
      busy={busy}
      footer={
        <Button
          variant="primary"
          disabled={busy || !preview?.matched}
          onClick={() => void run()}
        >
          Import{preview?.matched ? ` ${preview.matched}` : ""}
        </Button>
      }
    >
      <div className="office-players__import">
        <div className="office-players__import-file">
          <span id="positions-file">File</span>
          {source && <b id="positions-name">{source.name}</b>}
          <label className="button" data-disabled={busy || undefined}>
            <input
              name="file"
              type="file"
              className="sr-only"
              accept=".csv,.txt,text/*"
              aria-labelledby="positions-file positions-choose"
              aria-describedby={source ? "positions-name" : undefined}
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                // The same file, corrected, can be chosen again.
                event.target.value = "";
                void choose(file);
              }}
            />
            <span id="positions-choose">
              {source ? "Choose another" : "Choose a file"}
            </span>
          </label>
        </div>
        {busy && (
          <InFlight>{preview ? "Importing" : "Matching players"}</InFlight>
        )}
        {error && (
          <Failure
            error={error}
            fallback={
              preview ? "Couldn’t import positions" : "Couldn’t check positions"
            }
            retry={again && source ? () => void choose(source) : undefined}
          />
        )}
        {preview && (
          <>
            <div role="status">
              <dl className="office-players__import-counts">
                {counts.map((line) => (
                  <div key={line.label}>
                    <dt>{line.label}</dt>
                    <dd>{line.count}</dd>
                  </div>
                ))}
              </dl>
            </div>
            {preview.rows.length > 0 && (
              <section>
                <h3>Not imported</h3>
                <PaneRows
                  label="Not imported"
                  rows={preview.rows.map((row) => ({
                    key: String(row.line),
                    name: row.name || `Row ${row.line}`,
                    under: row.name ? [`Row ${row.line}`] : [],
                    end: row.reason,
                  }))}
                />
              </section>
            )}
          </>
        )}
      </div>
    </OfficePane>
  );
}
