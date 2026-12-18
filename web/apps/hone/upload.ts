import { endpoint, post, request } from "../../client";

const path = "/api/gameday/hone/upload";
type FileUpload = {
  guild: string;
  team: string;
  csrf: string;
  level: "own" | "medium" | "deep";
  ceiling: number;
  file: File;
  signal: AbortSignal;
  progress: (percent: number) => void;
};

export async function uploadVideo({
  guild,
  team,
  csrf,
  level,
  ceiling,
  file,
  signal,
  progress,
}: FileUpload) {
  const { id, chunk } = await post<{ id: string; chunk: number }>(
    path,
    guild,
    csrf,
    {
      team,
      action: "start",
      id: crypto.randomUUID(),
      level,
      ceiling,
      bytes: file.size,
    },
    signal,
  );
  try {
    if (!id || !Number.isSafeInteger(chunk) || chunk < 1)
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
    await post(path, guild, csrf, { team, id, action: "finish" }, signal);
    progress(100);
    return id;
  } catch (error) {
    await post(path, guild, csrf, { team, id, action: "abort" }).catch(
      () => {},
    );
    throw error;
  }
}
