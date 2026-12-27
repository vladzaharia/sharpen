import {
  Check,
  ClipboardList,
  Clock,
  type LucideIcon,
  Map as RinkMap,
  Rows3,
  Shield,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  Children,
  createContext,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";
import { IconButton, Plate } from "../../../packages/ui/src";
import type { SideProps, Sides } from "../../shell/area";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import type { NeedSign } from "./alerts-model";
import styles from "./alerts-sheet.css?url";

const SIGNS: Record<NeedSign, LucideIcon> = {
  failed: TriangleAlert,
  time: Clock,
  place: RinkMap,
  sheet: ClipboardList,
  ban: Shield,
  lineup: Rows3,
};

/** One alert: its sign or the player's plate, what happened, the answers, and a way to put it away. */
export function AlertRow({
  sign,
  number,
  title,
  note,
  dealt = false,
  onDismiss,
  children,
}: {
  sign: NeedSign;
  number?: string | null;
  title: string;
  /** The fact under it, who is on it, or what became of it. */
  note?: ReactNode;
  dealt?: boolean;
  onDismiss?: () => void;
  /** The answers. A row that is dealt with has none. */
  children?: ReactNode;
}) {
  const Sign = dealt ? Check : SIGNS[sign];
  // A row keeps the height it had when it was answered, so the answers below it stay where
  // they are while it waits and when it is dealt with.
  const root = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number>();
  return (
    <div
      ref={root}
      className="rally-alerts-sheet__row"
      data-dealt={dealt ? "" : undefined}
      data-sign={dealt ? undefined : sign}
      style={{ minBlockSize: held }}
    >
      <Styles href={styles} />
      <span className="rally-alerts-sheet__sign">
        {number ? <Plate number={number} /> : <Sign aria-hidden />}
      </span>
      <div className="rally-alerts-sheet__words">
        <b dir="auto">{title}</b>
        {note && <small>{note}</small>}
      </div>
      {!dealt && Children.toArray(children).length > 0 && (
        <span
          className="rally-alerts-sheet__answers"
          onClickCapture={() =>
            // Its own height: the slope of a strip makes the box around it taller.
            root.current &&
            setHeld(Number.parseFloat(getComputedStyle(root.current).height))
          }
        >
          {children}
        </span>
      )}
      {onDismiss && (
        <IconButton
          variant="quiet"
          label={`Put away, ${title}`}
          onClick={() => {
            root.current
              ?.closest<HTMLElement>(".rally-alerts-sheet")
              ?.focus({ preventScroll: true });
            onDismiss();
          }}
        >
          <X aria-hidden />
        </IconButton>
      )}
    </div>
  );
}

/** One `li` for each alert of the game, made by the page the bell is on. */
export const Notices = createContext<ReactNode>(null);

/** What the bell opens: every alert of the game, each with its answers. */
function NoticesSide({ onClose }: SideProps) {
  const rows = useContext(Notices);
  return (
    <Task title="Notices" paint="snow" onClose={onClose}>
      <Styles href={styles} />
      <div className="rally-alerts-sheet" tabIndex={-1}>
        {Children.toArray(rows).length > 0 ? (
          <ul>{rows}</ul>
        ) : (
          <p>All quiet.</p>
        )}
      </div>
    </Task>
  );
}

/** The notices as a side of the place that has the bell, so that the address keeps them. */
export const noticesSide = (place: string): Sides => ({
  notices: { title: "Notices", paint: "snow", Side: NoticesSide, with: place },
});
