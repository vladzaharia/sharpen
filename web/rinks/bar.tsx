import { ArrowUp, Menu } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ActionLink } from "../../packages/ui/src";
import { footLinks, PLACES } from "../../src/core/site-links";
import { publicUrl } from "../../src/hosts";
import { ProductIcon } from "../product-icon";

const at = (path: string) => publicUrl(path, location.origin);
/** The worker writes it into the page: it alone knows the application. */
const install = () =>
  document.querySelector<HTMLMetaElement>('meta[name="install"]')?.content;

/** The bar of every public page. What it has no room for stands in its menu,
 * so nothing is there twice. */
export function Bar({ here }: { here: "page" | "true" }) {
  const add = install();
  const places = (className: string) =>
    PLACES.map(({ path, label }) => (
      <a
        key={path}
        className={className}
        href={at(path)}
        aria-current={path === "/rinks" ? here : undefined}
      >
        {label}
      </a>
    ));
  return (
    <>
      <a className="rinks-alone__logo" href={at("/")}>
        <ProductIcon app="launcher" night alt="" width="32" height="32" />
        Sharpen
      </a>
      <nav className="rinks-alone__nav" aria-label="Sharpen">
        {places("rinks-alone__place")}
        <a className="rinks-alone__account" href={at("/signin")}>
          Sign in
        </a>
        {add && (
          <ActionLink variant="primary" className="rinks-alone__add" href={add}>
            Add to Discord
          </ActionLink>
        )}
        <button
          type="button"
          className="rinks-alone__more"
          aria-label="Menu"
          popoverTarget="places"
        >
          <Menu aria-hidden="true" />
        </button>
      </nav>
      <nav
        className="rinks-alone__menu"
        id="places"
        popover="auto"
        aria-label="Menu"
      >
        {places("rinks-alone__row")}
        <a
          className="rinks-alone__row rinks-alone__row--account"
          href={at("/signin")}
        >
          Sign in
        </a>
        {add && (
          <ActionLink
            variant="primary"
            className="rinks-alone__row--add"
            href={add}
          >
            Add to Discord
          </ActionLink>
        )}
      </nav>
    </>
  );
}

/** Whatever scrolls around this: the page on a phone, a column beside a map. */
const scrollers = (node: HTMLElement | null) => {
  const all: Element[] = [];
  for (let at = node?.parentElement; at; at = at.parentElement)
    if (
      at.scrollHeight > at.clientHeight + 40 &&
      (at === document.documentElement ||
        /auto|scroll/.test(getComputedStyle(at).overflowY))
    )
      all.push(at);
  return all;
};

export function Foot() {
  const nav = useRef<HTMLElement>(null);
  const [scrolls, tell] = useState(false);
  useEffect(() => {
    const look = () => tell(scrollers(nav.current).length > 0);
    const sizes = new ResizeObserver(look);
    if (nav.current?.parentElement) sizes.observe(nav.current.parentElement);
    sizes.observe(document.documentElement);
    return () => sizes.disconnect();
  }, []);
  return (
    <nav className="rinks-alone__foot" aria-label="More" ref={nav}>
      {footLinks(at).map(({ href, label }) => (
        <a key={href} href={href}>
          {label}
        </a>
      ))}
      <button
        type="button"
        hidden={!scrolls}
        onClick={() => {
          for (const one of scrollers(nav.current)) one.scrollTo({ top: 0 });
          document
            .querySelector<HTMLElement>(".rinks-alone__logo")
            ?.focus({ preventScroll: true });
        }}
      >
        Back to top
        <ArrowUp aria-hidden="true" />
      </button>
    </nav>
  );
}
