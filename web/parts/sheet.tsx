import { CalendarClock, Snowflake } from "lucide-react";
import {
  type ComponentType,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import {
  Button,
  ComponentProvider,
  ConfirmDialog,
  Disclosure,
  Field,
  Form,
  Menu,
  MenuItem,
  Modal,
  Options,
  Sheet,
  toast,
} from "../../packages/ui/src";
import type { States } from "./main";

type Close = { close: () => void };
/** `?open=Plain text` starts with that layer open, for a picture of it. */
const wanted = new URLSearchParams(location.search).get("open");

function opens(name: string, Layer: ComponentType<Close>) {
  return function Opener() {
    const [open, setOpen] = useState(wanted === name);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open {name.toLowerCase()}</Button>
        {open && <Layer close={() => setOpen(false)} />}
      </>
    );
  };
}

const DOLO = { team: "#12355f", second: "#7fd6f7" };
const words =
  "Doors open at 8:45 PM. Park behind the rink and use the players’ entrance. The room code comes an hour before.";

/** Half a rink, to see where a drawing is cut. */
const Ice = () => (
  <svg viewBox="0 0 390 300" role="img" aria-label="Line 1 on the ice">
    <rect width="390" height="300" fill="#f8fbfc" />
    <g fill="none" stroke="#d2202f" strokeWidth="2">
      <circle cx="90" cy="180" r="66" />
      <circle cx="300" cy="180" r="66" />
      <path d="M0 262h390" />
    </g>
  </svg>
);

function LongForm({ id, done }: { id: string; done: () => void }) {
  return (
    <Form
      id={id}
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        done();
        toast("Game added");
      }}
    >
      {["Opponent", "Rink", "Locker room", "Jersey", "Referee"].map((name) => (
        <Field key={name} label={name}>
          <input name={name} required={name === "Opponent"} />
        </Field>
      ))}
      <Field label="Shifts">
        <input name="shifts" type="range" min={1} max={9} />
      </Field>
      <Field label="Length">
        <Options
          name="length"
          options={[
            { id: "60", name: "60 min" },
            { id: "75", name: "75 min" },
          ]}
        />
      </Field>
      <Field label="Note for the team">
        <textarea name="note" rows={3} />
      </Field>
    </Form>
  );
}

function FormSheet({ close }: Close) {
  const id = useId();
  return (
    <Sheet
      title="Add game"
      onClose={close}
      footer={
        <Button type="submit" form={id} variant="primary">
          Add game
        </Button>
      }
    >
      <LongForm id={id} done={close} />
    </Sheet>
  );
}

function Rows({ count }: { count: number }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Player</th>
          <th>Goals</th>
          <th>Assists</th>
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: count }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the rows never change
          <tr key={index}>
            <td>Player {index + 1}</td>
            <td>{count - index}</td>
            <td>{index}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Nested({ close }: Close) {
  const [asks, setAsks] = useState(false);
  return (
    <Sheet
      title="Moreau"
      paint={DOLO}
      fact="No. 18"
      onClose={close}
      footer={<Button onClick={() => setAsks(true)}>Take off Line 2</Button>}
    >
      <p>{words}</p>
      <div className="actions">
        <Menu label="More" trigger={<Button>More</Button>}>
          <MenuItem onClick={() => toast("Copied", "neutral")}>Copy</MenuItem>
          <MenuItem destructive onClick={() => setAsks(true)}>
            Take off
          </MenuItem>
        </Menu>
        <Button
          onClick={() =>
            toast("Moreau moved to Line 1", "success", { undo() {} })
          }
        >
          Move to Line 1
        </Button>
      </div>
      {asks && (
        <ConfirmDialog
          title="Take Moreau off Line 2?"
          cancel="Keep Moreau"
          confirm="Take off"
          tone="danger"
          onClose={() => setAsks(false)}
          onConfirm={() => {
            // Both go in one step.
            setAsks(false);
            close();
            toast("Moreau is off Line 2");
          }}
        >
          Line 2 plays with four.
        </ConfirmDialog>
      )}
    </Sheet>
  );
}

function Busy({ close }: Close) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title="Announcement"
      busy={busy}
      onClose={close}
      footer={
        <Button
          variant="primary"
          aria-busy={busy}
          disabled={busy}
          onClick={() => setBusy(true)}
        >
          Post
        </Button>
      }
    >
      <p>{words}</p>
      <Button onClick={() => setBusy(false)}>Stop</Button>
    </Sheet>
  );
}

function Asks({ close }: Close) {
  const [asks, setAsks] = useState(false);
  return (
    <Sheet title="Draft" onClose={() => setAsks(true)}>
      <p>{words}</p>
      {asks && (
        <ConfirmDialog
          title="Discard the draft?"
          cancel="Keep writing"
          confirm="Discard"
          tone="danger"
          onClose={() => setAsks(false)}
          onConfirm={close}
        />
      )}
    </Sheet>
  );
}

const sheet =
  (props: Partial<Parameters<typeof Sheet>[0]>, children: ReactNode) =>
  ({ close }: Close) => (
    <Sheet title="Tonight" {...props} onClose={close}>
      {children}
    </Sheet>
  );

function Gone() {
  const [rows, setRows] = useState(["Dunlop", "Germaine", "Shoresy"]);
  const [asks, setAsks] = useState<string>();
  return (
    <>
      <ul className="stack">
        {rows.map((name) => (
          <li key={name}>
            <Button onClick={() => setAsks(name)}>Remove {name}</Button>
          </li>
        ))}
      </ul>
      {asks && (
        <ConfirmDialog
          title={`Remove ${asks}?`}
          confirm="Remove"
          cancel={`Keep ${asks}`}
          tone="danger"
          onClose={() => setAsks(undefined)}
          onConfirm={() => {
            setAsks(undefined);
            // The answer of the server takes the row away a little later.
            setTimeout(() => setRows(rows.filter((name) => name !== asks)), 60);
          }}
        />
      )}
    </>
  );
}

const layers: Record<string, ComponentType<Close>> = {
  "Plain text": sheet(
    { sign: <CalendarClock size={26} />, fact: "9:30 PM" },
    <>
      <p>{words}</p>
      <p>{words}</p>
      <Disclosure summary="Parking">
        <p>{words}</p>
      </Disclosure>
    </>,
  ),
  "Drawing first": sheet(
    { paint: "steel", fact: "9:30 PM", fill: <Ice /> },
    Array.from({ length: 8 }, (_, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: the lines never change
      <p key={index}>{words}</p>
    )),
  ),
  "Long table": sheet({ paint: "snow", title: "Season" }, <Rows count={40} />),
  "Long form": FormSheet,
  "Long name": sheet(
    {
      paint: "trouble",
      title: "Northshore Thunderbirds Alumni and Friends",
      sign: <Snowflake size={26} />,
      fact: "By 9:00 PM",
    },
    <p>{words}</p>,
  ),
  "Sheet with more on it": Nested,
  "Busy sheet": Busy,
  "Sheet that asks": Asks,
  Dialog: ({ close }) => (
    <Modal
      title="Share"
      paint="snow"
      onClose={close}
      footer={<Button variant="primary">Copy link</Button>}
    >
      <Field label="For">
        <input />
      </Field>
      <p>{words}</p>
    </Modal>
  ),
  "Dialog with a table": ({ close }) => (
    <Modal title="Season" wide onClose={close}>
      <Rows count={40} />
    </Modal>
  ),
};

/** Back reaches a layer through the provider. This one declines, and says so. */
function Declines() {
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState("");
  const back = useRef<() => unknown>(undefined);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open sheet that stays</Button>
      {open && (
        <ComponentProvider
          onLayer={(close) => {
            back.current = close;
            return () => {};
          }}
        >
          <Sheet title="Stays" onClose={() => false}>
            <Button onClick={() => setAnswer(String(back.current?.()))}>
              Press back
            </Button>
            <p role="status">{answer}</p>
            <Button onClick={() => setOpen(false)}>Done</Button>
          </Sheet>
        </ComponentProvider>
      )}
    </>
  );
}

export const states: States = {
  ...Object.fromEntries(
    Object.entries(layers).map(([name, layer]) => [name, opens(name, layer)]),
  ),
  "Row that goes": Gone,
  Declines,
};
