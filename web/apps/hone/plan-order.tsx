import { useState } from "react";
import { Button, Reorder } from "../../../packages/ui/src";
import { Task } from "../../shell/side";
import { type Draft, preview, samePlan } from "./practice/session";

export function OrderTask({
  plan,
  busy,
  update,
  onClose,
}: {
  plan: Draft;
  busy: boolean;
  update: (next: Draft) => void;
  onClose: () => void;
}) {
  const [order, set] = useState(plan);
  const same = samePlan(order, plan);
  return (
    <Task
      title="Drill order"
      onClose={onClose}
      busy={busy}
      unsaved={!same}
      footer={
        <Button
          variant="primary"
          size="big"
          wide
          disabled={busy || same}
          onClick={() => {
            onClose();
            update(order);
          }}
        >
          Apply order
        </Button>
      }
    >
      <Reorder
        label="Drill order"
        disabled={busy}
        items={order.drills.map((i) => {
          const x = preview(i, order.setup);
          return {
            i,
            id: String(i),
            label: x
              ? `${x.title} · ${x.minutes}\u00a0min`
              : "Drill unavailable",
          };
        })}
        onChange={(items) =>
          set({ ...order, drills: items.map((item) => item.i) })
        }
      />
    </Task>
  );
}
