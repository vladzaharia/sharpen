import { articles } from "./catalog.ts";
import { components } from "./components.ts";

// Common names help readers find the equivalent control without duplicate exports.
export const searchTerms = new Map<string, string>(
  Object.entries({
    ActionLink: "anchor,link button",
    Accordion: "disclosure group,collapse",
    AnswerControl: "rsvp,attendance,late",
    Choice: "rsvp,attendance,segmented",
    LatePick: "delay,minutes",
    Keypad: "number,digits",
    Chips: "filter,tags",
    ScoreEntry: "scoreboard,goals,result",
    Reorder: "sort,drag,order",
    AppNav: "bottom navigation,navbar,navigation bar",
    Badge: "status label",
    Band: "hero,page header",
    Breakdown: "donut chart,doughnut,pie chart,category bar,bar list",
    Button: "pressable",
    CapacityTicks: "slots",
    Chart:
      "line chart,area chart,bar chart,combo chart,scatter plot,bubble chart,stacked bars",
    Checkbox: "check box",
    ConfirmDialog: "alert dialog,confirmation",
    CopyButton: "clipboard,copy to clipboard",
    Crest: "team logo",
    DateField: "time field,time input,time picker,local date",
    DateTimeField: "time zone,daylight saving",
    Disclosure: "collapsible,details",
    Empty: "blank slate,empty state,no results",
    Failure: "error,retry",
    Refusal: "error,refused,save,form",
    Fault: "problem,to fix",
    Field: "label,error message",
    FileInput: "file picker,dropzone,drag and drop,file upload",
    Frame: "app shell,page layout",
    FrameHeader: "app bar,top bar",
    Group: "section,heading",
    HeadcountBar: "roll call,attendance",
    IconButton: "action icon",
    InFlight: "busy,loading",
    InputGroup: "prefix,suffix,addon,icon field",
    JerseyDisc: "player number,uniform",
    LineDiagram: "lineup,position",
    Matchup: "game card,scoreboard",
    Menu: "dropdown,action menu",
    Metric: "statistic,kpi",
    Modal: "dialog",
    Notice: "callout,inline alert,banner",
    NumberField: "number input,spinbutton,increment",
    Options: "native select",
    Page: "page layout",
    PageHeading: "page header",
    Pagination: "paginator",
    Panel: "card,surface,paper",
    Pending: "loading,spinner",
    Popover: "hover card,preview,popper",
    Progress: "progress bar,circular progress",
    QRCode: "qr code",
    RowList: "list group",
    SearchField: "search box",
    Segmented: "segmented control,content switcher",
    SegmentScore: "scoreboard,shot clock",
    SegmentTime: "shot clock,digital clock,game time",
    SelectField: "picker,dropdown",
    Sheet: "drawer,bottom sheet,side panel",
    SortableList: "reorder,drag and drop",
    Switch: "toggle switch",
    Table: "simple table",
    TacticalRink: "lineup,formation,lines",
    TextArea: "multiline,autosize",
    TextField: "text input,email,url,address",
  } satisfies Partial<Record<keyof typeof import("@sharpen/ui"), string>>),
);

// Search example names and filenames within SharpenUI. In the general Guide,
// "goalie" should find player tasks first.
export const directoryTerms = new Map(searchTerms);
for (const { examples } of articles) {
  for (const example of examples) {
    // Link to one primary control so Enter takes the reader straight to it.
    const [name] = components(example);
    if (!name) continue;
    const terms = [searchTerms.get(name), example.title, example.file];
    directoryTerms.set(name, terms.filter(Boolean).join(",").toLowerCase());
  }
}
