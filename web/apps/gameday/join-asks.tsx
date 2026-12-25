import { Avatar } from "../../../packages/ui/src/avatar";
import { JOIN_ACCEPT, JOIN_DECLINE, JOIN_HEADING } from "../../../src/copy";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Button } from "../../ui";
import { askedWhen, type useJoinAsks } from "../join-requests";
import { SHARED } from "../page-actions";
import { useNeedsSignal } from "../player/next/signal";
import css from "./join-asks.css?url";

/** Who asked to join the team, each answered where they stand. */
export function JoinAsks({
  asks,
  timeZone,
  onClose,
}: {
  asks: ReturnType<typeof useJoinAsks>;
  timeZone: string;
  onClose: () => void;
}) {
  const noSignal = useNeedsSignal("Your answer needs a signal");
  return (
    <Task {...SHARED} title={JOIN_HEADING} paint="accent" onClose={onClose}>
      <Styles href={css} />
      <ul className="rally-join-asks">
        {asks.rows.map((ask) => (
          <li key={ask.id}>
            <Avatar name={ask.name} src={ask.avatar} size={40} />
            <div>
              <b>{ask.name}</b>
              <small>{askedWhen(ask.askedAt, timeZone)}</small>
            </div>
            <span className="rally-join-asks__do">
              {asks.said(ask.id) ? (
                <span role="status">{asks.said(ask.id)}</span>
              ) : (
                <>
                  <Button
                    variant="primary"
                    blocked={noSignal}
                    disabled={asks.busy === ask.id}
                    onClick={() => void asks.answer(ask, true)}
                  >
                    {JOIN_ACCEPT}
                  </Button>
                  <Button
                    blocked={noSignal}
                    disabled={asks.busy === ask.id}
                    onClick={() => void asks.answer(ask, false)}
                  >
                    {JOIN_DECLINE}
                  </Button>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Task>
  );
}
