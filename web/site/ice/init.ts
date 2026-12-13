import { clockFeature } from "../../brand/clock-feature";
import { asReply } from "./game";

const page = document.documentElement;
page.style.setProperty("--clock-feature", clockFeature(Math.random()));
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const preference = () => {
  page.dataset.motion = motion.matches ? "off" : "on";
};
preference();
motion.addEventListener("change", preference);
for (const font of document.fonts) font.load();

// Native radios can change before the deferred client takes over. Keep that
// first answer on the bench, the same source read by both reply examples.
function earlyReply(event: Event) {
  const radio = event.target;
  if (!(radio instanceof HTMLInputElement) || !radio.closest(".answer-control"))
    return;
  const answer = asReply(radio.value);
  const bench = document.querySelector<HTMLElement>('[data-scene="bench"]');
  if (!answer || !bench) return;
  if (window.sharpenIce) window.sharpenIce.reply(bench, answer);
  else bench.dataset.answer = answer;
}
document.addEventListener("input", earlyReply);
document.addEventListener(
  "DOMContentLoaded",
  () => document.removeEventListener("input", earlyReply),
  { once: true },
);
