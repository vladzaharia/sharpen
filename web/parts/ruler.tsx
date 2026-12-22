import { useState } from "react";
import { Ruler } from "../../packages/ui/src";
import type { States } from "./main";

function Leave() {
  const [value, setValue] = useState(30);
  const [log, setLog] = useState({ seeks: 0, commits: 0 });
  return (
    <>
      <Ruler
        label="Leave before"
        min={0}
        max={60}
        step={5}
        unit="min"
        value={value}
        onSeek={(next) => {
          setValue(next);
          setLog((was) => ({ ...was, seeks: was.seeks + 1 }));
        }}
        onCommit={() => setLog((was) => ({ ...was, commits: was.commits + 1 }))}
      />
      <p role="status">
        {log.seeks} seeks, {log.commits} commits
      </p>
    </>
  );
}

export const states: States = {
  Minutes: () => <Leave />,
  Short: () => (
    <Ruler label="Moment" min={0} max={8} step={0.1} value={8} unit="s" />
  ),
  Off: () => <Ruler label="Locked" min={0} max={60} value={15} disabled />,
};
