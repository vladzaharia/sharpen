import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Form,
  NumberField,
  TextField,
  toast,
} from "../../../../packages/ui/src";
import { Task } from "../../../shell/side";
import {
  MAX_INTERVAL,
  MAX_PAIR_NAME,
  NAME_TAKEN,
  removeFromLog,
  type SkateLog,
  savePair,
} from "../skate-log";
import { useSkates } from "./context";
import { FormRefused } from "./deck-parts";
import { type SaveLog, useSaving } from "./use-saving";

/** A pair of skates: its name and how long a cut lasts it. */
export function PairForm({
  log,
  pairId,
  save,
  onDone,
  onClose,
}: {
  log: SkateLog;
  pairId?: string;
  save: SaveLog;
  /** With the pair it added or changed. */
  onDone: (pairId: string | undefined) => void;
  onClose: () => void;
}) {
  const { hold } = useSkates();
  const pair = log.pairs.find(({ id }) => id === pairId);
  const [name, setName] = useState(pair?.name ?? "");
  const [interval, setEvery] = useState(String(pair?.interval ?? 6));
  const [removing, setRemoving] = useState(false);
  const { busy, error, run } = useSaving();
  const changed =
    name !== (pair?.name ?? "") || interval !== String(pair?.interval ?? 6);
  const taken = error?.message === NAME_TAKEN;
  return (
    <>
      <Task
        title={pair ? "Edit pair" : "Add pair"}
        onClose={onClose}
        busy={busy}
        unsaved={changed}
        footer={
          <>
            <Button
              type="submit"
              form="skates-pair"
              variant="primary"
              size="big"
              wide
              disabled={busy || (!!pair && !changed)}
            >
              {pair ? "Save" : "Add pair"}
            </Button>
            {pair && (
              <Button
                variant="quiet"
                className="stride-skates-rest__remove"
                wide
                disabled={busy}
                onClick={() => setRemoving(true)}
              >
                Remove pair
              </Button>
            )}
          </>
        }
      >
        <Form
          id="skates-pair"
          className="stride-skates-rest__form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const next = savePair(log, name, Number(interval), pair?.id);
              await save(next);
              const id = pair?.id ?? next.pairs.at(-1)?.id;
              if (id) hold(id);
              toast(pair ? "Pair saved" : `${name.trim()} added`);
              onDone(id);
            });
          }}
        >
          <TextField
            label="Name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={MAX_PAIR_NAME}
            autoComplete="off"
            required
            error={taken ? NAME_TAKEN : undefined}
          />
          <NumberField
            label="Skates between sharpenings"
            inputMode="numeric"
            min={1}
            max={MAX_INTERVAL}
            step={1}
            value={interval}
            onChange={(event) => setEvery(event.target.value)}
            required
          />
          {!removing && !taken && <FormRefused error={error} />}
        </Form>
      </Task>
      {removing && pair && (
        <ConfirmDialog
          title={`Remove ${pair.name}?`}
          confirm="Remove pair"
          cancel="Keep pair"
          tone="danger"
          busy={busy}
          error={error}
          onClose={() => setRemoving(false)}
          onConfirm={() =>
            run(async () => {
              await save(removeFromLog(log, pair.id));
              toast("Pair removed");
              onDone(undefined);
            })
          }
        >
          <p>Its skates leave the log too.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
