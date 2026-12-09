// `register-emojis --replace <regex>`: the registered emojis whose name matches are re-uploaded with the new art.
export function parseReplace(argv: string[]): RegExp | undefined {
  const at = argv.indexOf("--replace");
  if (at < 0) return undefined;
  const pattern = argv[at + 1];
  if (!pattern || pattern.startsWith("--"))
    throw new Error("--replace needs a regular expression.");
  return new RegExp(pattern);
}
