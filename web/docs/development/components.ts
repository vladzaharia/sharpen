import type { Example } from "./catalog.ts";

/** Components and hooks are in the directory. Other helpers are in lower camel
 * case and only have an API entry, as types do. */
export const listed = (name: string) => /^([A-Z]|use[A-Z])/.test(name);

export function components({ api }: Example) {
  return Object.keys(api).filter(listed);
}

export function topics(examples: readonly Example[]) {
  const entries = new Map<string, Example[]>();
  for (const example of examples) {
    const names = components(example);
    if (!names.length && !example.also?.length)
      throw new Error(`No component for ${example.file}`);
    for (const name of names) entries.set(name, [example]);
    for (const name of example.also ?? []) {
      const items = entries.get(name);
      if (!items || items.includes(example))
        throw new Error(
          `Expected an earlier example of ${name} before ${example.file}`,
        );
      items.push(example);
    }
  }
  return entries;
}
