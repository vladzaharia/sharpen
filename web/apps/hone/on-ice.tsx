/** The name in the heaviest type, with an I nobody takes for the letter l. */
export function HeavyName({ name }: { name: string }) {
  const [before, after] = name.split("OnIce");
  if (after === undefined) return name;
  return (
    <span>
      {before}On<span className="hone-library__capital">I</span>ce{after}
    </span>
  );
}
