import type { GoalieInput } from "../../../src/team/coaching/video-api";
import { ApiError, endpoint, post, request } from "../../client";

export const cameraPath = (staff: boolean) =>
  staff ? "/api/gameday/hone/goalie" : "/api/player/hone/goalie";
type FileUpload = {
  guild: string;
  team: string;
  csrf: string;
  level: "own" | "medium" | "deep";
  camera?: { staff: boolean; input: GoalieInput };
  file: File;
  signal: AbortSignal;
  progress: (percent: number) => void;
  /** The finish is on its way: there is no cancelling it any more. */
  sending?: () => void;
};

/** A goalie clip is charged at its finish, so one clip with its settings keeps one id until that is answered. */
type Attempt = { request: string; upload?: string; sent?: boolean };
const attempts = new Map<string, Attempt>();
const again = [1000, 3000, 6000];

/** The server's own no: it got the question and did nothing. */
const refused = (error: unknown) =>
  error instanceof ApiError &&
  !error.foreign &&
  error.status >= 400 &&
  error.status < 500 &&
  ![401, 403, 408, 429].includes(error.status);

async function confirmed(ask: () => Promise<{ ok: true }>) {
  const reply = await ask();
  if (reply?.ok !== true) throw new Error("Upload unavailable.");
}

export async function uploadVideo({
  guild,
  team,
  csrf,
  level,
  file,
  signal,
  progress,
  camera,
  sending,
}: FileUpload) {
  const path = camera ? cameraPath(camera.staff) : "/api/gameday/hone/upload";
  const key =
    camera &&
    JSON.stringify([
      guild,
      team,
      level,
      camera,
      file.name,
      file.size,
      file.lastModified,
    ]);
  const attempt: Attempt = (key && attempts.get(key)) || {
    request: crypto.randomUUID(),
  };
  if (key) attempts.set(key, attempt);
  const drop = () => key && attempts.delete(key);

  async function abort(id: string) {
    drop();
    await post(path, guild, csrf, { team, id, action: "abort" }).catch(
      () => {},
    );
  }
  // A lost answer says nothing about the charge: ask again about the same upload.
  async function finishClip(id: string, lost = false) {
    const ask = () =>
      post<{ ok: true }>(path, guild, csrf, { team, id, action: "finish" });
    attempt.sent = true;
    sending?.();
    for (let n = 0; ; n++) {
      try {
        await confirmed(ask);
        break;
      } catch (error) {
        // After a lost answer a refusal may only mean the first one still runs.
        if (!lost && n === 0 && refused(error)) {
          await abort(id);
          throw error;
        }
        const wait = again[n];
        if (wait === undefined) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
    drop();
    progress(100);
    return id;
  }

  if (attempt.sent && attempt.upload) return finishClip(attempt.upload, true);

  const { id, chunk } = await post<{ id: string; chunk: number }>(
    path,
    guild,
    csrf,
    {
      team,
      action: "start",
      id: attempt.request,
      level,
      ...(camera && { camera: camera.input }),
      bytes: file.size,
    },
    signal,
  ).catch((error) => {
    if (refused(error)) drop();
    throw error;
  });
  if (typeof id !== "string" || !id.trim())
    throw new Error("Upload unavailable.");
  attempt.upload = id;
  try {
    if (!Number.isSafeInteger(chunk) || chunk < 1)
      throw new Error("Upload unavailable.");
    for (let start = 0, part = 1; start < file.size; start += chunk, part++) {
      const body = file.slice(start, Math.min(file.size, start + chunk));
      await request(
        endpoint(path, guild, { team, id, part }),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-CSRF-Token": csrf,
          },
          body,
          signal,
        },
        guild,
      );
      progress(
        Math.min(99, Math.floor((100 * (start + body.size)) / file.size)),
      );
    }
    signal.throwIfAborted();
    if (!camera) {
      await confirmed(() =>
        post(path, guild, csrf, { team, id, action: "finish" }, signal),
      );
      progress(100);
      return id;
    }
  } catch (error) {
    await abort(id);
    throw error;
  }
  return finishClip(id);
}
