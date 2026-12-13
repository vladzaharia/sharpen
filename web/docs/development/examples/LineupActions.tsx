import {
  Button,
  ConfirmDialog,
  Menu,
  MenuGroup,
  MenuItem,
  MenuLink,
  Submenu,
} from "@sharpen/ui";
import { useId, useState } from "react";

const players = ["Kim", "Max"];

export default function LineupActions() {
  const id = useId();
  const [captain, setCaptain] = useState("Kim");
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
        <MenuLink href={`#${id}-Kim`}>Kim</MenuLink>
        <MenuLink render={<a href={`#${id}-Max`}>Max</a>} />
        <MenuGroup label="Captain">
          <Submenu label="Choose captain">
            {players.map((name) => (
              <MenuItem
                key={name}
                disabled={captain === name}
                onClick={() => setCaptain(name)}
              >
                {name}
              </MenuItem>
            ))}
          </Submenu>
          <MenuItem
            destructive
            disabled={!captain}
            onClick={() => setConfirm(true)}
          >
            Clear captain
          </MenuItem>
        </MenuGroup>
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
