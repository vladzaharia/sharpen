import {
  type ContextType,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "../../packages/ui/src";
import { layerOpener } from "../../packages/ui/src/focus-guards";
import { useBackCloses } from "../shell/layers";
import { Task, type TaskProps } from "../shell/side";
import { useTyped } from "../shell/typed";

/** What the step tells the side around it. */
type Head = {
  title: string;
  to?: string;
  busy: boolean;
  footed: boolean;
  back: () => void;
};

const Host = createContext<
  | {
      title: string;
      body: HTMLElement | null;
      foot: HTMLElement | null;
      show: (head?: Head) => void;
    }
  | undefined
>(undefined);

/** A side that takes steps: a task opened from inside it stands in its place, with the arrow
 * back, and nothing lies over the side. */
export function SteppedTask({
  title,
  sign,
  back,
  footer,
  busy,
  children,
  ...task
}: TaskProps) {
  const [head, show] = useState<Head>();
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const [foot, setFoot] = useState<HTMLDivElement | null>(null);
  const host = useMemo(
    () => ({ title, body, foot, show }),
    [title, body, foot],
  );
  return (
    <Task
      {...task}
      title={head?.title ?? title}
      sign={head ? undefined : sign}
      back={head ? { to: head.to ?? title, onClick: head.back } : back}
      footer={
        head ? (
          head.footed ? (
            <div ref={setFoot} style={{ display: "contents" }} />
          ) : undefined
        ) : (
          footer
        )
      }
      busy={busy || head?.busy}
    >
      <Host.Provider value={host}>
        {/* Kept while a step stands, so what was typed and pressed is still there. */}
        <div style={{ display: head ? "none" : "contents" }}>{children}</div>
        <div ref={setBody} style={{ display: "contents" }} />
      </Host.Provider>
    </Task>
  );
}

/** A task: a step inside the side around it, or a side of its own. */
export function SideTask(props: TaskProps) {
  return useContext(Host) ? <Step {...props} /> : <Task {...props} />;
}

function Step({
  title,
  back,
  footer,
  busy = false,
  onClose,
  className,
  children,
}: TaskProps) {
  const host = useContext(Host) as NonNullable<ContextType<typeof Host>>;
  const { show, body, foot } = host;
  const [own] = useState(() => {
    const node = document.createElement("div");
    node.style.display = "contents";
    return node;
  });
  const typed = useTyped(own);
  const [asking, ask] = useState(false);
  const out = back?.onClick ?? onClose;
  const leave = () => {
    if (busy) return false;
    if (!typed()) return out();
    ask(true);
    return false;
  };
  const latest = useRef(leave);
  useLayoutEffect(() => {
    latest.current = leave;
  });
  const [go] = useState(() => () => {
    latest.current();
  });
  const footed = !!footer;
  useLayoutEffect(() => {
    show({ title, to: back?.to, busy, footed, back: go });
  }, [show, title, back?.to, busy, footed, go]);
  useLayoutEffect(() => () => show(undefined), [show]);
  // Back closes the step, and the side keeps standing.
  useBackCloses(true, () => (busy ? false : leave()));
  // A page within the step is one more step: without its own entry, the next Back passes it all.
  useBackCloses(!!back, () => (busy ? false : leave()));
  // The pressed row and the place in the list come back with the list.
  // Safari leaves a pressed button unfocused, so what was pressed is asked for.
  const [opener] = useState(() => layerOpener());
  useLayoutEffect(() => {
    if (!body) return;
    const scroller = body.closest(".layer-body,.shell-side__rest");
    const top = scroller?.scrollTop ?? 0;
    body.appendChild(own);
    if (scroller) scroller.scrollTop = 0;
    return () => {
      own.remove();
      let frames = 3;
      const restore = () => {
        if (--frames) return requestAnimationFrame(restore);
        if (scroller) scroller.scrollTop = top;
        if (document.activeElement?.matches("body, .sheet, h2"))
          opener()?.focus({ preventScroll: true });
      };
      requestAnimationFrame(restore);
    };
  }, [body, own, opener]);
  // Escape goes one step back, before the side takes it for itself.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (
        document.querySelector(
          "[role=alertdialog],[role=menu],[role=listbox][data-open]",
        ) ||
        [...document.querySelectorAll("[role=dialog]")].some(
          (dialog) => !dialog.contains(own),
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [own]);
  return (
    <>
      {createPortal(
        <div className={`stack ${className ?? ""}`}>{children}</div>,
        own,
      )}
      {footer && foot && createPortal(footer, foot)}
      {asking && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard"
          cancel="Keep editing"
          onClose={() => ask(false)}
          onConfirm={() => {
            ask(false);
            out();
          }}
        />
      )}
    </>
  );
}
