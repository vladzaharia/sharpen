import {
  Blockquote,
  Field,
  Heading,
  Highlight,
  Prose,
  Text,
  Watermark,
} from "@sharpen/ui";
import { useState } from "react";

export default function TeamBulletin() {
  const [query, setQuery] = useState("Gate");
  const terms = query.trim().split(/\s+/);
  const match = (text: string) => <Highlight query={terms}>{text}</Highlight>;

  return (
    <div className="stack">
      <Field label="Find in notice">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </Field>
      <Watermark label="Draft">
        <Prose>
          <Heading level={3} size="xl">
            {match("Saturday skate")}
          </Heading>
          <Text as="p">
            {match("Meet at gate 3 by ")}
            <Text as="strong">{match("6 p.m.")}</Text>
            {match(" Bring ")}
            <Text as="em">{match("both")}</Text>
            {match(" jerseys.")}
          </Text>
          <Blockquote
            attribution={
              <Text as="cite" size="sm" tone="muted">
                {match("Harbor Arena access notes")}
              </Text>
            }
          >
            {match(
              "Gate 3 opens onto the east lobby. The west stairs are closed.",
            )}
          </Blockquote>
        </Prose>
      </Watermark>
    </div>
  );
}
