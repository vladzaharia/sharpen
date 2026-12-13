import { type Ref, useLayoutEffect } from "react";
import { Button } from "./buttons.js";
import { InFlight, Notice } from "./feedback.js";
import { Inline, Stack } from "./flow.js";
import { useControlRef } from "./input-state.js";

type Props = {
  label?: string;
  ref?: Ref<HTMLButtonElement>;
  shown: number;
  pending?: boolean;
  error?: Error;
  onLoad: () => void;
} & ({ total: number; hasMore?: never } | { total?: never; hasMore: boolean });

/** Keep the opener mounted through a retry and the final page so a reader
 * can continue from the same place. Counts belong to the caller's results. */
export function LoadMore({
  label = "Load more",
  ref,
  shown,
  total,
  hasMore,
  pending,
  error,
  onLoad,
}: Props) {
  const node = useControlRef(ref);
  useLayoutEffect(() => {
    if (node.current?.matches(":focus-visible"))
      node.current.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
  });
  const more = total !== undefined ? shown < total : hasMore;
  const blocked = pending || !more;
  return (
    <Stack gap="xs">
      {error && more && !pending && (
        <Notice tone="error">{error.message}</Notice>
      )}
      <Inline justify="space-between">
        <span role="status">
          {total === undefined ? `${shown} shown` : `${shown} of ${total}`}
        </span>
        <Button
          ref={node}
          aria-label={label}
          aria-disabled={blocked || undefined}
          aria-busy={pending || undefined}
          onClick={blocked ? undefined : onLoad}
        >
          {pending ? <InFlight>{label}</InFlight> : label}
        </Button>
      </Inline>
    </Stack>
  );
}
