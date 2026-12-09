import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { PositionsImport } from "../../src/team/positions-import";
import { post, workspaceKey } from "../client";
import { Button, Failure, Field, Form, Modal, Table, toast } from "../ui";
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
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<PositionsImport | null>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const send = (dryRun: boolean, text = csv) =>
    post<Answer>("/api/team/action", guild, csrf, {
      requestId: crypto.randomUUID(),
      action: "positions-import",
      dryRun,
      csv: text,
    });
  const choose = async (file: File | undefined) => {
    setPreview(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setError(new Error("That file is too large."));
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      setCsv(text);
      setPreview((await send(true, text)).positions);
    } catch (failure) {
      setError(failure as Error);
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    if (sending.current) return;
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
      setError(failure as Error);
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
        <Button
          type="submit"
          form="positions-import"
          variant="primary"
          disabled={busy || !preview || preview.matched === 0}
        >
          Import
        </Button>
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
        {error && <Failure error={error} />}
        {preview && (
          <>
            <p>
              <strong>{preview.matched} matched</strong>
              {left > 0 && ` · ${left} not imported`}
              {preview.kept > 0 &&
                ` · ${preview.kept} kept, set by the player or a Captain`}
            </p>
            {preview.rows.length > 0 && (
              <Table
                label="Not imported"
                headers={["Player", "Reason"]}
                rows={preview.rows.map((row) => ({
                  key: row.line,
                  cells: [`${row.name} · row ${row.line}`, row.reason],
                }))}
              />
            )}
          </>
        )}
      </Form>
    </Modal>
  );
}
