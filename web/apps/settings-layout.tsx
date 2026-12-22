import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Menu, MenuItem } from "../../packages/ui/src";
import { useNamed } from "./named";
import { scrollerOf, viewOf } from "./scroller";
import { SettingsTools } from "./shell";

function sectionId(heading: HTMLHeadingElement) {
  // Existing invitation links already use tab=subs.
  const name = heading.textContent?.trim() ?? "";
  return name === "Sub requests"
    ? "subs"
    : name.toLowerCase().replace(/\s+/g, "-");
}

function revealSection(heading: HTMLHeadingElement) {
  heading.scrollIntoView({ block: "start", behavior: "instant" });
}

function focusSettingsSection(heading: HTMLHeadingElement) {
  if (!heading.isConnected) return;
  heading.tabIndex = -1;
  revealSection(heading);
  heading.focus({ preventScroll: true });
}

// Short landscape windows may have a scrollable index of their own.
function revealCurrent(nav: HTMLElement) {
  if (nav.scrollHeight <= nav.clientHeight || nav.matches(":focus-within"))
    return;
  const selected = nav.querySelector<HTMLElement>("[aria-current]");
  if (!selected) return;
  const bottom = selected.offsetTop + selected.offsetHeight;
  if (selected.offsetTop < nav.scrollTop) nav.scrollTop = selected.offsetTop;
  else if (bottom > nav.scrollTop + nav.clientHeight)
    nav.scrollTop = bottom - nav.clientHeight;
}

const label = "Settings sections";

/** Both navigation modes follow the sections actually present for this role and device. */
export function SettingsLayout({
  children,
  tools,
}: {
  children: ReactNode;
  tools?: ReactNode;
}) {
  // The frame names the page. The jump menu stays.
  const named = useNamed();
  const Heading = named ? "div" : "h1";
  const content = useRef<HTMLDivElement>(null);
  const index = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState<HTMLHeadingElement[]>([]);
  const [current, setCurrent] = useState<HTMLHeadingElement>();
  const trigger = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const { tab } = search;
  const last = useRef<HTMLHeadingElement | undefined>(undefined);
  function jump(heading: HTMLHeadingElement) {
    const next = sectionId(heading);
    if (next === tab) {
      requestAnimationFrame(() => focusSettingsSection(heading));
      return;
    }
    void navigate({
      to: ".",
      search: { ...search, tab: next },
      resetScroll: false,
    });
  }

  useLayoutEffect(() => {
    // The selected heading may arrive after the route or the menu closes.
    const heading = sections.find((item) => sectionId(item) === tab);
    if (!heading) {
      if (!tab && last.current) scrollerOf(content.current)?.scrollTo(0, 0);
      last.current = undefined;
      return;
    }
    if (last.current === heading) return;
    const frame = requestAnimationFrame(() => {
      last.current = heading;
      focusSettingsSection(heading);
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, sections]);

  useLayoutEffect(() => {
    const body = content.current;
    const nav = index.current;
    const menu = trigger.current;
    if (!body || !nav || !menu) return;
    // Another part scrolls after a tablet is turned.
    const scroller = () => scrollerOf(body) ?? document.documentElement;
    const position = (heading: HTMLHeadingElement) => ({
      heading,
      top: heading.getBoundingClientRect().top,
      scroll: scroller().scrollTop,
    });
    let jump: ReturnType<typeof position> | undefined;
    const pinned = (target: ReturnType<typeof position>) =>
      target.heading === document.activeElement &&
      target.scroll === scroller().scrollTop;
    let lastFocus = document.activeElement;
    // Include invitation links, which focus their heading directly.
    const focused = () => {
      lastFocus = document.activeElement;
      if (lastFocus instanceof HTMLHeadingElement && body.contains(lastFocus)) {
        jump = position(lastFocus);
        setCurrent(lastFocus);
      }
    };
    let headings: HTMLHeadingElement[] = [];
    const track = () => {
      const page = scroller();
      const top = page.scrollTop;
      // A jump's own scroll event can arrive after the target moved but
      // before resize runs. Native anchoring can also move the scroll
      // position while leaving the target in place.
      if (
        jump?.heading.isConnected &&
        (pinned(jump) ||
          Math.abs(jump.heading.getBoundingClientRect().top - jump.top) <= 1)
      ) {
        jump.scroll = top;
        setCurrent(jump.heading);
        return;
      }
      jump = undefined;
      if (!nav.offsetWidth) return;
      const edge = viewOf(page).top + 64;
      const atEnd = top > 1 && top + page.clientHeight >= page.scrollHeight - 1;
      setCurrent(
        atEnd
          ? headings.at(-1)
          : (headings.findLast(
              (heading) => heading.getBoundingClientRect().top <= edge,
            ) ?? headings[0]),
      );
    };
    // A late section (e.g. team credits) can push the focused heading down
    // without scrolling the page. Keep the jump until the person moves away.
    const reflow = () => {
      if (jump && pinned(jump)) {
        revealSection(jump.heading);
        jump = position(jump.heading);
      }
      track();
    };
    const read = () => {
      const next = Array.from(
        body.querySelectorAll<HTMLHeadingElement>(".app-preferences h2"),
      );
      if (
        next.length === headings.length &&
        next.every((h, i) => h === headings[i])
      )
        return;
      headings = next;
      setSections(headings);
      if (!headings.length) setOpen(false);
      reflow();
    };
    read();
    const changes = new MutationObserver(read);
    changes.observe(body, { childList: true, subtree: true });
    let wide = !!nav.offsetWidth;
    let frame = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      // The app bar changes the page height in its own resize callback.
      // Measure after it settles, without observing that height in turn.
      frame = requestAnimationFrame(() => {
        const next = !!nav.offsetWidth;
        if (next !== wide) {
          const transfer = next
            ? lastFocus === menu ||
              menu.getAttribute("aria-expanded") === "true"
            : nav.contains(lastFocus);
          if (next) setOpen(false);
          wide = next;
          if (transfer) {
            if (next)
              (
                nav.querySelector<HTMLElement>("[aria-current]") ??
                nav.querySelector("button")
              )?.focus();
            else menu.focus();
          }
        }
        reflow();
        revealCurrent(nav);
      });
    };
    const size = new ResizeObserver(resize);
    size.observe(body);
    window.addEventListener("resize", resize);
    document.addEventListener("focusin", focused);
    document.addEventListener("scroll", track, {
      capture: true,
      passive: true,
    });
    return () => {
      changes.disconnect();
      size.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      document.removeEventListener("focusin", focused);
      document.removeEventListener("scroll", track, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (current && index.current) revealCurrent(index.current);
  }, [current]);
  return (
    <div className="settings personal-settings">
      <header className="settings-heading">
        <Heading aria-label={named ? undefined : "Settings"}>
          {!named && <span className="personal-title">Settings</span>}
          <Menu
            label={label}
            align="start"
            open={open}
            onOpenChange={setOpen}
            trigger={
              <button
                ref={trigger}
                className="button button--quiet settings-jump"
                type="button"
                aria-label={label}
                title="Jump to section"
                disabled={!sections.length}
              >
                {named ? "Sections" : "Settings"}
                <ChevronDown size={18} aria-hidden />
              </button>
            }
          >
            {sections.map((heading) => (
              <MenuItem key={heading.textContent} onClick={() => jump(heading)}>
                {heading.textContent}
              </MenuItem>
            ))}
          </Menu>
        </Heading>
        <SettingsTools>{tools}</SettingsTools>
      </header>
      <div className="settings-body">
        <nav ref={index} className="personal-index" aria-label={label}>
          {sections.map((heading) => (
            <button
              key={heading.textContent}
              type="button"
              className="button button--quiet"
              aria-label={`Jump to ${heading.textContent}`}
              aria-current={heading === current ? "location" : undefined}
              onClick={() => jump(heading)}
            >
              {heading.textContent}
            </button>
          ))}
        </nav>
        <div className="settings-content" ref={content}>
          {children}
        </div>
      </div>
    </div>
  );
}
