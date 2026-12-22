import { Button } from "@sharpen/ui";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Previews } from "../catalog";
import GameJobs from "../examples/GameJobs";
import GameLinks from "../examples/GameLinks";
import GamePicture from "../examples/GamePicture";
import NextSkater from "../examples/NextSkater";
import TeamFrame from "../examples/TeamFrame";
import TeamPlace from "../examples/TeamPlace";
import type { examples } from "./stage";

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
  "TeamFrame.tsx": FramePreview,
  "TeamPlace.tsx": TeamPlace,
  "GameJobs.tsx": GameJobs,
  "GamePicture.tsx": GamePicture,
  "NextSkater.tsx": NextSkater,
  "GameLinks.tsx": GameLinks,
} satisfies Previews<typeof examples>;
