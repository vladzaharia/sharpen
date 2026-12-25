import { Button, Field, FileInput, Switch } from "../../../../packages/ui/src";
import type { Angle } from "../../../../src/team/coaching/topics";
import { maxBytes, maxFeeds } from "./media";
import { type Draft, type Edit, withSources } from "./model";

export function Files({
  angle,
  draft,
  edit,
  single = false,
}: {
  angle: Angle;
  single?: boolean;
  draft: Draft;
  edit: Edit;
}) {
  const { sources, recording } = draft;
  const same = sources.filter((s) => s.angle === angle);
  const others = sources.filter((s) => s.angle !== angle);
  // An untouched LiveBarn choice leaves when a rink file arrives, so it takes no place.
  const kept = !!recording && (angle !== "rink" || draft.recordingChosen);
  const limit = maxFeeds - others.length - Number(!!kept);
  const label = angle === "rink" ? "Rink video" : "Behind the net";
  if (!limit && !same.length) return null;
  return (
    <div className="hv-stack">
      <FileInput
        label={`${label} · MP4 or MOV`}
        accept=".mp4,.mov"
        multiple={!single}
        maxFiles={single ? 1 : Math.max(1, limit)}
        maxBytes={maxBytes}
        files={same.map((s) => s.file)}
        onFilesChange={(files) =>
          edit(
            withSources(draft, [
              ...others,
              ...files.map(
                (file) =>
                  same.find((s) => s.file === file) ?? {
                    file,
                    angle,
                    // A private clip may start on any play in the session.
                    // Don't assign it to the opening faceoff without a clock.
                    offset: single ? "" : "0",
                  },
              ),
            ]),
          )
        }
      >
        {(files, remove) =>
          files.map((file, i) => {
            const source = same[i];
            if (!source) return null;
            return (
              <div
                key={JSON.stringify([file.name, file.lastModified, file.size])}
                className="hv-line"
              >
                <Field
                  label={
                    <span>
                      {file.name} ·{" "}
                      {single
                        ? "Seconds from scheduled start"
                        : "Offset (seconds)"}
                    </span>
                  }
                >
                  <input
                    type="number"
                    min={-1800}
                    step={single ? 0.001 : 1}
                    required
                    value={source.offset}
                    onChange={(e) =>
                      edit({
                        sources: sources.map((s) =>
                          s === source
                            ? { ...s, offset: e.currentTarget.value }
                            : s,
                        ),
                      })
                    }
                  />
                </Field>
                {angle === "rink" && (
                  <Switch
                    label="LiveBarn Pano"
                    checked={!!source.panorama}
                    onCheckedChange={(panorama) =>
                      edit({
                        sources: sources.map((s) =>
                          s === source ? { ...s, panorama } : s,
                        ),
                      })
                    }
                  />
                )}
                <Button variant="quiet" onClick={() => remove(file)}>
                  Remove
                </Button>
              </div>
            );
          })
        }
      </FileInput>
    </div>
  );
}
