import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { plural } from "../../team/format";
import { Meanwhile, Queue } from "./bench";
import { gameKey } from "./data";
import type { ScreenProps } from "./frame";
import { useRallyQueues } from "./queues";

const isMark = ({ payload }: ScreenProps["ops"][number]) =>
  (payload as { action?: string }).action?.startsWith("attendance-");

/** On Wrap-up a result or a goal can wait for a signal too, and no number has a sign for it. */
export const othersWait = ({ ops, online, conflicts, held }: ScreenProps) =>
  !online && !conflicts.length && !held && !ops.every(isMark);

/** The server did not take the marks: the page is read anew and they go out again. */
function Refused({ props, message }: { props: ScreenProps; message: string }) {
  const { game, guild, ops, online, discard } = props;
  const client = useQueryClient();
  const { replay } = useRallyQueues().game.offline.queue;
  const [busy, setBusy] = useState(false);
  const marks = ops.every(isMark);
  const reload = async () => {
    setBusy(true);
    try {
      await client.refetchQueries({
        queryKey: gameKey(guild, game.id),
        exact: true,
      });
      await replay();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Meanwhile
      answers={[
        {
          label: "Reload",
          onClick: () => void reload(),
          disabled: busy || !online,
        },
        {
          label: `Discard ${plural(ops.length, marks ? "mark" : "change")}`,
          onClick: () => void discard(),
          disabled: busy,
        },
      ]}
    >
      {message}
    </Meanwhile>
  );
}

/** What of the marks needs an answer. Without a signal nothing does: the app says that, and each
 * number that waits has its sign. */
export function rollQueue(props: ScreenProps): ReactNode {
  const { conflicts, held } = props;
  if (conflicts.length || held?.signedOut) return <Queue props={props} />;
  return held ? <Refused props={props} message={held.message} /> : null;
}
