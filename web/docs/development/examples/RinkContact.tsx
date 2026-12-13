import { Button, Field, Form, MaskedInput } from "@sharpen/ui";
import { useState } from "react";

const row = { alignItems: "start" };

export default function RinkContact() {
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  return (
    <Form
      className="stack"
      onChange={() => setAddress("")}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setAddress(
          [data.get("street"), data.get("city"), data.get("postal")]
            .filter(Boolean)
            .join(", "),
        );
      }}
    >
      <div className="inline-form" style={row}>
        <Field label="US phone">
          <MaskedInput
            type="tel"
            mask="(###) ###-####"
            value={phone}
            onValueChange={setPhone}
            autoComplete="tel-national"
            name="phone"
          />
        </Field>
        <Field label="Email">
          <input type="email" autoComplete="email" name="email" />
        </Field>
        <Field label="Rink website">
          <input type="url" autoComplete="url" name="url" />
        </Field>
      </div>
      <div className="inline-form" style={row}>
        <Field label="Street address">
          <input autoComplete="address-line1" name="street" required />
        </Field>
        <Field label="City">
          <input autoComplete="address-level2" name="city" />
        </Field>
        <Field label="Postal code">
          <input autoComplete="postal-code" name="postal" />
        </Field>
      </div>
      <div className="actions">
        <Button type="submit">Preview address</Button>
        <output>{address}</output>
      </div>
    </Form>
  );
}
