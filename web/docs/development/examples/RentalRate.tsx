import {
  Button,
  CopyButton,
  Field,
  Form,
  MaskedInput,
  MoneyInput,
} from "@sharpen/ui";
import { useState } from "react";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

export default function RentalRate() {
  const [rate, setRate] = useState("7.50");
  const [cents, setCents] = useState<number | null>(750);
  const [card, setCard] = useState("");
  const [show, setShow] = useState(false);
  const [total, setTotal] = useState("");
  return (
    <Form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (cents !== null) setTotal(usd.format((2 * cents) / 100));
      }}
    >
      <div className="inline-form">
        <Field label="Demo club card">
          <MaskedInput
            type={show ? "text" : "password"}
            autoComplete="off"
            mask="#### #### #### ####"
            value={card}
            onValueChange={setCard}
          />
        </Field>
        <Button onClick={() => setShow(!show)}>
          {show ? "Hide number" : "Show number"}
        </Button>
      </div>
      <Field label="Rental per pair (USD)">
        <MoneyInput
          currency="USD"
          min={0}
          max={5000}
          step={25}
          required
          value={rate}
          onValueChange={(text, minor) => {
            setRate(text);
            setCents(minor);
            setTotal("");
          }}
        />
      </Field>
      <div className="inline-form">
        <Field label="Total for two pairs">
          <input
            readOnly
            value={total}
            onFocus={(event) => event.currentTarget.select()}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.select();
            }}
          />
        </Field>
        <Button type="submit">Calculate</Button>
        <CopyButton disabled={!total} text={total}>
          Copy total
        </CopyButton>
      </div>
    </Form>
  );
}
