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

type Draft = { feel: Remark["feel"]; note: string };

const keyOf = (editor: Editor, id: string) =>
  `hone-remark:${editor.state.self?.id}:${id}`;

function kept(key: string): Draft | undefined {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) : undefined;
  } catch {
    // A restricted browser holds the words as long as the page.
  }
}

function keep(key: string, draft?: Draft) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    // As above.
  }
}

/** How one logged session went, as it is being told. What is typed stays in
 * this tab until the log has it: a refused write or no signal loses nothing. */
export function useRemark(editor: Editor, session?: PracticeLog) {
  const key = keyOf(editor, session?.id ?? "");
  const [draft, set] = useState(() => (session ? kept(key) : undefined));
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
      keep(key, both);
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
        keep(key);
        set(undefined);
      }
      return ok;
    },
    drop: () => keep(key),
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
