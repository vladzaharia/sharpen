import { Calendar, Ticket } from "lucide-react";
import { Badge, Button, ListRow, RowList } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Facts: () => (
    <RowList label="Results" cells={{ lead: true, fact: true }}>
      <ListRow
        lead={<Calendar aria-hidden />}
        name="Beat Wolves"
        meta="Sun 13"
        fact="4–2"
      />
      <ListRow
        lead={<Calendar aria-hidden />}
        name="Played Wolves"
        meta="Tue 8"
        fact="No score"
        tone="warning"
      />
      <ListRow
        lead={<Ticket aria-hidden />}
        name="Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators"
        meta="Sun 13"
        fact="10 of 11"
      />
      <ListRow
        lead={<Ticket aria-hidden />}
        name="Extra"
        fact="9 sharpened"
        tone="neutral"
      />
    </RowList>
  ),
  Opens: () => (
    <RowList label="Pages" cells={{ lead: true, fact: true, last: true }}>
      <ListRow
        lead={<Calendar aria-hidden />}
        name="A link"
        open={<a href="#link" />}
        fact="4"
      />
      <ListRow
        lead={<Calendar aria-hidden />}
        name="Moreau"
        open={<button type="button" />}
      />
      <ListRow
        lead={<Calendar aria-hidden />}
        name="Open now"
        open={<a href="#here" aria-current="true" />}
      />
    </RowList>
  ),
  Controls: () => (
    <RowList label="Riders" cells={{ check: true, badge: true, action: true }}>
      <ListRow
        name="Shane Hollander"
        meta="North gate"
        check={<input type="checkbox" />}
        badge={<Badge tone="error">Post failed</Badge>}
        action={<Button>Try again</Button>}
      />
      <ListRow
        name="Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators"
        check={<input type="checkbox" />}
        action={<Button>Switch stop</Button>}
      />
    </RowList>
  ),
  "One action": () => (
    <RowList label="Record" cells={{ lead: true, action: true }}>
      <ListRow
        name="Merged with ned.d"
        meta="Sep 4"
        lead={<Calendar aria-hidden />}
        action={<Button>Undo merge</Button>}
      />
      <ListRow
        name="Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators"
        lead={<Calendar aria-hidden />}
        action={<Button>Undo merge</Button>}
      />
      <ListRow name="Added from the league" lead={<Calendar aria-hidden />} />
    </RowList>
  ),
  Many: () => (
    <RowList label="Numbers" ordered>
      {Array.from({ length: 25 }, (_, i) => `Player ${i + 1}`).map((name) => (
        <ListRow key={name} name={name} />
      ))}
    </RowList>
  ),
};
