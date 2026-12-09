import { CSPProvider } from "@base-ui/react/csp-provider";
import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "@base-ui/react/drawer";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, RotateCw, X } from "lucide-react";
import {
  type ComponentProps,
  cloneElement,
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { DEFAULT_TIMEZONE } from "../src/zones";
import type { Choice, Hollow } from "./client";

export function ComponentProvider({ children }: { children: ReactNode }) {
  return <CSPProvider disableStyleElements>{children}</CSPProvider>;
}

export function Button({
  variant = "secondary",
  className = "",
  type = "button",
  ...props
}: ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "quiet" | "danger";
}) {
  return (
    <button
      {...props}
      type={type}
      className={`button button--${variant} ${className}`}
    />
  );
}

export function IconButton({
  label,
  className = "",
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      {...props}
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
    />
  );
}

export function PageHeading({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <h1>{title}</h1>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

export function Panel({
  title,
  actions,
  children,
  className = "",
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {title && (
        <header className="panel-heading">
          <h2>{title}</h2>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Notice({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "warning" | "success" | "error";
}) {
  return (
    <p
      className={`notice notice--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

export function Pending() {
  return (
    <p className="pending" role="status">
      <RotateCw size={16} aria-hidden /> Loading…
    </p>
  );
}

export function Failure({
  error,
  retry,
}: {
  error: Error;
  retry?: () => void;
}) {
  return (
    <div className="stack">
      <Notice tone="error">{error.message}</Notice>
      {retry && <Button onClick={retry}>Retry</Button>}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "warning" | "success" | "error";
}) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Avatar({
  name,
  src,
  size = 30,
}: {
  name: string;
  src?: string | null;
  size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
  return src && src !== failed ? (
    <img
      className="avatar"
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(src)}
    />
  ) : (
    <span className="avatar" aria-hidden style={{ width: size, height: size }}>
      {initials || "–"}
    </span>
  );
}

export function Field({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactElement<{ id?: string }>;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  );
}

export function Options({
  options,
  empty,
  ...props
}: ComponentProps<"select"> & { options: Choice[]; empty?: string }) {
  return (
    <select {...props}>
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

export function RingImage({
  ring,
  size = 28,
}: {
  ring: Hollow;
  size?: number;
}) {
  return (
    <img
      src={`/ring-icons/${ring.id}.webp`}
      alt=""
      width={size}
      height={size}
    />
  );
}

export function HollowValue({
  id,
  catalog,
  empty = "—",
}: {
  id?: string | null;
  catalog: Hollow[];
  empty?: string;
}) {
  const hollow = catalog.find((entry) => entry.id === id);
  if (!hollow) return <span>{id || empty}</span>;
  return (
    <span className="hollow-value">
      <RingImage ring={hollow} />
      <span>{hollow.label}</span>
    </span>
  );
}

export function HollowSelect({
  label,
  catalog,
  value,
  onChange,
  name,
  required,
  disabled,
  empty = "Choose hollow",
}: {
  label: string;
  catalog: Hollow[];
  value: string;
  onChange: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  empty?: string;
}) {
  const labelId = useId();
  return (
    <div className="field">
      <span id={labelId}>{label}</span>
      <Select.Root
        value={value}
        onValueChange={(id) => onChange(id ?? "")}
        name={name}
        required={required}
        disabled={disabled}
      >
        <Select.Trigger
          className="select-trigger"
          aria-labelledby={labelId}
          aria-required={required}
        >
          <HollowValue id={value} catalog={catalog} empty={empty} />
          <Select.Icon>
            <ChevronDown size={16} aria-hidden />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            className="select-positioner"
            alignItemWithTrigger={false}
            sideOffset={5}
          >
            <Select.Popup className="select-popup">
              <Select.List>
                {!required && (
                  <Select.Item value="" label={empty} className="select-item">
                    <Select.ItemText>{empty}</Select.ItemText>
                  </Select.Item>
                )}
                {catalog.map((hollow) => (
                  <Select.Item
                    key={hollow.id}
                    value={hollow.id}
                    label={hollow.label}
                    className="select-item"
                  >
                    <Select.ItemText>
                      <HollowValue id={hollow.id} catalog={catalog} />
                    </Select.ItemText>
                    <Select.ItemIndicator>
                      <Check size={15} aria-hidden />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

type LayerProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  titleContent?: ReactNode;
};

export function Modal({
  title,
  children,
  onClose,
  busy = false,
  wide,
}: LayerProps) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="scrim" />
        <Dialog.Viewport className="modal-viewport">
          <Dialog.Popup className={`modal stack ${wide ? "modal--wide" : ""}`}>
            <header className="layer-heading">
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Close
                render={
                  <IconButton label="Close" variant="quiet" disabled={busy}>
                    <X size={19} aria-hidden />
                  </IconButton>
                }
              />
            </header>
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Sheet({
  title,
  children,
  onClose,
  busy = false,
  titleContent,
}: LayerProps) {
  const geometry = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    const node = geometry.current;
    if (!viewport || !node) return;
    function update() {
      if (!viewport || !node) return;
      const bottom = Math.max(
        0,
        window.innerHeight - (viewport.height + viewport.offsetTop),
      );
      node.style.setProperty("--sheet-bottom", `${bottom}px`);
      node.style.setProperty("--sheet-height", `${viewport.height}px`);
    }
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return (
    <Drawer.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="scrim sheet-scrim" />
        <Drawer.Viewport className="sheet-viewport" ref={geometry}>
          <Drawer.Popup className="sheet stack">
            <header className="layer-heading">
              <Drawer.Title className={titleContent ? "sr-only" : undefined}>
                {title}
              </Drawer.Title>
              {titleContent}
              <Drawer.Close
                render={
                  <IconButton label="Close" variant="quiet" disabled={busy}>
                    <X size={19} aria-hidden />
                  </IconButton>
                }
              />
            </header>
            <Drawer.Content className="stack">{children}</Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export function Table({
  label,
  headers,
  rows,
  empty = "None yet.",
}: {
  label: string;
  headers: string[];
  rows: { key: string | number; cells: ReactNode[] }[];
  empty?: string;
}) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: the scroll region is keyboard scrollable.
    <section className="table-scroll" aria-label={label} tabIndex={0}>
      <table>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells }) => (
            <tr key={key}>
              {cells.map((cell, index) =>
                index === 0 ? (
                  <th key={headers[index]} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={headers[index]}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function formData(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

const formats = new Map<string, Intl.DateTimeFormat>();
export function when(
  seconds: number | null | undefined,
  timeZone = DEFAULT_TIMEZONE,
) {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    formats.set(timeZone, format);
  }
  return seconds ? format.format(seconds * 1000) : "—";
}
