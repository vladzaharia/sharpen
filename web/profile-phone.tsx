import { useId, useState } from "react";
import {
  PHONE,
  PHONE_CLEAR,
  PHONE_REFUSED,
  PHONE_WHO,
  PHONE_WHO_THEIRS,
} from "../src/copy";
import { ApiError } from "./client";
import { ProfileForm, ProfileFormStyles } from "./profile-form";
import { Button, ConfirmDialog, Field, Notice } from "./ui";
import { WriteError } from "./write-error";

/** A US number as it is typed. Keep extra digits visible instead of silently truncating them. */
export function formatPhone(input: string) {
  if (!/^[+\d\s().-]*$/.test(input)) return input;
  const digits = input.replace(/\D/g, "");
  if (input.trim().startsWith("+")) return `+${digits}`;
  const own =
    digits.length > 10 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (own.length > 10) return digits;
  if (!own) return "";
  if (own.length < 4) return `(${own}`;
  if (own.length < 7) return `(${own.slice(0, 3)}) ${own.slice(3)}`;
  return `(${own.slice(0, 3)}) ${own.slice(3, 6)}-${own.slice(6)}`;
}

/** "+12065550117" as "(206) 555-0117", however it was typed; a number from elsewhere as stored. */
export function showPhone(stored: string | null) {
  if (!stored) return "";
  const us = /^(?:\+?1)?(\d{3})(\d{3})(\d{4})$/.exec(
    stored.replaceAll(/[\s().-]/g, ""),
  );
  return us ? `(${us[1]}) ${us[2]}-${us[3]}` : stored;
}
export const phoneValid = (value: string) =>
  value.startsWith("+")
    ? /^\+[1-9]\d{7,14}$/.test(value)
    : /^\([2-9]\d{2}\) \d{3}-\d{4}$/.test(value);

/** Mount only inside the open, authorized editor. The subject's own clear also records a refusal. */
export function PhoneEditor({
  guild,
  phone,
  mine,
  title,
  sheet,
  save,
  onClose,
}: {
  guild: string;
  phone: string | null;
  mine: boolean;
  title: string;
  sheet?: boolean;
  save: (value: string) => Promise<void>;
  onClose: () => void;
}) {
  const audience = useId();
  const saved = showPhone(phone);
  const [value, setValue] = useState(saved);
  const [touched, setTouched] = useState(false);
  const invalid = touched && value !== saved && value && !phoneValid(value);
  const [error, setError] = useState<Error>();
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const denied = !mine && error?.message === PHONE_REFUSED;
  const auth =
    error instanceof ApiError && (error.status === 401 || error.status === 403);
  const send = async (next: string) => {
    if (busy || denied) return;
    setError(undefined);
    setBusy(true);
    try {
      await save(next);
      onClose();
    } catch (error) {
      setError(
        error instanceof Error ? error : new Error("Couldn’t save the number."),
      );
      setBusy(false);
      setClearing(false);
    }
  };
  return (
    <>
      <ProfileFormStyles />
      <ProfileForm
        title={title}
        sheet={sheet}
        busy={busy}
        disabled={denied || value === saved || !phoneValid(value)}
        onClose={onClose}
        onSave={() => void send(value)}
      >
        {denied ? (
          <Notice>{PHONE_REFUSED}</Notice>
        ) : (
          <>
            <Field
              label={PHONE}
              error={
                invalid
                  ? "Enter 10 digits or include + and the country code."
                  : auth
                    ? undefined
                    : error?.message
              }
            >
              <input
                type="tel"
                inputMode="tel"
                autoComplete={mine ? "tel" : "off"}
                aria-describedby={audience}
                value={value}
                disabled={busy}
                onBlur={() => setTouched(true)}
                onChange={(event) => {
                  setError(undefined);
                  setValue(formatPhone(event.target.value));
                }}
              />
            </Field>
            <div className="phone-audience">
              <p id={audience}>{mine ? `${PHONE_WHO}.` : PHONE_WHO_THEIRS}</p>
              {(saved || (mine && value)) && (
                <Button disabled={busy} onClick={() => setClearing(true)}>
                  {PHONE_CLEAR}
                </Button>
              )}
            </div>
            {auth && (
              <WriteError
                error={error}
                guild={guild}
                reset={() => setError(undefined)}
              />
            )}
          </>
        )}
        {clearing && (
          <ConfirmDialog
            title="Clear phone number?"
            confirm={PHONE_CLEAR}
            cancel="Keep number"
            tone="danger"
            onClose={() => setClearing(false)}
            busy={busy}
            onConfirm={() => void send("")}
          >
            <p>
              {mine
                ? "Only you can add a number again."
                : "They can still add a number later."}
            </p>
          </ConfirmDialog>
        )}
      </ProfileForm>
    </>
  );
}
