import { useState } from "react";
import { Notice, TextArea } from "../../../packages/ui/src";
import {
  LOG_NOTE_MAX,
  NOTE_NEXT,
  NOTE_OFFLINE,
  ONLY_YOU_SEE_IT,
} from "../../../src/copy";
import { Styles } from "../../shell/styles";
import css from "./how.css?url";
import type { Editor } from "./practice/session";
import { keepRemark, keptRemark, remarkKey } from "./remark-keep";

/** The writer's note on their saved plan. What is typed stays in this tab until
 * the plan has it, whatever is saved or discarded around it. */
export function usePlanNote(editor: Editor) {
  const { plan, position = "", self } = editor.state;
  const key = remarkKey(self?.id, `plan:${editor.staff}:${position}`);
  const [typed, set] = useState(() => ({ key, note: keptRemark(key)?.note }));
  const [failed, say] = useState("");
  // Another position has its own plan and its own note.
  const draft = typed.key === key ? typed.note : keptRemark(key)?.note;
  const saved = plan?.note ?? "";
  const note = draft ?? saved;
  const dirty = !!plan && note.trim() !== saved;
  return {
    note,
    dirty,
    failed,
    change(next: string) {
      set({ key, note: next });
      say("");
      keepRemark(key, { feel: undefined, note: next });
    },
    /** False on a refused or failed write, and with no signal. */
    async save() {
      if (!dirty) return true;
      if (!navigator.onLine) {
        say(NOTE_OFFLINE);
        return false;
      }
      say("");
      const ok = await editor.send({ op: "note", note }, undefined, {
        failed: (message) => say(navigator.onLine ? message : NOTE_OFFLINE),
      });
      if (ok) {
        keepRemark(key);
        set({ key, note: undefined });
      }
      return ok;
    },
  };
}

export function PlanNoteField({ of }: { of: ReturnType<typeof usePlanNote> }) {
  return (
    <div className="hone-how">
      <Styles href={css} />
      <TextArea
        label={NOTE_NEXT}
        hint={ONLY_YOU_SEE_IT}
        name="plan-note"
        rows={2}
        grow
        maxLength={LOG_NOTE_MAX}
        value={of.note}
        onChange={(event) => of.change(event.currentTarget.value)}
      />
      {of.failed && <Notice tone="error">{of.failed}</Notice>}
    </div>
  );
}
