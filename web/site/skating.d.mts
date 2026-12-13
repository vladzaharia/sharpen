/** Playback used by the homepage. The studies use the looping defaults. */
export function skating(ink?: (svg: string) => string): {
  crossing(root: HTMLElement, single: boolean): { crossOn: () => Animation[] };
  game(
    root: HTMLElement,
    single: boolean,
  ): () => {
    bench: SVGSVGElement;
    reframe: () => void;
    legs: Animation[];
    cycle: Animation[];
    introSet: Animation[];
    figures: Record<string, SVGGElement>;
    thePuck: SVGGElement;
  };
};
