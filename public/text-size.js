// The text size a person set in the phone reaches every page here: 1rem is 16 px at the phone's normal
// size and follows it live. Runs in the head, before the first style sheet, so that nothing moves.
{
  const root = document.documentElement;
  const phone = navigator.userAgent.match(/ SharpenNative\/1 (\w+)/)?.[1];
  const make = (tag, into, set) =>
    into.appendChild(Object.assign(document.createElement(tag), set));
  if (phone === "iOS" || CSS.supports("-webkit-touch-callout", "none")) {
    // Safari tells the size only through its own body style, 17 points at the normal size.
    const probe = make("span", root, { className: "ios-body-size" });
    probe.style =
      "position:fixed;visibility:hidden;width:1em;font:17px a;font:-apple-system-body";
    let previous = 17;
    const update = () => {
      const points = Number.parseFloat(getComputedStyle(probe).fontSize);
      if (points === previous) return;
      previous = points;
      root.style.fontSize = `${(points / 17) * 100}%`;
      dispatchEvent(new Event("text-size"));
    };
    update();
    new ResizeObserver(update).observe(probe);
  }
  // Chrome scales the root by itself when the page asks for it. The web view of the Android app
  // zooms the text on its own, and must not do both.
  else if (!phone)
    make("meta", document.head, { name: "text-scale", content: "scale" });
}
