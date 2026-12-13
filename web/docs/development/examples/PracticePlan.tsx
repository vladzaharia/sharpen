import { Button, ButtonGroup, Form, MenuItem, SplitButton } from "@sharpen/ui";
import { useState } from "react";

export default function PracticePlan() {
  const [team, choose] = useState("Skaters");
  const [saved, save] = useState("");
  return (
    <Form
      aria-label="Practice plan"
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        save(`${team} booked.`);
      }}
    >
      <div className="actions">
        <ButtonGroup label="Practice group">
          {["Skaters", "Goalies"].map((name) => (
            <Button
              key={name}
              aria-pressed={team === name}
              onClick={() => choose(name)}
            >
              {name}
            </Button>
          ))}
        </ButtonGroup>
        <SplitButton
          type="submit"
          menuLabel="Booking options"
          menu={
            <>
              <MenuItem onClick={() => save(`${team} on hold.`)}>
                Hold ice
              </MenuItem>
              <MenuItem disabled={!saved} onClick={() => save("")}>
                Clear booking
              </MenuItem>
            </>
          }
        >
          Book ice
        </SplitButton>
      </div>
      <p role="status">{saved || "No booking."}</p>
    </Form>
  );
}
