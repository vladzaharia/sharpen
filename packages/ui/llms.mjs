import { publicUrl } from "../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { articles } from "../../web/docs/development/catalog.ts";
import { topics } from "../../web/docs/development/components.ts";
import { paints, SLOPE, springs, volumes } from "./src/tokens.ts";

const guide = "/docs/development/sharpen-ui";
export const resources = {
  guide,
  examples: `${guide}.md`,
  archive: `${guide}.tgz`,
  starter: `${guide}-starter.zip`,
  instructions: "/docs/development/AGENTS.md",
  index: "/docs/llms.txt",
};

export const articlePath = (key) =>
  key === "setup" ? guide : `${guide}/${key}`;

const url = (path) => publicUrl(path, CANONICAL_ORIGIN);

export function componentLinks(key, examples) {
  const path = articlePath(key);
  return [...topics(examples)].map(
    ([name, demos]) =>
      `- [${name}](${url(`${path}#${name}`)}) · ${demos.map(({ title }) => title).join(", ")}`,
  );
}

// When to reach for a part. One line each.
export const parts = {
  // Page and layout
  ComponentProvider: "once around the page; holds toasts and layers",
  Frame: "an app page with its header, navigation and skip link",
  FrameHeader: "the header of a page inside Frame",
  FramePage: "what scrolls between the header and the navigation",
  AppNav: "one set of links, in the header or at the foot",
  PageHeading: "the one h1 of a page without a band",
  Band: "the head of a place; low for a list, a table or settings",
  Page: "what stands under a band",
  Group: "a heading with its content, without a box",
  Panel: "a list of like items with dividers",
  Stack: "jobs in order, one of them open",
  Block: "one job inside a Stack, with its line and what it opens",
  Fill: "a drawing that takes the room left in an open block",
  Poster: "the one thing to know, as large as its place allows",
  Strip: "one line of paint that leads somewhere",
  FaceOff: "two teams on one picture with the game on the seam",
  Net: "an empty net in the ice, for what is in it or still missing",
  Climb: "a line that stands alone and climbs with the slope",
  LineChange: "one set of content changing for another in place",
  Portal: "content placed elsewhere in the document",
  // Actions
  Button: "an action with its name in words",
  IconButton: "an action shown as one sign, with a label",
  ActionLink: "a link that looks like a button",
  CopyButton: "copy a value and say that it was copied",
  Action: "one quiet action, its sign over its word",
  AddButton: "the button that adds a thing to its list, with its plus",
  AddAction: "the same among the quiet actions",
  Actions: "up to four quiet actions beside the main one",
  Foot: "the main choice and its actions, on one line where there is room",
  Toolbar: "search, filters and the main action over a list or table",
  ToolbarItem: "a button in a toolbar, reached with the arrow keys",
  // Forms and choices
  Form: "inline validation that focuses the first invalid control",
  Field: "a labelled control with a unit and an error",
  Fieldset: "controls that are blocked or described together",
  TextField: "one line of text",
  TextArea: "several lines of text",
  NumberField: "a number with steps and limits",
  SearchField: "search or filter what is shown",
  InputGroup: "a control joined to a unit or button",
  Options: "a native select",
  SelectField: "a select whose options need their own content",
  Checkbox: "one thing that is on or off in a form",
  CheckboxGroup: "any number from a short list",
  RadioGroup: "one from a short list, each with room for words",
  Switch: "a setting that takes effect at once",
  Choice: "one of two to five; as an answer it sends on press only",
  Segmented: "a Choice that is a form field",
  AnswerControl: "the older reply control; use Choice with answer",
  Chips: "filters, any number or one at most",
  Toggle: "one chip by itself",
  DateField: "a date",
  DateTimeField: "a date and a time",
  FileInput: "files to upload",
  Keypad: "large digits for a number that the page shows",
  LatePick: "how late somebody will be, in one press",
  Ruler: "a value picked on a ruler drawn to scale",
  ScoreEntry: "the final score, filled in or read",
  SwitchBlock: "a switch with what belongs to it",
  SwitchBlockValue: "the one value a SwitchBlock is about",
  SwitchHalves: "one switch for each of a few teams",
  Reveal: "what only matters while a control above it is on",
  Reorder: "a list in the person's order, dragged or moved by keys",
  SortableList: "the earlier name of Reorder",
  // Layers
  Modal: "a task that interrupts; a sheet on a phone",
  Sheet: "a task beside the page it belongs to",
  ConfirmDialog: "ask before something others feel or cannot undo",
  Menu: "further actions behind one button",
  MenuItem: "an action in a Menu",
  MenuLink: "a link in a Menu",
  Popover: "a short invitation or detail beside a control",
  // Status and feedback
  Empty: "one line that states there is nothing, with what to do",
  Pending:
    "a running line for a first load, or a named slab with page and name; never over content",
  InFlight: "work that is under way",
  Failure: "a read or write failed; above the content, never in its place",
  Refusal: "a save was refused; in the foot, over the button that was pressed",
  Notice: "a message that stays with the content",
  Fault: "a row of what needs fixing, with the fix beside it",
  Badge: "an exception or an outcome, never a default state",
  Progress: "how far a task has come",
  Meter: "a quantity with a limit",
  Cost: "what an action costs and what is left",
  Roll: "a number or time whose digits turn when it changes",
  WasNow: "a value and the one it replaced",
  // Lists and data
  RowList: "a list of rows",
  ListRow: "a row that opens, with its own checkbox, action and menu",
  Table: "a small table to read",
  DataTable: "rows that sort, tick and open",
  Pagination: "pages of a long list",
  DescriptionList: "a set of names with their values",
  KeyValue: "one name and its value",
  Facts: "two to six facts side by side",
  FactsRow: "facts with an element of its own before them",
  Metric: "one number that matters, with its name",
  Timeline: "events in the order they happened",
  Steps: "numbered steps with the current one lit",
  Breakdown: "a total split into its parts",
  Chart: "values over time or across groups",
  PlanBar: "a plan as one bar, each part as long as it takes",
  ToScale: "a plan down the page, rows as tall as they are long",
  InlineCode: "a code somebody copies",
  QRCode: "a code somebody scans",
  ColorSwatch: "a color beside its name",
  Accordion: "sections where one is open at a time",
  Disclosure: "detail that opens in place",
  // People and hockey
  Avatar: "somebody without a number, by picture or initials",
  Plate: "somebody's number",
  JerseyDisc: "a number or an open seat in a list",
  Sweater: "a team's sweater",
  SweaterNumber: "a number with the name over it, very large",
  Board: "people as numbers, picked up and moved between places",
  BoardSlot: "one place on a Board",
  Iced: "up to five skaters and the goalie where they stand",
  TacticalRink: "named positions on a rink",
  LineDiagram: "a written position shown on the ice",
  Matchup: "two teams of a game, home and away",
  Versus: "two clubs in one line, home first",
  Crest: "a team's logo, or its letters without one",
  Clock: "game and countdown times",
  SegmentTime: "a local clock reading in segment digits",
  SegmentScore: "a score in segment digits",
  SessionHero: "a work session and its totals",
  DayBlock: "weekday over date",
  HeadcountBar: "how many are in, against how many are needed",
  CapacityTicks: "places taken, one tick for each",
};

/** Volume, paint, slope and springs, with their numbers from the tokens. */
function system() {
  return [
    "## The system",
    "",
    `Volume is how strongly the page speaks: ${Object.keys(volumes).join(", ")}. Set data-volume on the root or on a part; inside another volume only a quieter one.`,
    `Paint is the color pair a field stands on: ${Object.keys(paints).join(", ")}, or a team's own hex through paintProps. Text on a paint uses its ink.`,
    `The slope is ${SLOPE} degrees. Cut edges and lines that stand alone climb it; rows, forms, buttons and paragraphs are level.`,
    `Springs (mass, stiffness, damping): ${Object.entries(springs)
      .map(
        ([name, { mass, stiffness, damping }]) =>
          `${name} ${mass}, ${stiffness}, ${damping}`,
      )
      .join("; ")}.`,
    "",
    "## Parts",
    "",
    ...Object.entries(parts).map(([name, use]) => `- ${name}: ${use}`),
  ].join("\n");
}

export function llms() {
  const contents = articles.map(({ key, title, examples }) => {
    const path = articlePath(key);
    return [
      `## [${title}](${url(path)})`,
      "",
      ...componentLinks(key, examples),
    ].join("\n");
  });
  return `# SharpenUI

> React components, styles and typed hockey examples for @sharpen/ui.

Use React 19 and React DOM 19. Import from @sharpen/ui, load @sharpen/ui/styles.css once and set data-sharpen-ui on the document root. Use one React root and one ComponentProvider per page. To render elsewhere on the page, use createPortal from react-dom inside the provider.

If an example imports lucide-react, declare it as a direct dependency of your app.

The BagLabel.tsx example uses uqr 0.1.3. QRCode renders a boolean matrix from your encoder.

## Implementation

- [Agent instructions](${url(resources.instructions)})
- [Typed examples and API reference](${url(resources.examples)})
- [Package archive](${url(resources.archive)}) for an existing app
- [Starter ZIP](${url(resources.starter)}) for a new Vite app with the package and all typed examples in \`examples/\`

${system()}

${contents.join("\n\n")}
`;
}
