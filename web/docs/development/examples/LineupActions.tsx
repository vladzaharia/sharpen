import { Button, ConfirmDialog, Menu, MenuItem, MenuLink } from "@sharpen/ui";
import { useId, useState } from "react";

const players = ["Hollander", "Shoresy"];

export default function LineupActions() {
  const id = useId();
  const [captain, setCaptain] = useState("Hollander");
  const [confirm, setConfirm] = useState(false);

  return (
    <div className="spread">
      <div role="status">
        {players.map((name) => (
          <p key={name} id={`${id}-${name}`} tabIndex={-1}>
            {name}
            {captain === name && " (captain)"}
          </p>
        ))}
      </div>
      <Menu label="Lineup" trigger={<Button>Lineup</Button>}>
        <MenuLink href={`#${id}-Hollander`}>Hollander</MenuLink>
        <MenuLink render={<a href={`#${id}-Shoresy`}>Shoresy</a>} />
        {players.map((name) => (
          <MenuItem
            key={name}
            disabled={captain === name}
            onClick={() => setCaptain(name)}
          >
            Captain {name}
          </MenuItem>
        ))}
        <MenuItem
          destructive
          disabled={!captain}
          onClick={() => setConfirm(true)}
        >
          Clear captain
        </MenuItem>
      </Menu>
      {confirm && (
        <ConfirmDialog
          title={`Clear ${captain} as captain?`}
          tone="danger"
          confirm="Clear"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            setCaptain("");
            setConfirm(false);
          }}
        />
      )}
    </div>
  );
}
