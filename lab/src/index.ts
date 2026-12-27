import { WorkerEntrypoint } from "cloudflare:workers";
import { HoneLab, type ServerRemoved, sendPart } from "./lab";
import { id, Refusal, serverId, whole } from "./shape";

export { HoneLab };

export interface Env {
  HONE_LAB: DurableObjectNamespace<HoneLab>;
  FILMS: R2Bucket;
  LAB_KEY: string;
}

/** The git hash of this folder, put in by the build: which of its versions is online. */
declare const LAB_VERSION: string;

/** What the app calls when it deletes a server. A binding to this can delete and nothing else: it reads no film. */
export class ServerRemoval extends WorkerEntrypoint<Env> {
  async remove(server: string): Promise<ServerRemoved> {
    return this.env.HONE_LAB.getByName("lab").removeServer(serverId(server));
  }
}

const MAX_JSON = 100_000;
export const MAX_PART = 64 * 1024 * 1024;

const digest = (value: string) =>
  crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

async function allowed(request: Request, env: Env): Promise<boolean> {
  if (!env.LAB_KEY || env.LAB_KEY.length < 32) return false;
  const given = request.headers.get("Authorization") ?? "";
  return crypto.subtle.timingSafeEqual(
    await digest(given),
    await digest(`Bearer ${env.LAB_KEY}`),
  );
}

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const sized = (request: Request, max: number) => {
  const length = request.headers.get("Content-Length") ?? "";
  if (!/^\d+$/.test(length)) throw new Refusal("bad_request", 400);
  return whole(Number(length), 1, max);
};

async function answer(request: Request, env: Env): Promise<Response> {
  const lab = env.HONE_LAB.getByName("lab");
  const path = new URL(request.url).pathname.split("/").slice(1);

  // A game is far larger than one request may be, so it arrives in parts.
  if (request.method === "PUT" && path[0] === "part" && path.length === 4) {
    sized(request, MAX_PART);
    const film = id(path[1]);
    const file = id(path[2]);
    const number = whole(Number(path[3]), 1, 1000);
    const { status, body } = await lab.run("part", { film, file });
    if (status !== 200) return reply(body, status);
    const { upload } = body as { upload: string };
    const key = `${film}/${file}`;
    return reply(
      await sendPart(env.FILMS, key, upload, number, request.body ?? ""),
    );
  }

  if (request.method !== "POST" || path.length !== 1)
    throw new Refusal("not_found", 404);
  sized(request, MAX_JSON);
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    throw new Refusal("bad_request", 400);
  }
  const { status, body } = await lab.run(path[0] ?? "", input);
  if (path[0] !== "open" || status !== 200) return reply(body, status);
  const { film, file } = body as { film: string; file: string };
  const object = await env.FILMS.get(`${film}/${file}`);
  if (!object) throw new Refusal("not_found", 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(object.size),
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    if (!(await allowed(request, env)))
      return new Response(null, {
        status: 401,
        headers: { "Lab-Version": LAB_VERSION },
      });
    try {
      return await answer(request, env);
    } catch (error) {
      if (error instanceof Refusal)
        return reply({ error: error.code }, error.status);
      console.error("lab_failed");
      return reply({ error: "failed" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
