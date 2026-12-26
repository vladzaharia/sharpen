import { appealDeadlineStatus } from "../src/copy";
import "./appeal-deadline.css";

export function AppealDeadline({
  deadline,
  today,
}: {
  deadline: string;
  today: string;
}) {
  const { passed, passedLabel, label } = appealDeadlineStatus(deadline, today);
  return (
    <span
      className="appeal-deadline"
      data-longest={passedLabel}
      data-passed={passed || undefined}
    >
      <span>{label}</span>
    </span>
  );
}
