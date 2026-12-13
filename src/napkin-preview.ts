type NapkinParts = { art: string; styles: string; playback: string };

/** A shared link changes only the checked radio on the hashed review page. */
export function selectNapkin(page: string, take: string | null): string {
  if (take && /^[a-z]+$/.test(take)) {
    const radio = `name="napkin" value="${take}"`;
    if (page.includes(radio))
      return page
        .replace(/(name="napkin" value="[a-z]+") checked/, "$1")
        .replace(radio, `${radio} checked`);
  }
  return page;
}

export function napkinPreview(home: string, parts: NapkinParts): string {
  return home
    .replace(
      /<!-- hone:napkin -->([\s\S]*?)<!-- \/hone:napkin -->/,
      (_, feature: string) =>
        parts.art.replace("<!-- featured napkin -->", () => feature),
    )
    .replace("</style>", () => `${parts.styles}</style>`)
    .replace("</body>", () => `<script>${parts.playback}</script></body>`);
}
