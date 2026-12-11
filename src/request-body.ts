import { readBodyChunks } from "./body-stream";
import { InputError } from "./errors";

export function isJsonRequest(request: Request) {
  return (
    request.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase() === "application/json"
  );
}

export async function bodyText(
  request: Request,
  limit = 65536,
  tooLarge = "Request too large.",
): Promise<string> {
  if (Number(request.headers.get("Content-Length")) > limit)
    throw new InputError(tooLarge);
  const decoder = new TextDecoder();
  let result = "";
  const size = await readBodyChunks(request.body, limit, (chunk) => {
    result += decoder.decode(chunk, { stream: true });
  });
  if (size === null) throw new InputError(tooLarge);
  return result + decoder.decode();
}

export async function jsonObject(
  request: Request,
  limit: number,
  tooLarge = "That is too large.",
): Promise<Record<string, unknown>> {
  const text = await bodyText(request, limit, tooLarge);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InputError("Couldn’t read that. Try again.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new InputError("Couldn’t read that. Try again.");
  return value as Record<string, unknown>;
}
