import {
  Button,
  CodeInput,
  Field,
  Form,
  PasswordInput,
  type PasswordStrength,
} from "@sharpen/ui";
import { useState } from "react";

const row = { alignItems: "start" };

export default function AccessSample() {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [valid, setValid] = useState(false);
  const words = new Set(password.toLowerCase().split(/\s+/).filter(Boolean));
  const score = Math.min(words.size, 4) as PasswordStrength["score"];
  const strength = { score, label: `${score} of 4 words` };
  return (
    <Form
      className="stack"
      onChange={() => setValid(false)}
      onSubmit={(event) => {
        event.preventDefault();
        setValid(true);
      }}
    >
      <div className="inline-form" style={row}>
        <Field label="Six-digit code">
          <CodeInput value={code} onValueChange={setCode} required />
        </Field>
        <Field label="Sample password">
          <PasswordInput
            value={password}
            strength={strength}
            autoComplete="new-password"
            required
            minLength={8}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      </div>
      <div className="actions">
        <Button type="submit" variant="primary">
          Check sample
        </Button>
        <output>{valid && "Valid format."}</output>
      </div>
    </Form>
  );
}
