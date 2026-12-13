import { Button } from "@sharpen/ui";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Previews } from "../catalog";
import GameTour from "../examples/GameTour";
import JerseyOrder from "../examples/JerseyOrder";
import LineNotes from "../examples/LineNotes";
import LineupActions from "../examples/LineupActions";
import RinkDoors from "../examples/RinkDoors";
import RinkWalk from "../examples/RinkWalk";
import SeasonGames from "../examples/SeasonGames";
import TeamFrame from "../examples/TeamFrame";
import TeamNote from "../examples/TeamNote";
import type { examples } from "./navigation";

function FramePreview() {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  function close() {
    // Native close restores focus before the queued close event. Clear the
    // preview immediately so that the trigger can reopen it on the next key.
    dialog.current?.close();
    setOpen(false);
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>Open team app</Button>
      {open &&
        createPortal(
          <dialog
            className="example-app"
            aria-label="App frame"
            ref={dialog}
            onCancel={(event) => {
              event.preventDefault();
              close();
            }}
          >
            <TeamFrame onExit={close} />
          </dialog>,
          document.body,
        )}
    </>
  );
}

export const previews = {
  "RinkWalk.tsx": RinkWalk,
  "JerseyOrder.tsx": JerseyOrder,
  "TeamNote.tsx": TeamNote,
  "TeamFrame.tsx": FramePreview,
  "LineupActions.tsx": LineupActions,
  "GameTour.tsx": GameTour,
  "LineNotes.tsx": LineNotes,
  "RinkDoors.tsx": RinkDoors,
  "SeasonGames.tsx": SeasonGames,
} satisfies Previews<typeof examples>;
