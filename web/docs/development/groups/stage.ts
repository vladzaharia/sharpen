import type { Example } from "../catalog";

export const examples = [
  {
    id: "app-frame",
    title: "App frame",
    file: "TeamFrame.tsx",
    usage:
      "Render a single frame at the root of an app. In this preview, pass a function to onExit to return to the guide.",
    api: {
      Frame:
        "Pass label and children. Add header, dock, skipTo or native main props as needed. The skip target defaults to app-content.",
      FrameHeader:
        "Native header props. Keep the app identity and navigation together.",
      FramePage: "Native div props. The default id is app-content.",
      PageHeading:
        "Set title and, when it helps identify the subject, leading. The page actions wrap after the heading.",
      AppNav:
        'label and children. Indicate the current page with aria-current="page".',
    },
  },
  {
    id: "team-place",
    title: "Team place",
    file: "TeamPlace.tsx",
    usage:
      "Open a place with a band, then put its groups on a page. Add a game to replace the empty sentence.",
    api: {
      Band: "Pass paint and, as needed, name, fact, sign and action. A low band names its page with h1; a full band takes its poster as children. Set heading to keep the order of headings.",
      Group:
        "A heading and its content without a box. Pass name, fact and action, and none for what stands there when there is nothing.",
      Page: "Native div props. Set wide to give a table the whole width.",
    },
    types: {
      BandProps: "Native section props with paint, quiet, low and the line.",
      GroupProps: "Native section props with the heading line.",
    },
  },
  {
    id: "game-jobs",
    title: "Stack of jobs",
    file: "GameJobs.tsx",
    usage:
      "Show one job at a time and keep the others as lines. Order the blocks by rank. When the open job is no longer among the children, the next one opens by itself.",
    api: {
      Stack:
        "Pass label, open, onOpen and Blocks. onOpen receives the id of the pressed line, or null when the open one is pressed. Set shuts when the only job can be shut too. Set leaving to say how the open job goes.",
      Block:
        "Set id, paint, shut and children. opened replaces its line while it is open. pinned keeps it above the open job. cover puts a picture under its line. The last child stands at the foot.",
      Poster:
        "lines holds one or two short lines, which fill the width. Add lede above, aside in the corner, cap for a share of the screen height or width for a share of the block.",
      Fill: "Set ratio to the width of the drawing divided by its height. Set small when it still reads at 110 pixels. It is left out when there is no room.",
    },
    types: {
      BlockProps: "Props for Block.",
      Leaving:
        "done leaves along the slope. withdrawn fades, for a job that someone else has taken away.",
      Line: "The words of a line: name, with an optional sign, fact and art.",
      PosterProps: "Props for Poster.",
      StackProps: "Props for Stack.",
    },
  },
  {
    id: "game-picture",
    title: "Two teams and a net",
    file: "GamePicture.tsx",
    usage:
      "Give a Block a picture with cover: its line then lies over the picture in white. The rest of the block follows below.",
    api: {
      FaceOff:
        "Pass home, away and what stands on the seam as children: a Clock, a score or a word. White is written on both halves, so a team in a light color wears its second one. Set fresh when the game was not there before.",
      Net: "Pass what is in the net as children: a paragraph with a number in b, a Clock or a Sweater. ice holds one link or line in front of it. The net takes the height that is left in its block.",
    },
    types: {
      FaceOffProps: "Props for FaceOff.",
      FaceOffTeam:
        "A name, one or two six-digit hex colors as team and second, and a crest.",
      NetProps: "Props for Net.",
    },
  },
  {
    id: "next-skater",
    title: "Line change",
    file: "NextSkater.tsx",
    usage:
      "Use this for a block that changes outside a Stack. Focus moves to the new block when the old one had it.",
    api: {
      LineChange:
        "Pass id, label and one Block. A new id makes the change and the label is announced once. Set leaving to withdrawn when the change was not the reader's.",
    },
    types: { LineChangeProps: "Props for LineChange." },
  },
  {
    id: "game-links",
    title: "Strips",
    file: "GameLinks.tsx",
    usage: "Put strips one below the other so that their edges meet.",
    api: {
      Strip:
        "Set paint and name, and either href or onPress. Add sign, one short fact, or art that runs to the edge.",
      Climb:
        "One line that climbs with the slope and stands level when it wraps. Set wide for two ends, level to keep it flat and as for a heading.",
    },
    types: { Sign: "The icon or crest that stands beside the name of a line." },
  },
] as const satisfies readonly Example[];
