import { Button, ComponentProvider, toast } from "@sharpen/ui";
import { ChevronRight, Copy } from "lucide-react";
import { type ComponentType, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { examples, type FileName, type Sources } from "./catalog";
import Attendance from "./examples/Attendance";
import GameReply from "./examples/GameReply";
import RollCall from "./examples/RollCall";
import RosterEntry from "./examples/RosterEntry";
import SubOffer from "./examples/SubOffer";
import TeamColor from "./examples/TeamColor";
import TeamFrame from "./examples/TeamFrame";
import TeamNote from "./examples/TeamNote";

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

const previews: Record<FileName, ComponentType | null> = {
  "GameReply.tsx": GameReply,
  "main.tsx": null,
  "SubOffer.tsx": SubOffer,
  "RosterEntry.tsx": RosterEntry,
  "TeamNote.tsx": TeamNote,
  "RollCall.tsx": RollCall,
  "TeamColor.tsx": TeamColor,
  "Attendance.tsx": Attendance,
  "TeamFrame.tsx": FramePreview,
};

async function copySource(target: HTMLElement) {
  try {
    await navigator.clipboard.writeText(target.textContent ?? "");
    toast("Copied.", "success", "source");
  } catch {
    const selection = window.getSelection();
    selection?.selectAllChildren(target);
    toast(
      selection ? "Code selected. Copy it manually." : "Copy failed.",
      "neutral",
      "source",
    );
  }
}

function watchCopyCommands() {
  function handle(event: Event) {
    if (
      "command" in event &&
      event.command === "--copy" &&
      event.target instanceof HTMLElement &&
      event.target.matches("code[data-source]")
    ) {
      void copySource(event.target);
    }
  }
  document.addEventListener("command", handle, true);
  return () => document.removeEventListener("command", handle, true);
}

function CopyButton({ file, target }: { file: FileName; target: string }) {
  return (
    <Button
      variant="quiet"
      {...{ command: "--copy", commandfor: target }}
      onClick={() => {
        if ("CommandEvent" in window) return;
        const element = document.getElementById(target);
        if (element) void copySource(element);
      }}
    >
      <Copy size={17} aria-hidden />
      Copy<span className="sr-only"> {file}</span>
    </Button>
  );
}

export function Guide({ sources }: { sources: Sources }) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    setActive(true);
    return watchCopyCommands();
  }, []);

  return (
    <ComponentProvider>
      {examples.map(({ id, title, file, usage, api }) => {
        const Preview = previews[file];
        const sourceId = `source-${id}`;
        const codeId = `code-${id}`;
        return (
          <section className="kit-example" key={id}>
            <h2 id={id} tabIndex={-1}>
              {title}
            </h2>
            {Preview ? (
              <fieldset disabled={!active} aria-labelledby={id}>
                <Preview />
              </fieldset>
            ) : (
              <p>{usage}</p>
            )}
            <details className="kit-source">
              <summary>
                <ChevronRight size={17} aria-hidden />
                Source and API<span className="sr-only"> for {title}</span>
              </summary>
              <div className="kit-detail">
                <div className="spread">
                  <a id={sourceId} href={`#${sourceId}`}>
                    {file}
                  </a>
                  {active && <CopyButton file={file} target={codeId} />}
                </div>
                <pre>
                  <code data-source={file} id={codeId}>
                    {sources[file]}
                  </code>
                </pre>
                {file === "GameReply.tsx" && (
                  <a href="#source-setup">main.tsx</a>
                )}
                {file === "main.tsx" && (
                  <a href="#source-game-reply">GameReply.tsx</a>
                )}
                {Preview && <p>{usage}</p>}
                <dl>
                  {Object.entries(api).map(([name, info]) => (
                    <div key={name}>
                      <dt>
                        <a id={name} href={`#${name}`}>
                          {name}
                        </a>
                      </dt>
                      <dd>{info}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </details>
          </section>
        );
      })}
    </ComponentProvider>
  );
}
