import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useId,
} from "react";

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
