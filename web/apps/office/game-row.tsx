import { ChevronRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** One line of a game's panel: what it is, a word on it, and where it leads. */
export function GameLine({
  icon: Icon,
  name,
  line,
  end,
  tone,
  onClick,
  opens,
  disabled,
  action,
}: {
  icon: LucideIcon;
  name: string;
  line?: ReactNode;
  end?: ReactNode;
  tone?: "danger";
  onClick?: () => void;
  /** It opens a layer rather than acting. */
  opens?: boolean;
  disabled?: boolean;
  /** A control of its own at the end. */
  action?: ReactNode;
}) {
  const inside = (
    <>
      <Icon aria-hidden size={20} />
      <span className="office-game__what">
        <b>{name}</b>
        {line && <small>{line}</small>}
      </span>
      {end != null && <span className="office-game__end">{end}</span>}
      {opens && <ChevronRight aria-hidden size={18} />}
    </>
  );
  return (
    <li data-tone={tone}>
      {onClick ? (
        <button
          type="button"
          className="office-game__line"
          disabled={disabled}
          onClick={onClick}
        >
          {inside}
        </button>
      ) : (
        <div className="office-game__line">
          {inside}
          {action}
        </div>
      )}
    </li>
  );
}
