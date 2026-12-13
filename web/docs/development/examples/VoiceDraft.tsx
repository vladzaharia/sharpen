import { SpeechInput, type SpeechRequest, TextArea } from "@sharpen/ui";
import { useState } from "react";

function sample({ model, device, signal }: SpeechRequest) {
  return {
    finish() {
      signal.throwIfAborted();
      if (device === "silent") return "";
      return model === "short" ? "Two pucks." : "We need two pucks.";
    },
  };
}

export default function VoiceDraft() {
  const [note, edit] = useState("");
  return (
    <div className="stack">
      <SpeechInput
        label="Sample dictation"
        models={[
          { id: "full", name: "Verbatim" },
          { id: "short", name: "Brief" },
        ]}
        devices={[
          { id: "rink", name: "Rink sample" },
          { id: "silent", name: "Silence" },
        ]}
        consent="Use this sample once"
        startLabel="Open sample"
        finishLabel="Insert text"
        activeLabel="Sample open"
        onStart={sample}
        onResult={(text) =>
          edit((previous) => [previous, text].filter(Boolean).join(" "))
        }
      />
      <TextArea
        label="Draft note"
        value={note}
        grow
        rows={2}
        onChange={(event) => edit(event.currentTarget.value)}
      />
    </div>
  );
}
