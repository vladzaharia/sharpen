import {
  ActionLink,
  IconButton,
  ListRow,
  Panel,
  Popover,
  RowList,
} from "@sharpen/ui";
import { MapPin } from "lucide-react";
import { useId } from "react";

const rinks = [
  {
    id: "north",
    practice: "Skills clinic",
    name: "North rink",
    door: "First floor · Door A",
    room: "Room 3",
  },
  {
    id: "south",
    practice: "Open skate",
    name: "South rink",
    door: "Mezzanine · Door C",
    room: "Room 5",
  },
];

export default function RinkDirectory() {
  const id = useId();
  const width = { maxInlineSize: "28rem" };
  return (
    <div className="stack" style={width}>
      <div tabIndex={-1} id={id}>
        <Panel>
          <RowList label="Rinks" cells={{ action: true }}>
            {rinks.map(({ id: rink, name, door }) => (
              <ListRow
                key={name}
                name={name}
                open={<a href={`#${id}-${rink}`} />}
                action={
                  <Popover
                    label={name}
                    trigger={
                      <IconButton
                        label={`Entrance for ${name}`}
                        variant="quiet"
                      >
                        <MapPin size={18} aria-hidden />
                      </IconButton>
                    }
                  >
                    {door}
                  </Popover>
                }
              />
            ))}
          </RowList>
        </Panel>
      </div>
      {rinks.map(({ id: rink, practice, room }) => (
        <p key={room} id={`${id}-${rink}`} tabIndex={-1}>
          {room} · {practice}
        </p>
      ))}
      <ActionLink href={`#${id}`}>Back to rinks</ActionLink>
    </div>
  );
}
