import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { PositionsImport } from "../../src/team/positions-import";
import { workspaceKey } from "../client";
import { ListRow, RowList } from "../list";
import { useRosterDenial } from "../office-roster";
import { Button, Failure, Field, Form, InFlight, Modal, toast } from "../ui";
import { useMutationPost } from "../use-write";
import { plural } from "./format";

const MAX_BYTES = 150_000;
type Answer = { positions: PositionsImport };

/** Import positions (design D15): choose the sign-up export, see who matches, then import. */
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
  const submit = useMutationPost("/api/team/action", guild, csrf);
  const send = (dryRun: boolean, text = csv) =>
    submit<Answer>(
      {
        action: "positions-import",
        dryRun,
        csv: text,
      },
      dryRun ? "preview" : "import",
    );
  const choose = async (file: File | undefined) => {
    setPreview(null);
    setCsv("");
    setError(null);
    setSource(undefined);
    if (!file) return;
    if (file.size === 0) {
      setError(new Error("This file is empty."));
      return;
    }
    if (file.size > MAX_BYTES) {
      setError(new Error("That file is too large."));
      return;
    }
    setSource(file);
    setBusy(true);
    try {
      const text = await file.text();
      setCsv(text);
      setPreview((await send(true, text)).positions);
    } catch (failure) {
      if (!denied(failure)) setError(failure as Error);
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
          ? `${plural(positions.imported, "player")} imported.`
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
  const left = preview ? preview.unmatched + preview.invalid : 0;
  return (
    <Modal
      title="Import positions"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="positions-import"
            variant="primary"
            disabled={busy || !preview || preview.matched === 0}
          >
            Import
          </Button>
        </>
      }
    >
      <Form
        id="positions-import"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <Field label="File">
          <input
            name="file"
            type="file"
            accept=".csv,.txt,text/*"
            disabled={busy}
            onChange={(event) => void choose(event.target.files?.[0])}
          />
        </Field>
        {busy && (
          <InFlight>{preview ? "Importing" : "Matching players"}</InFlight>
        )}
        {error && (
          <Failure
            error={error}
            retry={!preview && source ? () => void choose(source) : undefined}
          />
        )}
        {preview && (
          <>
            <div className="position-counts" role="status">
              <strong>{preview.matched} matched</strong>
              {left > 0 && <span>{left} not imported</span>}
              {preview.kept > 0 && <span>{preview.kept} already set</span>}
            </div>
            {preview.rows.length > 0 && (
              <RowList label="Not imported" cells={{}}>
                {preview.rows.map((row) => (
                  <ListRow
                    key={row.line}
                    name={row.name || `Row ${row.line}`}
                    meta={
                      row.name ? `Row ${row.line} · ${row.reason}` : row.reason
                    }
                  />
                ))}
              </RowList>
            )}
          </>
        )}
      </Form>
    </Modal>
  );
}
