import {
  AspectRatio,
  Button,
  Center,
  Container,
  DescriptionList,
  Divider,
  Grid,
  Item,
  KeyValue,
  Stack,
} from "@sharpen/ui";
import { MapPin } from "lucide-react";
import { useState } from "react";

const card = {
  background: "var(--surface)",
  borderRadius: "var(--radius-panel)",
};
const room = {
  color: "var(--accent)",
  fontFamily: "var(--font-display)",
  fontSize: "var(--text-display)",
  fontWeight: "var(--display-weight)",
  fontStretch: "var(--display-width)",
  lineHeight: "var(--leading-tight)",
};
const slots = [
  {
    team: "Sea Lions",
    room: 3,
    arrival: "5:30 PM",
    ice: "6 PM",
    clear: "7:15 PM",
  },
  {
    team: "Ice Owls",
    room: 5,
    arrival: "7 PM",
    ice: "7:30 PM",
    clear: "8:45 PM",
  },
];

export default function LockerCards() {
  const [index, setIndex] = useState(0);
  const slot = slots[index];
  if (!slot) return null;
  return (
    <Container max="40rem">
      <Stack>
        <Item
          lead={<MapPin aria-hidden size={22} />}
          name="Harbor Ice"
          action={
            <Button onClick={() => setIndex((index + 1) % slots.length)}>
              Next team
            </Button>
          }
        >
          East rink
        </Item>
        <Divider />
        <Grid
          columns={2}
          min="13rem"
          align="center"
          role="status"
          aria-atomic="true"
        >
          <AspectRatio ratio={2} style={card}>
            <Center overlay gap="xs">
              <strong style={room}>Room {slot.room}</strong>
              <span>{slot.team}</span>
            </Center>
          </AspectRatio>
          <DescriptionList>
            <KeyValue label="Arrive">{slot.arrival}</KeyValue>
            <KeyValue label="On ice">{slot.ice}</KeyValue>
            <KeyValue label="Clear by">{slot.clear}</KeyValue>
          </DescriptionList>
        </Grid>
      </Stack>
    </Container>
  );
}
