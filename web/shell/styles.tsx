/** The styles of one screen, from `import href from "./next.css?url"`. React
 * waits for them before it shows the screen. */
export function Styles({ href }: { href: string }) {
  return <link rel="stylesheet" href={href} precedence="screens" />;
}
