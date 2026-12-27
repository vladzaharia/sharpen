declare module "icon:*" {
  const parts: [string, Record<string, string>][];
  export default parts;
}
declare module "drawn:usual" {
  const stance: { body: number[]; stick: number[] };
  export default stance;
}
declare module "*.webp" {
  const url: string;
  export default url;
}
declare module "*.woff2" {
  const url: string;
  export default url;
}
/** Which files the build has put beside the page, and when. */
declare const __FILES__: string[];
declare const __STAMP__: string;
declare const __SCENE__: unknown;
