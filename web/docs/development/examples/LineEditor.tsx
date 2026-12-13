import {
  Button,
  Crest,
  DataGrid,
  Field,
  type GridColumn,
  Inline,
  Options,
  Slider,
  Stack,
  Switch,
  TextField,
} from "@sharpen/ui";
import { useState } from "react";

const roster = [
  {
    name: "Sam Ortiz",
    number: "7",
    position: "Centre",
    minutes: 18,
    start: true,
    colour: "#c9fa3d",
  },
  {
    name: "Kim Lee",
    number: "00",
    position: "Wing",
    minutes: 10,
    start: false,
    colour: "#222629",
  },
  {
    name: "Jay Fox",
    number: "0",
    position: "Goal",
    minutes: 45,
    start: true,
    colour: "#c9fa3d",
  },
];
type Skater = (typeof roster)[number];

export default function LineEditor() {
  const [players, set] = useState(roster);
  function change(row: Skater, patch: Partial<Skater>) {
    set((rows) =>
      rows.map((player) =>
        player.name === row.name ? { ...player, ...patch } : player,
      ),
    );
  }
  const columns: GridColumn<Skater>[] = [
    { key: "player", label: "Player", value: (row) => row.name },
    {
      key: "number",
      label: "Jersey",
      value: (row) => row.number,
      editor: (row) => (
        <TextField
          label="Number"
          name="number"
          inputMode="numeric"
          pattern="[0-9]{1,2}"
          required
          defaultValue={row.number}
        />
      ),
      validate: (row, data) =>
        players.some(
          (player) => player !== row && player.number === data.get("number"),
        )
          ? "Number taken."
          : undefined,
      save: (row, data) => change(row, { number: String(data.get("number")) }),
    },
    {
      key: "position",
      label: "Position",
      value: (row) => row.position,
      readOnly: (row) => row.position === "Goal",
      editor: (row) => (
        <Field label="Role">
          <Options
            name="role"
            options={["Centre", "Wing"].map((name) => ({ id: name, name }))}
            defaultValue={row.position}
          />
        </Field>
      ),
      save: (row, data) => change(row, { position: String(data.get("role")) }),
    },
    {
      key: "minutes",
      label: "Minutes",
      value: (row) => row.minutes,
      numeric: true,
      editor: (row) => (
        <Slider
          label="Ice time"
          name="minutes"
          max={60}
          defaultValue={row.minutes}
        />
      ),
      save: (row, data) =>
        change(row, { minutes: Number(data.get("minutes")) }),
    },
    {
      key: "start",
      label: "Starter",
      value: (row) => (row.start ? "Yes" : "No"),
      editor: (row) => (
        <Switch label="Starts" name="start" defaultChecked={row.start} />
      ),
      save: (row, data) => change(row, { start: data.has("start") }),
    },
    {
      key: "colour",
      label: "Bib",
      value: (row) => row.colour,
      render: (row) => (
        <Inline>
          <Crest
            size={22}
            team={{ name: row.name, colour: row.colour }}
            decorative
          />
          {row.colour}
        </Inline>
      ),
      editor: (row) => (
        <Field label="Colour">
          <input name="bib" type="color" defaultValue={row.colour} />
        </Field>
      ),
      save: (row, data) => change(row, { colour: String(data.get("bib")) }),
    },
  ];
  return (
    <Stack>
      <DataGrid
        label="Practice lineup"
        rows={players}
        rowKey={(player) => player.name}
        columns={columns}
        pin="start"
      />
      <Inline>
        <Button onClick={() => set(roster)}>Reset lineup</Button>
      </Inline>
    </Stack>
  );
}
