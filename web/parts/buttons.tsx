import { CalendarX, Check, Pencil, X } from "lucide-react";
import { ActionLink, Button, IconButton } from "../../packages/ui/src";
import type { ButtonLook } from "../../packages/ui/src/buttons";
import type { States } from "./main";
import { OnPaints } from "./shared/paints";

const variants = ["primary", "secondary", "danger", "quiet", "ink"] as const;

function All() {
  return (
    <>
      <Button variant="primary" size="big" wide>
        Publish
      </Button>
      <div className="actions">
        {variants.map((variant) => (
          <Button key={variant} variant={variant}>
            {variant}
          </Button>
        ))}
      </div>
      <div className="actions">
        {variants.map((variant) => (
          <Button key={variant} variant={variant} disabled>
            {variant}
          </Button>
        ))}
        <IconButton label="Edit" variant="quiet">
          <Pencil aria-hidden />
        </IconButton>
        <IconButton label="Close">
          <X aria-hidden />
        </IconButton>
      </div>
    </>
  );
}

const big: ButtonLook = { variant: "primary", size: "big", wide: true };

export const states: States = {
  "On the ground": All,
  "Blocked, a press says why": () => (
    <div className="actions">
      <Button variant="primary" blocked="Publishing needs a signal">
        Publish
      </Button>
      <Button blocked="Publishing needs a signal">Ask Hollander</Button>
      <IconButton label="Edit" blocked="Editing needs a signal">
        <Pencil aria-hidden />
      </IconButton>
    </div>
  ),
  "Big, disabled": () => (
    <Button {...big} disabled>
      Save score
    </Button>
  ),
  "With a sign": () => (
    <div className="actions">
      <Button variant="danger">
        <CalendarX size={20} aria-hidden /> Cancel session
      </Button>
      <Button size="big">
        <Check aria-hidden /> Done
      </Button>
      <ActionLink href="#rink" variant="secondary">
        Rink 2
      </ActionLink>
    </div>
  ),
  "Long label": () => (
    <Button {...big}>
      Ask the whole Northshore Thunderbirds Women’s Development Squad again
    </Button>
  ),
  "On every paint": () => (
    <OnPaints>
      <All />
    </OnPaints>
  ),
};
