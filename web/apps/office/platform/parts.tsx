import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, Copy } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { IconButton, toast } from "../../../../packages/ui/src";
import { Place } from "../../../shell/place";

/** A page of the operator's: its name low under the header, then what it holds. */
export function Screen({
  title,
  sign,
  fact,
  action,
  back,
  children,
}: {
  title: string;
  sign?: ReactElement;
  fact?: ReactNode;
  action?: ReactNode;
  /** The one way back, an arrow at the left of the title. */
  back?: { label: string; go: () => void };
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
      action={
        back ? (
          <IconButton
            className="platform-back"
            label={back.label}
            onClick={back.go}
          >
            <ArrowLeft size={20} aria-hidden />
          </IconButton>
        ) : (
          action
        )
      }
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

export const avatarSrc = (id: string, hash?: string) =>
  hash ? `/avatars/${id}/${hash}.png` : undefined;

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
