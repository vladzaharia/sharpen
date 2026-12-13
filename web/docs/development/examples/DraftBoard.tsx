import { DataGrid, Field, Options } from "@sharpen/ui";
import { useState } from "react";

const clubs = [
  "Ice Owls",
  "Barn Owls",
  "North Shore Wolves",
  "Admirals",
  "Falcons",
  "Foxes",
  "Mariners",
  "Storm",
  "River City Rooks",
  "Pilots",
  "Huskies",
  "Harbour Lights",
];
const picks = Array.from({ length: clubs.length * 20 }, (_, index) => {
  const round = Math.floor(index / clubs.length) + 1;
  const slot = index % clubs.length;
  const club = clubs[round % 2 ? slot : clubs.length - 1 - slot] ?? "";
  return { pick: index + 1, round, club, slot: slot + 1 };
});

export default function DraftBoard() {
  const [order, setOrder] = useState(picks);
  return (
    <DataGrid
      label="Draft order"
      virtual
      pin="both"
      rows={order}
      rowKey={(row) => String(row.pick)}
      columns={[
        { key: "pick", label: "Pick", value: (row) => row.pick },
        {
          key: "club",
          label: "Club",
          value: (row) => row.club,
          editor: (row) => (
            <Field label="Owner">
              <Options
                name="club"
                defaultValue={row.club}
                options={clubs.map((name) => ({ id: name, name }))}
              />
            </Field>
          ),
          save: (row, data) =>
            setOrder((current) =>
              current.map((pick) =>
                pick.pick === row.pick
                  ? { ...pick, club: String(data.get("club")) }
                  : pick,
              ),
            ),
        },
        {
          key: "round",
          label: "Round",
          value: (row) => row.round,
          numeric: true,
        },
        { key: "slot", label: "Slot", value: (row) => row.slot, numeric: true },
      ]}
    />
  );
}
