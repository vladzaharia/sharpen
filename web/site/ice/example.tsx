import { AppNav } from "@sharpen/ui";
import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  Hash,
  LayoutGrid,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { linkTo } from "./common";
import { Gallery } from "./gallery";
import { Card, TryReply } from "./game-card";
import { Lineup, Positions } from "./lineup";

const chapters = [
  { href: "#mobile-apps", name: "The apps", Icon: LayoutGrid },
  { href: "#week", name: "Discord", Icon: Hash },
  { href: "#team-week", name: "Team week", Icon: CalendarDays },
  { href: "#lineup", name: "Lineups", Icon: ClipboardList },
  { href: "/docs", name: "Guides", Icon: BookOpen },
] as const;
function Navigation() {
  const [active, select] = useState<string>(chapters[0].href);
  useLayoutEffect(() => {
    const scroll = document.getElementById("app-content");
    if (!scroll) return;
    const sections = [
      ...scroll.querySelectorAll<HTMLElement>("[data-chapter]"),
    ].reverse();
    const update = () => {
      // A tall screen can show both the app picker and the Discord story.
      // Keep the picker selected while it is at the top of the page.
      const cutoff =
        scroll.getBoundingClientRect().top +
        Math.min(scroll.clientHeight * 0.31, 96);
      const current = sections.find(
        (section) => section.getBoundingClientRect().top <= cutoff,
      );
      select(current?.dataset.chapter ?? chapters[0].href);
    };
    update();
    scroll.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      scroll.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return (
    <AppNav label="Sharpen">
      {chapters.map(({ href, name, Icon }) => (
        <a
          key={href}
          href={linkTo(href)}
          aria-current={active === href ? "page" : undefined}
        >
          <Icon aria-hidden />
          {name}
        </a>
      ))}
    </AppNav>
  );
}

export type ExampleName =
  | "navigation"
  | "reply"
  | "card"
  | "positions"
  | "lineup"
  | Parameters<typeof Gallery>[0]["app"];
export function Example({ name }: { name: ExampleName }) {
  switch (name) {
    case "navigation":
      return <Navigation />;
    case "reply":
      return <TryReply />;
    case "card":
      return <Card />;
    case "positions":
      return <Positions />;
    case "lineup":
      return <Lineup />;
    default:
      return <Gallery app={name} />;
  }
}
