import { CircleAlert } from "lucide-react";
import { type ReactElement, type ReactNode, useId } from "react";
import { ListRow, Switch } from "../../../packages/ui/src";
import type { Feature } from "./bridge";
import type { useCommand } from "./phone";

/** A list of things to switch: the switch stands at the end of the row. */
export const SWITCHES = { lead: true, action: true };

/** What the phone answered when it said no, under the thing that was pressed. */
export const Refusal = ({ children }: { children: ReactNode }) => (
  <span className="device-trip-settings__no" role="alert">
    <CircleAlert aria-hidden /> {children}
  </span>
);

/** One thing that the phone does or does not do. The refusal stands under its own name. */
export function SettingRow({
  action,
  sign,
  name,
  meta,
  on,
  blocked,
  command,
  change,
}: {
  action: Feature;
  sign: ReactElement;
  name: string;
  meta?: ReactNode;
  on: boolean;
  blocked: boolean;
  command: ReturnType<typeof useCommand>;
  change: (on: boolean) => void;
}) {
  const { pending, failedAction, problem } = command;
  const refusal = useId();
  const refused = failedAction === action && !!problem;
  return (
    <ListRow
      lead={sign}
      name={name}
      meta={
        refused ? (
          <span id={refusal}>
            <Refusal>{problem}</Refusal>
          </span>
        ) : (
          meta
        )
      }
      action={
        <Switch
          label={name}
          hideLabel
          aria-describedby={refused ? refusal : undefined}
          checked={on}
          pending={pending === action}
          disabled={blocked && pending !== action}
          onCheckedChange={change}
        />
      }
    />
  );
}
