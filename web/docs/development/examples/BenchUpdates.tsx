import {
  Button,
  Failure,
  Grid,
  Inline,
  LoadingOverlay,
  Person,
  Progress,
  Skeleton,
  Stack,
} from "@sharpen/ui";
import { useLayoutEffect, useRef, useState } from "react";

type Phase = "idle" | "reading" | "review" | "failed";
const people = ["Taylor Finch", "Alex Reed"];

export default function BenchUpdates() {
  const [phase, change] = useState<Phase>("idle");
  const [current, setCurrent] = useState(0);
  const previous = useRef<Phase>("idle");
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const next = 1 - current;
  const reading = phase === "reading";

  useLayoutEffect(() => {
    if (phase === "failed") retry.current?.focus();
    if (phase === "reading" && previous.current === "failed")
      cancel.current?.focus();
    if (phase === "idle" && previous.current !== "idle")
      trigger.current?.focus();
    previous.current = phase;
  }, [phase]);

  function finish(accept: boolean) {
    if (accept) setCurrent(next);
    change("idle");
  }

  return (
    <Stack>
      <LoadingOverlay
        loading={reading}
        label="Checking bench"
        pendingFocus={cancel}
        fallback={
          <Inline wrap={false}>
            <Skeleton shape="avatar" />
            <Skeleton lines={2} />
          </Inline>
        }
      >
        <Person
          name={people[current] ?? ""}
          action={
            <Button
              ref={trigger}
              disabled={phase === "review" || phase === "failed"}
              onClick={() => change("reading")}
            >
              Refresh
            </Button>
          }
        >
          Captain
        </Person>
      </LoadingOverlay>
      {phase === "failed" && (
        <Failure
          error={new Error("Request rejected.")}
          action={
            <Button ref={retry} onClick={() => change("reading")}>
              Retry
            </Button>
          }
        />
      )}
      {phase === "review" && <Progress label={`Waiting for ${people[next]}`} />}
      {(reading || phase === "review") && (
        <Grid columns={3} min="5.5rem" gap="sm">
          <Button ref={cancel} onClick={() => finish(false)}>
            Cancel
          </Button>
          {reading ? (
            <>
              <Button
                onClick={() => {
                  cancel.current?.focus();
                  change("review");
                }}
              >
                Review
              </Button>
              <Button onClick={() => change("failed")}>Reject</Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => finish(true)}>
              Approve
            </Button>
          )}
        </Grid>
      )}
    </Stack>
  );
}
