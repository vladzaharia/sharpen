type Said = (() => void) | undefined;

/** One Save for the name and the number. A number taken away is asked about, and the answer
 * carries on with the same Save. */
export async function saveSheet(
  form: { unsaved: boolean; save: () => Promise<Said> },
  phone: {
    unsaved: boolean;
    value: string;
    check: (confirmed: () => void) => boolean;
    send: (value: string) => Promise<Said>;
  },
  then: {
    choosing: boolean;
    close: () => void;
    phoneRefused: () => void;
    positions: () => void;
  },
  confirmed = false,
): Promise<void> {
  if (!confirmed && !phone.check(() => void saveSheet(form, phone, then, true)))
    return;
  let said: Said;
  if (form.unsaved) {
    said = await form.save();
    if (!said) return;
  }
  if (phone.unsaved) {
    const sent = await phone.send(phone.value);
    if (!sent) {
      said?.();
      return then.phoneRefused();
    }
    said ??= sent;
  }
  said?.();
  // Positions without a 1st choice cannot be sent, and closing would drop them.
  if (then.choosing) return then.positions();
  then.close();
}
