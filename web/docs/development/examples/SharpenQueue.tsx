import {
  Button,
  SortableList,
  type SortItem,
  Timeline,
  type TimelineItem,
} from "@sharpen/ui";
import { useState } from "react";

const pairs: SortItem[] = [
  { id: "a", label: "Jay Fox" },
  { id: "b", label: "Kim Lee" },
  { id: "c", label: "Ana Lam" },
];

const prior: TimelineItem[] = [{ id: "prev", label: "Mo Li", when: "Pair 1" }];

export default function SharpenQueue() {
  const [waiting, reorder] = useState(pairs);
  const [finished, record] = useState(prior);
  function finish() {
    const next = waiting[0];
    if (!next) return;
    record([...finished, { ...next, when: `Pair ${finished.length + 1}` }]);
    reorder(waiting.slice(1));
  }

  return (
    <div className="stack">
      <SortableList label="Waiting" items={waiting} onChange={reorder} />
      <div className="actions">
        <Button
          variant="primary"
          aria-disabled={!waiting.length}
          onClick={finish}
        >
          Finish next
        </Button>
        <Button
          onClick={() => {
            reorder(pairs);
            record(prior);
          }}
        >
          Reset queue
        </Button>
      </div>
      <h3>Sharpened</h3>
      <Timeline label="Sharpened" items={finished} />
    </div>
  );
}
