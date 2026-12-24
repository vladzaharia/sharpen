import { Badge, Button, Empty, JerseyDisc, Pending, Table } from "@sharpen/ui";
import { useState } from "react";

export default function RollCall() {
  const [state, setState] = useState<"full" | "loading" | "empty">("full");
  const full = state === "full";

  return (
    <div className="stack">
      <div className="actions">
        <Button onClick={() => setState("loading")}>Load roster</Button>
        <Button onClick={() => setState("empty")}>Clear roster</Button>
        <Button
          aria-disabled={full}
          onClick={full ? undefined : () => setState("full")}
        >
          Show players
        </Button>
      </div>
      {state === "loading" && <Pending />}
      {state === "empty" && <Empty>No players on the roster.</Empty>}
      {full && (
        <Table
          label="Roll call"
          headers={["Player", "Jersey", "Arrival"]}
          rows={[
            {
              key: "sam",
              cells: ["Dunlop", <JerseyDisc key="7" number="7" />, "Here"],
            },
            {
              key: "hollander",
              cells: [
                "Hollander",
                <JerseyDisc key="0" number="0" />,
                <Badge key="late" tone="warning">
                  Late
                </Badge>,
              ],
            },
            {
              key: "dea",
              cells: ["Dea", <JerseyDisc key="00" number="00" />, "Here"],
            },
          ]}
        />
      )}
    </div>
  );
}
