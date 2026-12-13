import { Button, Matchup, SegmentScore, SegmentTime } from "@sharpen/ui";
import { MapPin, Shirt } from "lucide-react";
import { useState } from "react";

const owl = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path fill="#e6edef" d="m2 3 18 6L38 3l-4 23-14 12L6 26Z"/><path fill="#101214" d="m6 10 14 6 14-6-4 13-10 5-10-5Z"/><path fill="#e6edef" d="m10 16 7 3-3 3-3-1zm20 0-7 3 3 3 3-1Z"/><path fill="#101214" d="m17 27 3 6 3-6Z"/></svg>',
)}`;

export default function GameSummary() {
  const [past, setPast] = useState(false);
  const owls = { name: "Ice Owls", logoUrl: owl };
  const opponent = { name: past ? "Northshore" : "Sea Dogs" };
  return (
    <div className="stack">
      <Matchup
        heading="h3"
        left={owls}
        right={opponent}
        phase={past ? "final" : "scheduled"}
        top={past ? "Final · Wed, Feb 10" : "Wed, Feb 17 · PT"}
        detail={past ? "Won in overtime" : "Ends Thu, Feb 18 at 12:15 AM PT"}
        won={past}
        facts={[
          { icon: MapPin, text: "Rink 2" },
          { icon: Shirt, text: past ? "" : "Dark jersey" },
        ]}
      >
        {past ? (
          <SegmentScore home={4} away={3} />
        ) : (
          <SegmentTime
            time="10:45"
            period="PM"
            dateTime="2027-02-17T22:45:00-08:00"
          />
        )}
      </Matchup>
      <div className="actions">
        <Button onClick={() => setPast(!past)}>
          {past ? "Next game" : "Previous game"}
        </Button>
      </div>
    </div>
  );
}
