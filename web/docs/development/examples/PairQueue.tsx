import {
  Button,
  DataTable,
  type Sort,
  Toolbar,
  ToolbarItem,
} from "@sharpen/ui";
import { useState } from "react";

const pairs = [
  { id: "hollander", name: "Hollander", count: 2 },
  { id: "moreau", name: "Moreau", count: 1 },
];

export default function PairQueue() {
  const [sort, setSort] = useState<Sort>({
    column: "name",
    direction: "ascending",
  });
  const [selected, setSelected] = useState<(string | number)[]>([]);
  const [opened, setOpened] = useState("");
  const turn = sort.direction === "ascending" ? 1 : -1;
  const rows = [...pairs].sort(
    (a, b) =>
      turn *
      (sort.column === "count"
        ? a.count - b.count
        : a.name.localeCompare(b.name)),
  );
  return (
    <>
      <Toolbar label="Queue">
        <ToolbarItem>
          <Button onClick={() => setSelected(pairs.map((p) => p.id))}>
            Select all pairs
          </Button>
        </ToolbarItem>
        <ToolbarItem>
          <Button onClick={() => setSelected([])}>Clear</Button>
        </ToolbarItem>
      </Toolbar>
      <DataTable
        label="Pairs to sharpen"
        columns={[
          { key: "name", label: "Name", sort: true },
          { key: "count", label: "Pairs", num: true, sort: true },
        ]}
        rows={rows.map((p) => ({
          id: p.id,
          name: p.name,
          cells: [p.name, p.count],
        }))}
        sort={sort}
        onSort={setSort}
        selected={selected}
        onSelect={setSelected}
        onOpen={(id) => setOpened(String(id))}
        bulk={<Button onClick={() => setSelected([])}>Done</Button>}
      />
      <p role="status">{opened && `Opened ${opened}`}</p>
    </>
  );
}
