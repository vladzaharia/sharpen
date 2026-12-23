import { CircleAlert, CircleMinus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  PHONE_CLEAR,
  PHONE_CLEARED,
  PHONE_CLEARED_LINE,
  PHONE_MODAL_TITLE,
  PHONE_SAVED,
  PHONE_SAVED_BY,
  PHONE_WHO,
} from "../../../src/copy";
import { ApiError } from "../../client";
import { formatPhone, phoneValid, showPhone } from "../../profile-phone";
import { Button, ConfirmDialog, Field } from "../../ui";
import { useWorkspace } from "../../workspace";
import { WriteError } from "../../write-error";
import type { PlayerMe } from "./api";
import { useProfileWrite } from "./shared";

/** My number: who put it there, who sees it, save and clear. */
export function PhoneNumber({
  data,
  onUnsaved,
}: {
  data: PlayerMe;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const { guild } = useWorkspace();
  const { isBusy, write } = useProfileWrite();
  const who = useId();
  const wrong = useId();
  const input = useRef<HTMLInputElement>(null);
  const saved = showPhone(data.phone ?? null);
  const [value, setValue] = useState(saved);
  const [error, setError] = useState<Error>();
  const [clearing, setClearing] = useState(false);
  const busy = isBusy("phone");
  useEffect(() => setValue(saved), [saved]);
  useEffect(() => onUnsaved(value !== saved), [value, saved, onUnsaved]);

  const by = data.phoneSource?.by;
  const source = !data.phone
    ? data.phoneSource?.refused && PHONE_CLEARED_LINE
    : by === "self"
      ? "Saved by you."
      : by && `${PHONE_SAVED_BY[by]}.`;
  const refused =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  const send = async (phone: string) => {
    setError(undefined);
    const outcome = await write(
      "phone",
      "phone-save",
      { phone },
      { waitForRead: true, inlineFailure: true },
    );
    setClearing(false);
    if (outcome.ok) {
      setValue(phone);
      outcome.notify(phone ? PHONE_SAVED : PHONE_CLEARED);
      if (!phone) input.current?.focus({ preventScroll: true });
    } else
      setError(
        new ApiError(
          outcome.message,
          outcome.kind === "failed" ? (outcome.status ?? 400) : 400,
        ),
      );
  };

  return (
    <>
      <form
        className="stride-settings__phone"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (!value.trim() && saved) return setClearing(true);
          if (value !== saved && !phoneValid(value)) {
            setError(
              new Error("Enter 10 digits or include + and the country code."),
            );
            return input.current?.focus();
          }
          if (!value.trim()) return input.current?.focus();
          void send(value);
        }}
      >
        <Field label={PHONE_MODAL_TITLE}>
          <input
            ref={input}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            aria-describedby={error && !refused ? `${wrong} ${who}` : who}
            aria-invalid={(error && !refused) || undefined}
            value={value}
            disabled={busy}
            onChange={(event) => {
              setError(undefined);
              setValue(formatPhone(event.target.value));
            }}
          />
        </Field>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
        {error && !refused && (
          <p
            className="field-error stride-settings__error"
            id={wrong}
            role="alert"
          >
            <CircleAlert size={16} aria-hidden />
            {error.message}
          </p>
        )}
      </form>
      {refused && (
        <WriteError
          error={error}
          guild={guild}
          reset={() => setError(undefined)}
        />
      )}
      <div className="stride-settings__foot">
        <p className="stride-settings__says" id={who}>
          {source ? `${source} ${PHONE_WHO}` : PHONE_WHO}
        </p>
        {saved && (
          <Button disabled={busy} onClick={() => setClearing(true)}>
            {PHONE_CLEAR}
          </Button>
        )}
      </div>
      {clearing && (
        <ConfirmDialog
          title="Clear phone number?"
          confirm={PHONE_CLEAR}
          cancel="Keep number"
          paint="snow"
          busy={busy}
          onClose={() => {
            setClearing(false);
            setValue(saved);
          }}
          onConfirm={() => void send("")}
        >
          <p className="stride-settings__clear">
            <CircleMinus size={18} aria-hidden />
            Only you can add a number again.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
