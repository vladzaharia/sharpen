export declare const normalize: (value: string) => string;
export declare const RINKS: string;
export type Part = { name: string; words: string[] };
export declare function partAt<P extends Part>(
  guide: { name: string; parts?: P[] },
  query: string,
): P | undefined;
export declare function ranked<
  G extends {
    name: string;
    words: string[];
    group: string;
    text: string;
    parts?: Part[];
  },
>(guides: G[], query: string): G[];
