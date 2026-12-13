import { Button, ShowMore, Sidebar } from "@sharpen/ui";
import { useState } from "react";

const teams = {
  Falcons: ["Kim Lee", "Bea Roy", "Val Fox", "Jo Cruz", "Lou Park"],
  Otters: ["Max Chen", "Sam Ortiz", "Toni Wong"],
};

export default function SquadSidebar() {
  const [team, choose] = useState<keyof typeof teams>("Falcons");
  return (
    <Sidebar
      title="Teams"
      panel={(close) => (
        <div className="stack">
          {(["Falcons", "Otters"] as const).map((name) => (
            <Button
              key={name}
              variant={team === name ? "primary" : "secondary"}
              aria-pressed={team === name}
              onClick={() => {
                choose(name);
                close();
              }}
            >
              {name}
            </Button>
          ))}
        </div>
      )}
    >
      <div className="stack">
        <h3>
          <span role="status">
            {team} · {teams[team].length} skaters
          </span>
        </h3>
        <ShowMore key={team} initial={2}>
          {teams[team].map((name) => (
            <p key={name}>{name}</p>
          ))}
        </ShowMore>
      </div>
    </Sidebar>
  );
}
