import { Bell } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, clearToasts, toast } from "../../packages/ui/src";
import type { States } from "./main";

const wanted = new URLSearchParams(location.search).get("open");
const says = (name: string, say: () => void) => () => {
  useEffect(() => {
    // The region listens once the page has drawn.
    if (wanted === name) setTimeout(say);
  }, []);
  return <Button onClick={say}>Say {name.toLowerCase()}</Button>;
};

export const states: States = {
  Done: says("Done", () => toast("Published")),
  Undo: () => {
    const [answer, setAnswer] = useState("In");
    const out = () => {
      setAnswer("Out");
      toast("Out for Wed 23", "success", { undo: () => setAnswer("In") });
    };
    // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the picture
    useEffect(() => {
      if (wanted === "Undo") setTimeout(out);
    }, []);
    return (
      <>
        <Button onClick={out}>Say undo</Button>
        <p>Answer: {answer}</p>
      </>
    );
  },
  Neutral: says("Neutral", () =>
    toast("Reminder off", "neutral", { sign: <Bell /> }),
  ),
  Failure: says("Failure", () =>
    toast("Hollander changed this game", "error", { scope: "game" }),
  ),
  Long: says("Long", () =>
    toast(
      "Announcement posted to Northshore Thunderbirds Alumni and to everybody who follows their games",
      "success",
      { undo() {} },
    ),
  ),
  "Clear all": () => <Button onClick={() => clearToasts()}>Clear</Button>,
};
