import { ArrowRight } from "lucide-react";
import {
  confirmHollow,
  confirmPasses,
  cycles,
  passes as passesWord,
} from "../src/copy";
import { hollowSize } from "../src/hollows";
import { ringCycles } from "../src/sharpening/work";
import { Ring } from "./hollows/ring";
import styles from "./session-work.css?url";
import { ConfirmDialog } from "./ui";

export function WorkStyles() {
  return <link rel="stylesheet" href={styles} precedence="work" />;
}

export type WorkTarget = { kind: "adhoc" } | { kind: "event"; id: string };

/** The hollow is another one than was booked: said once more before it is recorded. */
export function HollowConfirmation({
  name,
  booked,
  actual,
  passes,
  onConfirm,
  onClose,
  busy,
  error,
}: {
  name: string;
  /** Drawn by the bench beside the name. */
  number?: string;
  booked?: string;
  actual: string;
  passes: number;
  onConfirm: () => void;
  onClose: () => void;
  busy: boolean;
  error: Error | null;
}) {
  return (
    <ConfirmDialog
      title="Hollow changed"
      confirm={
        booked ? confirmHollow(hollowSize(actual)) : confirmPasses(passes)
      }
      cancel="Back"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      <WorkStyles />
      <p
        className="hollow-change"
        role="img"
        aria-label={
          booked
            ? `${hollowSize(booked)} to ${hollowSize(actual)}`
            : hollowSize(actual)
        }
      >
        {booked && (
          <>
            <Ring id={booked} figures />
            <ArrowRight aria-hidden />
          </>
        )}
        <Ring id={actual} figures />
      </p>
      <p className="hollow-change__facts">
        {booked && `${name} booked ${hollowSize(booked)}. `}
        {passesWord(passes)}, {cycles(ringCycles(passes))}.
      </p>
    </ConfirmDialog>
  );
}
