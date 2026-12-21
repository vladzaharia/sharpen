import type { GoalieInput } from "../../../src/team/coaching/video-api";
import { endpoint, post, request } from "../../client";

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
};

export async function uploadVideo({
  guild,
  team,
  csrf,
  level,
  file,
  signal,
  progress,
  camera,
}: FileUpload) {
  const path = camera ? cameraPath(camera.staff) : "/api/gameday/hone/upload";
  const { id, chunk } = await post<{ id: string; chunk: number }>(
    path,
    guild,
    csrf,
    {
      team,
      action: "start",
      id: crypto.randomUUID(),
      level,
      ...(camera && { camera: camera.input }),
      bytes: file.size,
    },
    signal,
  );
  if (typeof id !== "string" || !id.trim())
    throw new Error("Upload unavailable.");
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
    const reply = await post<{ ok: true }>(
      path,
      guild,
      csrf,
      { team, id, action: "finish" },
      signal,
    );
    if (reply?.ok !== true) throw new Error("Upload unavailable.");
    progress(100);
    return id;
  } catch (error) {
    await post(path, guild, csrf, { team, id, action: "abort" }).catch(
      () => {},
    );
    throw error;
  }
}
