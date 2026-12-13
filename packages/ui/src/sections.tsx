import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useId,
} from "react";

export type TabItem<Value extends string = string> = {
  value: Value;
  label: ReactNode;
  panel: ReactNode;
  disabled?: boolean;
};

/** Panels remain mounted so switching views doesn't discard a draft. */
export function Tabs<Value extends string>({
  label,
  items,
  value,
  defaultValue,
  onValueChange,
  activateOnFocus,
  className = "",
  ...props
}: Omit<ComponentProps<"div">, "defaultValue" | "children"> & {
  label: string;
  items: readonly TabItem<Value>[];
  value?: Value;
  defaultValue?: Value;
  onValueChange?: (value: Value) => void;
  activateOnFocus?: boolean;
}) {
  return (
    <BaseTabs.Root
      {...props}
      className={`view-tabs ${className}`}
      value={value}
      defaultValue={
        defaultValue ?? items.find((item) => !item.disabled)?.value ?? null
      }
      onValueChange={(next: Value | null) => {
        if (next !== null) onValueChange?.(next);
      }}
    >
      <BaseTabs.List
        className="view-tabs-list"
        aria-label={label}
        activateOnFocus={activateOnFocus}
      >
        {items.map((item) => (
          <BaseTabs.Tab
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            className="button button--quiet"
          >
            {item.label}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {items.map((item) => (
        <BaseTabs.Panel key={item.value} value={item.value} keepMounted>
          {item.panel}
        </BaseTabs.Panel>
      ))}
    </BaseTabs.Root>
  );
}

const DisclosureGroup = createContext<string | undefined>(undefined);

/** Native details sharing a name stay exclusive without script. */
export function Accordion({
  label,
  multiple,
  children,
  className = "",
  ...props
}: ComponentProps<"section"> & { label: string; multiple?: boolean }) {
  const name = useId();
  return (
    <section {...props} className={`accordion ${className}`} aria-label={label}>
      <DisclosureGroup value={multiple ? undefined : name}>
        {children}
      </DisclosureGroup>
    </section>
  );
}

export function Disclosure({
  summary,
  children,
  className = "",
  ...props
}: ComponentProps<"details"> & { summary: ReactNode }) {
  const group = useContext(DisclosureGroup);
  return (
    <details
      {...props}
      name={group ?? props.name}
      className={`ui-disclosure ${className}`}
    >
      <summary>
        <ChevronRight size={17} aria-hidden />
        {summary}
      </summary>
      <DisclosureGroup value={undefined}>{children}</DisclosureGroup>
    </details>
  );
}

/** Identify the current step without implying that each step can be opened. */
export function Stepper({
  label,
  currentLabel,
  steps,
  current,
  className = "",
  ...props
}: Omit<ComponentProps<"ol">, "children"> & {
  label: string;
  steps: readonly string[];
  current: number;
  /** Optional heading in place of the current step’s plain text. */
  currentLabel?: ReactNode;
}) {
  if (!Number.isInteger(current) || current < 1 || current > steps.length)
    return null;
  return (
    <ol {...props} aria-label={label} className={`stepper ${className}`}>
      {steps.map((title, index) => (
        <li
          key={title}
          aria-current={index + 1 === current ? "step" : undefined}
          data-past={index + 1 < current || undefined}
        >
          {index + 1 === current ? (currentLabel ?? title) : title}
        </li>
      ))}
    </ol>
  );
}
