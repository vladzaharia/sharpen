import { Button } from "./buttons.js";
import { Badge, Empty, InFlight } from "./feedback.js";
import { Progress } from "./progress.js";
import { Disclosure } from "./sections.js";
import { StatusIndicator } from "./status-track.js";

// Use only events and summaries already visible to the reader. There is
// deliberately no passthrough for provider payloads or hidden reasoning.
export type ActivityEvent = {
  id: string;
  label: string;
  detail?: string;
} & (
  | {
      kind: "task" | "tool";
      retryable?: boolean;
      state: "waiting" | "active" | "done" | "failed";
    }
  | { kind: "checkpoint"; state: "saved" | "restored" }
);

const status = {
  waiting: "Waiting",
  active: "In progress",
  done: "Done",
  failed: "Failed",
  saved: "Saved",
  restored: "Restored",
};

export function TaskActivity({
  label,
  agent,
  events,
  onRetry,
  onRestore,
  disabled,
}: {
  label: string;
  agent?: string;
  events: readonly ActivityEvent[];
  onRetry?: (id: string) => void;
  onRestore?: (id: string) => void;
  disabled?: boolean;
}) {
  const steps = events.filter((event) => event.kind !== "checkpoint");
  const completed = steps.filter((step) => step.state === "done").length;
  const failed = steps.filter((step) => step.state === "failed").length;
  if (!events.length) return <Empty>No activity.</Empty>;
  return (
    <section className="ui-task-activity" aria-label={label}>
      {agent && <h3>{agent}</h3>}
      {steps.length > 0 && (
        <Progress
          label={label}
          value={completed}
          max={steps.length}
          valueText={`${completed} of ${steps.length}`}
        />
      )}
      <Disclosure
        summary={
          <>
            Activity{failed > 0 && <Badge tone="error">{failed} failed</Badge>}
          </>
        }
      >
        <ol
          aria-label={`${label} activity`}
          // biome-ignore lint/a11y/noRedundantRoles: Keep list semantics in WebKit when markers are hidden.
          role="list"
        >
          {events.map((event) => {
            const { id, label, state, detail } = event;
            const checkpoint = event.kind === "checkpoint";
            const action = checkpoint ? onRestore : onRetry;
            const enabled =
              !disabled &&
              (checkpoint ? state === "saved" : state === "failed");
            const verb = checkpoint ? "Restore" : "Retry";
            return (
              <li key={id}>
                <div>
                  <strong>{label}</strong>
                  {state === "active" ? (
                    <InFlight>{status[state]}</InFlight>
                  ) : (
                    <StatusIndicator
                      announce
                      tone={
                        state === "failed"
                          ? "error"
                          : state === "done" || state === "restored"
                            ? "success"
                            : "neutral"
                      }
                    >
                      {status[state]}
                    </StatusIndicator>
                  )}
                </div>
                {detail && <p>{detail}</p>}
                {action && (checkpoint || event.retryable) && (
                  <Button
                    aria-label={`${verb} ${label}`}
                    aria-disabled={!enabled}
                    onClick={() => {
                      if (enabled) action(id);
                    }}
                  >
                    {verb}
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      </Disclosure>
    </section>
  );
}
