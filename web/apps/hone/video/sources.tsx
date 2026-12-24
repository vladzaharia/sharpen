import {
  Button,
  Field,
  FileInput,
  Switch,
  TextField,
} from "../../../../packages/ui/src";
import type { Angle } from "../../../../src/team/coaching/topics";
import type { VideoOptions } from "../../../../src/team/coaching/video-api";
import { maxBytes, maxFeeds } from "./media";
import {
  type Draft,
  type Edit,
  liveBarn,
  type Target,
  withSources,
} from "./model";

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

export function Sources({
  options,
  target,
  draft,
  edit,
  batch,
}: {
  options: VideoOptions;
  target: Target;
  draft: Draft;
  edit: Edit;
  batch: boolean;
}) {
  const r = draft.recording;
  return (
    <section className="hv-stack hv-rule">
      {options.livebarn &&
        (options.upload && !batch ? (
          <Switch
            label="LiveBarn"
            checked={!!r}
            onCheckedChange={(enabled) =>
              edit({
                recording: enabled ? liveBarn(target) : undefined,
                recordingChosen: true,
              })
            }
          />
        ) : (
          <h3>LiveBarn</h3>
        ))}
      {options.livebarn && r && (
        <div className="hv-pair">
          <TextField
            label="Venue"
            maxLength={120}
            required
            value={r.venue}
            onChange={(e) =>
              edit({
                recording: { ...r, venue: e.currentTarget.value },
                recordingChosen: true,
              })
            }
          />
          <TextField
            label="Sheet"
            maxLength={120}
            required
            value={r.surface}
            onChange={(e) =>
              edit({
                recording: { ...r, surface: e.currentTarget.value },
                recordingChosen: true,
              })
            }
          />
        </div>
      )}
      {options.upload && !batch && (
        <>
          <Files angle="rink" draft={draft} edit={edit} />
          {target.game && target.game.kind !== "scrimmage" && (
            <Files angle="goalie" draft={draft} edit={edit} />
          )}
        </>
      )}
    </section>
  );
}
