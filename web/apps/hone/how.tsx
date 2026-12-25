import { useState } from "react";
import { Chips, Notice, TextArea } from "../../../packages/ui/src";
import {
  FEELS,
  HOW_IT_WENT,
  LOG_NOTE_MAX,
  NOTE_OFFLINE,
  ONLY_YOU_SEE_IT,
} from "../../../src/copy";
import type {
  PracticeLog,
  Remark,
} from "../../../src/team/coaching/practice-api";
import { Styles } from "../../shell/styles";
import css from "./how.css?url";
import type { Editor } from "./practice/session";
import { type Draft, keepRemark, keptRemark, remarkKey } from "./remark-keep";

/** How one logged session went, as it is being told. What is typed stays in
 * this tab until the log has it: a refused write or no signal loses nothing. */
export function useRemark(editor: Editor, session?: PracticeLog) {
  const key = remarkKey(editor.state.self?.id, session?.id ?? "");
  const [draft, set] = useState(() => keptRemark(key));
  const [failed, say] = useState("");
  const saved: Draft = { feel: session?.feel, note: session?.note ?? "" };
  const now = draft ?? saved;
  const dirty =
    !!session &&
    (now.feel !== saved.feel || now.note.trim() !== saved.note.trim());
  return {
    ...now,
    dirty,
    change(next: Partial<Draft>) {
      const both = { ...now, ...next };
      set(both);
      say("");
      keepRemark(key, both);
    },
    failed,
    /** False on a refused or failed write, and with no signal. */
    async save() {
      if (!session || !dirty) return true;
      if (!navigator.onLine) {
        say(NOTE_OFFLINE);
        return false;
      }
      say("");
      const ok = await editor.send(
        {
          op: "remark",
          id: session.id,
          ...(now.feel && { feel: now.feel }),
          ...(now.note.trim() && { note: now.note }),
        },
        undefined,
        {
          failed: (message) => say(navigator.onLine ? message : NOTE_OFFLINE),
        },
      );
      if (ok) {
        keepRemark(key);
        set(undefined);
      }
      return ok;
    },
    drop: () => keepRemark(key),
  };
}

export function HowFields({ how }: { how: ReturnType<typeof useRemark> }) {
  return (
    <div className="hone-how">
      <Styles href={css} />
      <fieldset>
        <legend>{HOW_IT_WENT}</legend>
        <Chips
          label={HOW_IT_WENT}
          single
          options={([3, 2, 1] as const).map((n) => ({
            value: String(n),
            label: FEELS[n],
          }))}
          value={how.feel ? [String(how.feel)] : []}
          onChange={([next]) =>
            how.change({
              feel: next ? (Number(next) as Remark["feel"]) : undefined,
            })
          }
        />
      </fieldset>
      <TextArea
        label="Note"
        hint={ONLY_YOU_SEE_IT}
        name="note"
        rows={2}
        grow
        maxLength={LOG_NOTE_MAX}
        value={how.note}
        onChange={(event) => how.change({ note: event.currentTarget.value })}
      />
    </div>
  );
}

/** Why it was not saved, to stand at the button that saves. */
export function HowFailed({ how }: { how: ReturnType<typeof useRemark> }) {
  return how.failed ? <Notice tone="error">{how.failed}</Notice> : null;
}
