type NapkinParts = { art: string; styles: string; playback: string };

/** The build hashes this same page. A shared link changes only the checked radio. */
export function napkinPreview(
  home: string,
  parts: NapkinParts,
  take: string | null = null,
): string {
  let art = parts.art;
  if (take && /^[a-z]+$/.test(take)) {
    const radio = `name="napkin" value="${take}"`;
    if (art.includes(radio))
      art = art
        .replace(/(name="napkin" value="[a-z]+") checked/, "$1")
        .replace(radio, `${radio} checked`);
  }
  return home
    .replace(
      /<!-- hone:napkin -->([\s\S]*?)<!-- \/hone:napkin -->/,
      (_, original: string) =>
        art.replace("<!-- original napkin -->", () => original),
    )
    .replace("</style>", () => `${parts.styles}</style>`)
    .replace("</body>", () => `<script>${parts.playback}</script></body>`);
}
