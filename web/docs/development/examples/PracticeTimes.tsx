import {
  Button,
  Inline,
  ListRow,
  RowList,
  Stack,
  Tag,
  TagGroup,
} from "@sharpen/ui";
import { useRef, useState } from "react";

const filters = ["Indoor", "Evening", "Free"];
const times = [
  { time: "9 AM", place: "Lake Park", tags: ["Free"] },
  { time: "2 PM", place: "City Center", tags: ["Indoor", "Free"] },
  { time: "5 PM", place: "West Rink", tags: ["Indoor", "Evening", "Free"] },
  { time: "7 PM", place: "Harbor Ice", tags: ["Indoor", "Evening"] },
];

export default function PracticeTimes() {
  const [selected, setSelected] = useState(filters);
  const reset = useRef<HTMLButtonElement>(null);
  const slots = times.filter((slot) =>
    selected.every((filter) => slot.tags.includes(filter)),
  );
  const changed = selected.length < filters.length;
  return (
    <Stack>
      <TagGroup label="Practice filters" fallbackFocus={reset}>
        <Tag>Saturday</Tag>
        {selected.map((filter) => (
          <Tag
            key={filter}
            removeLabel={`Remove ${filter}`}
            onRemove={() =>
              setSelected(selected.filter((item) => item !== filter))
            }
          >
            {filter}
          </Tag>
        ))}
      </TagGroup>
      <Inline justify="space-between">
        <strong role="status">
          {slots.length} {slots.length === 1 ? "slot" : "slots"}
        </strong>
        <Button
          ref={reset}
          aria-disabled={!changed}
          onClick={changed ? () => setSelected(filters) : undefined}
        >
          Restore filters
        </Button>
      </Inline>
      <RowList ordered label="Available times">
        {slots.map(({ time, place }) => (
          <ListRow key={time} name={place} meta={time} />
        ))}
      </RowList>
    </Stack>
  );
}
