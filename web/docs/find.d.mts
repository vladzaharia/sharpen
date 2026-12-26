export declare const normalize: (value: string) => string;
export declare function ranked<
  G extends { name: string; words: string[]; group: string; text: string },
>(guides: G[], query: string): G[];
