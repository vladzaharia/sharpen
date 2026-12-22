import { useState } from "react";
import { Button, DataTable, type Sort } from "../../packages/ui/src";
import type { States } from "./main";

const columns = [
  { key: "name", label: "Player", sort: true },
  { key: "team", label: "Team", extra: true },
  { key: "seen", label: "Last seen", extra: true },
  { key: "games", label: "Games", num: true, sort: true },
  { key: "state", label: "Status" },
];

function Table({ count }: { count: number }) {
  const [sort, setSort] = useState<Sort>({
    column: "name",
    direction: "ascending",
  });
  const [selected, setSelected] = useState<(string | number)[]>([]);
  const [opened, setOpened] = useState<string | number>();
  return (
    <>
      <DataTable
        label={`Players, ${count}`}
        columns={columns}
        rows={Array.from({ length: count }, (_, i) => ({
          id: i,
          name: `Player ${i + 1}`,
          current: opened === i,
          cells: [
            i === 1
              ? "Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators"
              : `Player ${i + 1}`,
            "Ice Owls",
            "Sun 13",
            i % 9,
            i % 3 ? "" : "4 to review",
          ],
        }))}
        sort={sort}
        onSort={setSort}
        selected={selected}
        onSelect={setSelected}
        onOpen={setOpened}
        bulk={<Button>Remind</Button>}
      />
      <p role="status">{opened === undefined ? "" : `Opened ${opened}`}</p>
    </>
  );
}

export const states: States = {
  Sorts: () => <Table count={3} />,
  "More than a page": () => <Table count={130} />,
  None: () => (
    <DataTable
      label="Nobody"
      columns={[{ key: "n", label: "Name" }]}
      rows={[]}
    />
  ),
};
