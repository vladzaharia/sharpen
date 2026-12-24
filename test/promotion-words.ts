/** Every line of a drawing in the order it is drawn: its letters are outlines. */
export function words(svg: string) {
  return Array.from(
    svg.matchAll(/aria-label="([^"]*)"|<text [^>]*>([^<]*)<\/text>/g),
    ([, outlined, typed]) =>
      (outlined ?? typed ?? "")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&amp;", "&"),
  );
}
