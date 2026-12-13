import {
  Button,
  type DataSelection,
  DataTable,
  Inline,
  Stack,
} from "@sharpen/ui";
import { useState } from "react";

const teams = [
  { id: "ice", name: "Ice Owls", division: "East", contact: "Sam Ortiz" },
  { id: "barn", name: "Barn Owls", division: "West", contact: "Ty Cole" },
  { id: "fox", name: "Foxes", division: "East", contact: "Kim Lee" },
  { id: "iceberg", name: "Icebergs", division: "West", contact: "Jay Fox" },
  { id: "snow", name: "Snow Owls", division: "East", contact: "Sara Green" },
  { id: "wave", name: "Wave", division: "West", contact: "Taylor Day" },
];
const initial = ["ice", "fox"];

export default function TournamentList() {
  const [chosen, select] = useState(initial);
  const selection: DataSelection<(typeof teams)[number]> = {
    value: chosen,
    onValueChange: select,
    disabled: (team) => team.id === "fox",
  };
  return (
    <Stack>
      <DataTable
        label="Division entries"
        rows={teams}
        rowKey={(team) => team.id}
        stickyHeader
        pageSize={4}
        columns={[{ key: "team", label: "Team", value: (team) => team.name }]}
        groupBy={(team) => team.division}
        searchLabel="Find a team"
        details={(team) => <p>Captain · {team.contact}</p>}
        selection={selection}
      />
      <Inline justify="space-between">
        <span role="status">{chosen.length} selected</span>
        <Button onClick={() => select(initial)}>Reset entries</Button>
      </Inline>
    </Stack>
  );
}
