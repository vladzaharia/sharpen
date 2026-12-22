import { List, Map as MapIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  AnswerControl,
  Button,
  Choice,
  type LateMinutes,
  LatePick,
  Segmented,
} from "../../packages/ui/src";
import type { States } from "./main";
import { OnPaints } from "./shared/paints";

const answers = [
  { value: "in", label: "In" },
  { value: "maybe", label: "Maybe" },
  { value: "out", label: "Out" },
] as const;
type Answer = (typeof answers)[number]["value"];
const periods = ["1", "2", "3", "OT"].map((value) => ({ value, label: value }));

function Answers({
  first = null,
  label = "Your answer",
}: {
  first?: Answer | null;
  label?: string;
}) {
  const [answer, setAnswer] = useState(first);
  return (
    <Choice
      answer
      label={label}
      options={answers}
      value={answer}
      onChange={setAnswer}
    />
  );
}
function Period() {
  const [period, setPeriod] = useState("2");
  return (
    <Choice
      label="Period"
      options={periods}
      value={period}
      onChange={setPeriod}
    />
  );
}
function Late({ first = 0 }: { first?: LateMinutes | null }) {
  const [minutes, setMinutes] = useState(first);
  return <LatePick value={minutes} onChange={setMinutes} />;
}
/** The server takes a while, and does not take "Out". */
function Sent() {
  const [answer, setAnswer] = useState<Answer>("in");
  const [pending, setPending] = useState<Answer | null>(null);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      if (pending !== "out") setAnswer(pending);
      setPending(null);
    }, 900);
    return () => clearTimeout(timer);
  }, [pending]);
  return (
    <Choice
      answer
      label="Sent answer"
      options={answers}
      value={answer}
      pending={pending}
      onChange={setPending}
    />
  );
}

export const states: States = {
  Period,
  "Nothing chosen": () => <Answers label="Can you sub?" />,
  "The three answers": () => (
    <div className="stack">
      {answers.map(({ value, label }) => (
        <Answers key={value} first={value} label={`${label} first`} />
      ))}
    </div>
  ),
  "Two answers": () => {
    const [answer, setAnswer] = useState<"in" | "out" | null>(null);
    return (
      <Choice
        answer
        label="Sunday"
        options={[
          { value: "in", label: "I’m in" },
          { value: "out", label: "Can’t play" },
        ]}
        value={answer}
        onChange={setAnswer}
      />
    );
  },
  "Waits for the server": () => (
    <Choice
      answer
      label="Waiting answer"
      options={answers}
      value="in"
      pending="maybe"
      onChange={() => {}}
    />
  ),
  "Out is refused": Sent,
  "Running late": Late,
  Blocked: () => (
    <div className="stack">
      <Choice
        answer
        label="Closed answer"
        options={answers}
        value="maybe"
        onChange={() => {}}
        blocked="Answers closed at 6:00 PM"
      />
      <LatePick
        label="Closed minutes"
        value={10}
        onChange={() => {}}
        blocked="The game has started"
      />
    </div>
  ),
  "With signs": () => {
    const [view, setView] = useState("list");
    return (
      <Choice
        label="View"
        options={[
          { value: "list", label: "List", sign: <List aria-hidden /> },
          { value: "map", label: "Map", sign: <MapIcon aria-hidden /> },
        ]}
        value={view}
        onChange={setView}
      />
    );
  },
  "Long labels": () => {
    const [ends, setEnds] = useState("reg");
    return (
      <Choice
        label="How it ended"
        options={[
          { value: "reg", label: "Regulation" },
          { value: "ot", label: "Overtime, three on three" },
          { value: "so", label: "Shootout" },
          { value: "none", label: "Unentschieden" },
        ]}
        value={ends}
        onChange={setEnds}
      />
    );
  },
  "In a row with buttons": () => (
    <div className="actions">
      <div style={{ flex: "1 1 12rem" }}>
        <Period />
      </div>
      <Button>Save</Button>
    </div>
  ),
  "The former names": () => {
    const [reply, setReply] = useState("in");
    return (
      <form>
        <AnswerControl
          label="Former answer"
          options={answers}
          value={reply}
          onChange={setReply}
        />
        <Segmented
          label="Kind"
          name="kind"
          defaultValue="game"
          options={[
            { value: "game", label: "Game" },
            { value: "practice", label: "Practice" },
            { value: "skate", label: "Skate", disabled: true },
          ]}
        />
      </form>
    );
  },
  "On every paint": () => (
    <OnPaints>
      <Answers first="in" />
      <Answers label="No answer yet" />
      <Period />
      <Late first={10} />
      <Choice
        label="Blocked"
        options={periods}
        value="2"
        onChange={() => {}}
        blocked="Closed"
      />
    </OnPaints>
  ),
};
