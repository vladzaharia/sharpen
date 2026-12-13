import { type DataColumn, type DataSort, DataTable } from "@sharpen/ui";

const skaters = [
  { name: "Kim Lee", games: 5, points: 11 },
  { name: "Jay Fox", games: 4, points: 9 },
  { name: "Sam Ortiz", games: 6, points: 7 },
  { name: "Avery Cole", games: 3, points: 4 },
  { name: "Ana Lam", games: 5, points: 12 },
  { name: "Theo Park", games: 4, points: 2 },
  { name: "Rey Kim", games: 3, points: 5 },
];

const columns: DataColumn<(typeof skaters)[number]>[] = [
  {
    key: "name",
    label: "Player",
    value: (player) => player.name,
    sortable: true,
  },
  {
    key: "games",
    label: "GP",
    numeric: true,
    value: (player) => player.games,
    sortable: true,
  },
  {
    key: "points",
    label: "Pts",
    numeric: true,
    value: (player) => player.points,
    sortable: true,
  },
];
const leaders: DataSort = { key: "points", direction: "descending" };

export default function ScoringRace() {
  return (
    <DataTable
      label="Skater points"
      columns={columns}
      rows={skaters}
      rowKey={(player) => player.name}
      defaultSort={leaders}
      searchLabel="Find skaters"
      columnsLabel="Columns"
      pageSize={3}
    />
  );
}
