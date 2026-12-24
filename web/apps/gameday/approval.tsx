import { BadgeCheck } from "lucide-react";
import { useState } from "react";
import {
  APPROVAL_FOR,
  APPROVAL_GAME,
  APPROVAL_NOTE,
  APPROVAL_REMOVE,
  APPROVAL_SEASON,
  APPROVE,
  approvedLine,
} from "../../../src/copy";
import { Styles } from "../../shell/styles";
import { Button, Field, Form, SelectField } from "../../ui";
import { useTeamText } from "../team-text";
import styles from "./contact.css?url";
import type { Game, Payload, Person } from "./ops";

/** Whether the league roster leaves this player out: the Approved control belongs to exactly these rows. */
export const needsApproval = (person: Person | undefined) =>
  Boolean(
    person?.issues.some(
      (issue) => issue.kind === "not-on-roster" || issue.kind === "approved",
    ),
  );

/**
 * The Approved control of a not-on-roster player, in their sheet: it notes the approval for this game or the rest of the
 * season with a note, and removes it again. Once noted the sheet says who noted it and when.
 */
export function ApprovedControl({
  game,
  person,
  send,
  disabled,
}: {
  game: Pick<Game, "id" | "approvals" | "inSeason" | "timeZone">;
  person: Person;
  send: (payload: Payload) => Promise<unknown>;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"game" | "season">("game");
  const [note, setNote] = useState("");
  const sharing = useTeamText();
  const current = game.approvals?.find((item) => item.personId === person.id);
  if (!needsApproval(person)) return null;
  const scopes = [
    { value: "game", label: APPROVAL_GAME },
    ...(game.inSeason ? [{ value: "season", label: APPROVAL_SEASON }] : []),
  ];
  return (
    <div className="rally-contact__approval">
      <Styles href={styles} />
      {current && (
        <p className="game-line">
          {approvedLine(current.by, current.at, current.scope, game.timeZone)}
          {current.note ? ` · ${current.note}` : ""}
        </p>
      )}
      {open ? (
        <Form
          className="stack"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!(await sharing.allow(note))) return;
            void send({
              action: "approval-set",
              gameId: game.id,
              personId: person.id,
              scope,
              note,
            });
            setOpen(false);
          }}
        >
          {scopes.length > 1 && (
            <SelectField
              label={APPROVAL_FOR}
              value={scope}
              onValueChange={(value) => setScope(value as "game" | "season")}
              options={scopes}
            />
          )}
          <Field label={APPROVAL_NOTE}>
            <input
              name="note"
              maxLength={60}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          <Button type="submit" variant="primary">
            {APPROVE}
          </Button>
          {sharing.dialog}
        </Form>
      ) : (
        <div className="rally-contact__approval-actions">
          {current ? (
            <Button
              variant="quiet"
              disabled={disabled}
              onClick={() =>
                void send({
                  action: "approval-clear",
                  gameId: game.id,
                  personId: person.id,
                  scope: current.scope,
                })
              }
            >
              {APPROVAL_REMOVE}
            </Button>
          ) : (
            <Button
              variant="secondary"
              disabled={disabled}
              onClick={() => {
                setScope("game");
                setNote("");
                setOpen(true);
              }}
            >
              <BadgeCheck aria-hidden />
              {APPROVE}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
