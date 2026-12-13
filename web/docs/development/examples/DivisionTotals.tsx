import { type BranchColumn, TreeGrid } from "@sharpen/ui";

type Line = { name: string; goals: number; players?: Line[] };

const columns: BranchColumn<Line>[] = [
  { key: "name", label: "Line", cell: (row) => row.name },
  { key: "goals", label: "Goals", numeric: true, cell: (row) => row.goals },
];

export default function DivisionTotals() {
  return (
    <TreeGrid<Line>
      label="Goals by line"
      columns={columns}
      rowKey={(row) => row.name}
      childrenOf={(row) => row.players}
      defaultExpanded={["Blue"]}
      rows={[
        {
          name: "Blue",
          goals: 5,
          players: [
            { name: "Jay Fox", goals: 3 },
            { name: "Kim Lee", goals: 2 },
          ],
        },
        {
          name: "Gold",
          goals: 3,
          players: [
            { name: "Ana Lam", goals: 2 },
            { name: "Mo Park", goals: 1 },
          ],
        },
      ]}
    />
  );
}
