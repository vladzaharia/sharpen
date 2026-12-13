import {
  Avatar,
  AvatarGroup,
  Button,
  Inline,
  ListRow,
  Modal,
  Panel,
  Person,
  type RowCells,
  RowList,
  Stack,
} from "@sharpen/ui";
import { useState } from "react";

const columns: RowCells = { check: true, lead: true, action: true, last: true };
const passengers = ["Kim Allen", "Sam Chen", "Jo Park"];
const toggle = (list: string[], name: string) =>
  list.includes(name) ? list.filter((item) => item !== name) : [...list, name];

export default function Carpool() {
  const [riders, setRiders] = useState(passengers);
  const [north, setNorth] = useState(["Kim Allen"]);
  const [details, setDetails] = useState("");
  const stop = (name: string) =>
    north.includes(name)
      ? "North gate · 5\u00a0PM"
      : "South gate · 5:15\u00a0PM";
  return (
    <Stack>
      <Inline justify="space-between">
        <strong role="status">
          {riders.length} {riders.length === 1 ? "rider" : "riders"}
        </strong>
        <AvatarGroup label="Carpool" max={2}>
          {riders.map((name) => (
            <Avatar key={name} name={name} />
          ))}
        </AvatarGroup>
      </Inline>
      <Panel>
        <RowList label="Pickup stops" cells={columns}>
          {passengers.map((name) => (
            <ListRow
              key={name}
              name={name}
              meta={stop(name)}
              lead={<Avatar decorative size="sm" name={name} />}
              check={
                <input
                  type="checkbox"
                  checked={riders.includes(name)}
                  onChange={() => setRiders(toggle(riders, name))}
                />
              }
              open={
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setDetails(name)}
                />
              }
              action={
                <Button
                  disabled={!riders.includes(name)}
                  aria-label={`Switch stop for ${name}`}
                  onClick={() => setNorth(toggle(north, name))}
                >
                  Switch stop
                </Button>
              }
            />
          ))}
        </RowList>
      </Panel>
      {details && (
        <Modal title="Pickup details" onClose={() => setDetails("")}>
          <Person size="lg" name={details}>
            {riders.includes(details) ? stop(details) : "No ride requested"}
          </Person>
        </Modal>
      )}
    </Stack>
  );
}
