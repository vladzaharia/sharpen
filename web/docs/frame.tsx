// Render at build time what still needs React: a drawn scene's controls and the icons.
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  ExternalLink,
  Image,
  Info,
  List,
  Menu,
  RefreshCw,
  Search,
  TriangleAlert,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";

export { messageExamples } from "./message";

import { Replay, type Story } from "../site/ice/replay";

export function replay(name: Story) {
  return renderToStaticMarkup(<Replay name={name} />);
}

// The bot in the Discord examples keeps the same artwork as the bot itself.
export function symbols(markup: string) {
  const icons = {
    down: ChevronDown,
    copy: Copy,
    check: Check,
    ext: ExternalLink,
    x: X,
    "arrow-left": ArrowLeft,
    "arrow-right": ArrowRight,
    "arrow-up": ArrowUp,
    "chevron-right": ChevronRight,
    "circle-alert": CircleAlert,
    image: Image,
    info: Info,
    list: List,
    menu: Menu,
    "refresh-cw": RefreshCw,
    search: Search,
    "triangle-alert": TriangleAlert,
    "wifi-off": WifiOff,
    "zoom-in": ZoomIn,
    "zoom-out": ZoomOut,
  };
  return [
    markup.includes('href="#bot"')
      ? '<symbol id="bot" viewBox="0 0 64 64"><image width="64" height="64" href="/icon.svg"/></symbol>'
      : "",
    ...Object.entries(icons)
      .filter(([name]) => markup.includes(`href="#i-${name}"`))
      .map(([name, Icon]) =>
        renderToStaticMarkup(<Icon id={`i-${name}`} />)
          // The page sets an icon's size and weight where it uses it. The shapes inside keep theirs.
          .replace(/^<svg [^>]*>/, (tag) =>
            tag
              .replace("<svg ", "<symbol ")
              .replace(
                / (?:width|height|stroke-width|class|xmlns)="[^"]*"/g,
                "",
              ),
          )
          .replace("</svg>", "</symbol>"),
      ),
  ].join("");
}
