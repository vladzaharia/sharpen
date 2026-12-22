import postcss, {
  type AtRule,
  type Container,
  type Declaration,
  type Rule,
} from "postcss";

/** Products whose folder still has the name of the role. */
const products: Record<string, string> = {
  player: "stride",
  gameday: "rally",
  sharpening: "grind",
};

/** The layer and the root class a new style file has to use, from its path. */
export function place(path: string) {
  const name = path.split("/").at(-1)?.slice(0, -4);
  if (path.startsWith("packages/ui/src/"))
    return { layer: "parts", root: `.ui-${name}` };
  if (path.startsWith("web/shell/"))
    return { layer: "shell", root: `.shell-${name}` };
  const folder = path.replace(/^web\/(apps\/)?/, "").split("/")[0] ?? "";
  return { layer: "screens", root: `.${products[folder] ?? folder}-${name}` };
}

const named = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
  brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue
  darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange
  darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise
  darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia
  gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo
  ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue
  lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon
  mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
  mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin
  navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen
  paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red
  rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue
  slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
  whitesmoke yellow yellowgreen`.split(/\s+/),
);
const animated = new Set([
  "transform",
  "translate",
  "scale",
  "rotate",
  "opacity",
  "clip-path",
  "color",
  "background-color",
]);

const colored =
  /^(--.*|color|fill|stroke|background(-color|-image)?|(border|outline|box-shadow|text-shadow|filter|text-decoration|column-rule)(-.+)?|(accent|caret|flood|stop)-color)$/;
const colorOnly =
  /^(color|fill|stroke|background(-color)?|.+-color|(border|outline)(-(block|inline)(-(start|end))?)?)$/;

function colorProblem({ prop, value }: Declaration) {
  if (!colored.test(prop)) return;
  const own = value
    .replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, "")
    .replace(/--[\w-]+/g, "");
  const found =
    /#[\da-f]{3,8}\b/i.exec(own)?.[0] ??
    /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.exec(own)?.[0] ??
    own
      .toLowerCase()
      .match(/(?<![\w-])[a-z]+(?![\w-])/g)
      ?.find((word) => named.has(word));
  if (found) return `${found} is a colour of its own; use a token or a paint`;
}

/** The properties a transition names. A missing name means all of them. */
function transitioned({ prop, value }: Declaration) {
  if (/^(none|inherit|initial|unset|revert|revert-layer)$/.test(value))
    return [];
  const parts = value.split(/,(?![^(]*\))/).map((part) => part.trim());
  if (prop === "transition-property") return parts;
  return parts.map(
    (part) =>
      part
        .replace(/[\w-]+\((?:[^()]|\([^()]*\))*\)/g, "")
        .split(/\s+/)
        .find(
          (word) =>
            word &&
            !/^[\d.]/.test(word) &&
            !/^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|normal|allow-discrete)$/.test(
              word,
            ),
        ) ?? "all",
  );
}

const chain = (node: Container) => {
  const parents: Container[] = [];
  for (let at = node.parent; at; at = at.parent as Container | undefined)
    parents.push(at as Container);
  return parents;
};
const isAt = (node: Container, name: RegExp): node is AtRule =>
  node.type === "atrule" && name.test((node as unknown as AtRule).name);

/** What a style file does that the new layers do not allow. */
export function styleProblems(path: string, css: string) {
  const problems: string[] = [];
  const at = place(path);
  const say = (node: { source?: Rule["source"] }, text: string) => {
    problems.push(`${path}:${node.source?.start?.line} ${text}`);
  };
  const own = new RegExp(`^\\${at.root}(?=__|--|[^\\w-]|$)`);
  const sheet = postcss.parse(css, { from: path });

  // Old pages share the folders of new ones. Their files have none of the new layers.
  let current = !path.startsWith("web/") || path.startsWith("web/shell/");
  sheet.walkAtRules("layer", (layer) => {
    if (layer.nodes && /^(parts|shell|screens)$/.test(layer.params))
      current = true;
  });
  if (!current) return problems;

  function declarations(rule: Rule, keyframe: boolean) {
    rule.each((node) => {
      if (node.type !== "decl") return;
      const { prop, value } = node;
      if (node.important) say(node, "!important; use the layer or a token");
      const color = colorProblem(node);
      if (color) say(node, color);
      if (
        colorOnly.test(prop) &&
        (/color-mix\(/.test(value) ||
          /\d(cqw|cqh|cqi|cqb|cqmin|cqmax)\b/.test(value) ||
          /:has\(/.test(
            [rule, ...chain(rule)]
              .map((node) => (node as Rule).selector ?? "")
              .join(" "),
          ))
      )
        say(node, `${prop} from color-mix(), :has() or a container unit`);
      if (/\d(deg|grad|rad)\b|0?\.0875\b/.test(value))
        say(node, `${value} is an angle; use --cut, --tan, --slope or --climb`);
      if (/^transition(-property)?$/.test(prop))
        for (const name of transitioned(node))
          if (!animated.has(name))
            say(node, `a transition of ${name}; move or fade instead`);
      if (
        keyframe &&
        !animated.has(prop) &&
        prop !== "animation-timing-function"
      )
        say(node, `an animation of ${prop}; move or fade instead`);
    });
  }

  sheet.walkRules((rule) => {
    const parents = chain(rule);
    const keyframes = parents.some((node) => isAt(node, /keyframes$/));
    const layer = parents.find((node) => isAt(node, /^layer$/)) as
      | AtRule
      | undefined;
    if (keyframes) {
      // The base file keeps the keyframes that old pages share.
      if (!layer || layer.params === at.layer) declarations(rule, true);
      return;
    }
    if (!layer) {
      say(rule, `${rule.selector} is outside a layer`);
      return;
    }
    if (!/^(parts|shell|screens)$/.test(layer.params)) return;
    if (layer.params !== at.layer)
      say(rule, `layer ${layer.params}; files here write in ${at.layer}`);
    const nested = parents.some((node) => node.type === "rule");
    for (const selector of rule.selectors)
      if (nested ? /[^,(\s].*&/.test(selector) : !own.test(selector))
        say(rule, `${selector} does not begin with ${at.root}`);
    declarations(rule, false);
  });
  return problems;
}
