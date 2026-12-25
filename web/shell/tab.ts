/**
 * The name in the browser's tab. A page names it, and what stands open beside the
 * page may name it over that, whichever of the two comes first.
 */
let page = "";
const over: { title: string }[] = [];
const show = () => {
  document.title = over.at(-1)?.title ?? page;
};

export function nameTab(title: string) {
  page = title;
  show();
}

/** Names the tab until the answer is called; then the page's own name stands again. */
export function nameTabOver(title: string) {
  const mine = { title };
  over.push(mine);
  show();
  return () => {
    over.splice(over.indexOf(mine), 1);
    show();
  };
}
