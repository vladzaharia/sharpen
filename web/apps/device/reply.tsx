import { useNavigate, useSearch } from "@tanstack/react-router";
import { fixtureKey, gameKey, replyKey } from "../../../src/mobile/model";
import { playerPaths } from "../../routes";
import { Button, Notice, Pending } from "../../ui";
import type { AnswerStatus, PlayerGameRow } from "../player/api";
import { ANSWER_WORDS } from "../player/shared";
import { usePhone } from "./context";
import { planLabel } from "./timeline";

/** Whether a tapped reminder is waiting for its answer on this device. */
export function useAlerted() {
  const { answer, check } = useSearch({ strict: false });
  return (
    !!usePhone()?.native &&
    !!check &&
    (answer === "in" || answer === "maybe" || answer === "out")
  );
}

/** A navigation can originate in a browser or a shared link. Only the player
 * can authorize this write, from the current game on the signed-in device. */
export function AlertReply({
  row,
  disabled,
  respond,
}: {
  row: PlayerGameRow;
  disabled: boolean;
  respond: (answer: AnswerStatus, expectedFixture: string) => Promise<void>;
}) {
  const { answer, check } = useSearch({ strict: false });
  const navigate = useNavigate();
  const phone = usePhone();
  if (
    !phone?.native ||
    !check ||
    (answer !== "in" && answer !== "maybe" && answer !== "out")
  )
    return null;
  const dismiss = () =>
    void navigate({
      to: playerPaths.game,
      params: { gameId: row.id },
      search: ({ answer: _, check: __, ...rest }) => rest,
      replace: true,
      resetScroll: false,
    });
  if (phone.loading || phone.refreshing) return <Pending />;
  const plan = phone.snapshot?.plans.find((p) => p.id === gameKey(row.id));
  const current =
    phone.agenda &&
    !phone.failed &&
    plan?.reply === check &&
    row.state === "scheduled" &&
    (!row.mine || row.reconfirm) &&
    check === replyKey(phone.agenda.scope, row);
  return (
    <div className="stack">
      {current && plan ? (
        <b>{planLabel(plan)}</b>
      ) : (
        <Notice tone="warning">
          This reminder is out of date. Review the game.
        </Notice>
      )}
      <div className="actions">
        {current && (
          <Button
            disabled={disabled}
            variant="primary"
            onClick={() => {
              dismiss();
              void respond(answer, fixtureKey(row));
            }}
          >
            Confirm {ANSWER_WORDS[answer]}
          </Button>
        )}
        <Button disabled={disabled} onClick={dismiss}>
          {current ? "Cancel" : "Dismiss"}
        </Button>
      </div>
    </div>
  );
}
