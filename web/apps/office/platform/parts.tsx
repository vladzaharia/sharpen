import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Button, Empty, IconButton, toast } from "../../../../packages/ui/src";
import { Place } from "../../../shell/place";
import { EmptyPage } from "../states";

/** A page of the operator's: its name low under the header, then what it holds. */
export function Screen({
  title,
  sign,
  fact,
  action,
  children,
}: {
  title: string;
  sign?: ReactElement;
  fact?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Place
      id={`platform ${title}`}
      title={title}
      paint="accent"
      low
      wide
      sign={sign}
      fact={fact}
      action={action}
    >
      <div className="office-platform platform-page">{children}</div>
    </Place>
  );
}

/** A move within the operator's pages. */
export function useGo() {
  const router = useRouter();
  return (to: string, replace = false) =>
    void router.navigate({ to, replace } as never);
}

/** Nothing was reported: the fact, and another read. */
export function Refreshable({
  sign,
  children,
}: {
  /** The sign of a page. A side has none. */ sign?: ReactElement;
  children: string;
}) {
  const client = useQueryClient();
  const current = { queryKey: ["platform"] };
  const fetching = useIsFetching(current);
  const refresh = (
    <Button
      disabled={fetching > 0}
      onClick={() => void client.invalidateQueries(current)}
    >
      Refresh
    </Button>
  );
  return sign ? (
    <EmptyPage sign={sign} action={refresh}>
      {children}
    </EmptyPage>
  ) : (
    <Empty action={refresh}>{children}</Empty>
  );
}

export function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="platform-copy">
      <span>{label}</span>
      <code>{value}</code>
      <IconButton
        label={`Copy ${label}`}
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => toast(`${label} copied`),
            () => toast("Unable to copy.", "error"),
          )
        }
      >
        <Copy size={16} aria-hidden />
      </IconButton>
    </div>
  );
}

export function Facts({
  items,
  row,
}: {
  items: [string, ReactNode][];
  row?: boolean;
}) {
  return (
    <dl
      className={row ? "platform-facts platform-facts--row" : "platform-facts"}
    >
      {items.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
