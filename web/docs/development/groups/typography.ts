import type { Example } from "../catalog";

export const examples = [
  {
    id: "team-bulletin",
    title: "Team notice",
    file: "TeamBulletin.tsx",
    usage:
      "Choose heading levels in document order. Keep a quote’s source in its caption. Use an anchor inside a citation to link the original work.",
    api: {
      Heading:
        "Set level from 1 to 6 for the document outline. Optional size changes the visual scale independently. Pass native heading props, including id.",
      Text: "Use as for span, p, strong, em, small, s, cite or mark. Set size, tone (default, muted or accent) and weight (regular or strong) independently. Omit them to keep the surrounding style.",
      Prose:
        "Pass paragraphs, headings, quotes and lists as blocks. The column uses a 65ch reading measure with a shared vertical rhythm.",
      Blockquote:
        "Pass the quote as children, an optional source URL as cite and the visible attribution as a node. Wrap a work title in Text as cite.",
      Highlight:
        "Pass a string child and a literal query or list of terms. Longer matches win at the same position. Searches ignore case unless caseSensitive is set. Empty terms are skipped.",
      Watermark:
        "Wrap a document with a short label such as Draft. The stamp stays in reading order, keeps clear of controls and remains in print. It offers no access control.",
    },
    types: {
      TextSize:
        "Heading and Text share xs, sm, md, lg, xl and display. Each follows the page’s type scale.",
    },
  },
  {
    id: "film-archive",
    title: "Film archive",
    file: "FilmArchive.tsx",
    usage:
      "Keep a useful file extension visible. Save abbreviations for secondary detail and preserve the entire value for selection.",
    api: {
      DisplayValue:
        "Set a machine-readable string or number as value. Supply formatted children to change what people see and unit for a separate suffix. Use output for a changing result.",
      Truncate:
        "Pass the full string and a unique label for the expansion button. Set keepEnd to a count of trailing graphemes for a middle ellipsis. The button appears only when needed. Enter or Space toggles it and Escape collapses it.",
    },
  },
  {
    id: "line-export",
    title: "Line export",
    file: "LineExport.tsx",
    usage:
      "Select the plain text inside code. The caption and actions stay outside the selection.",
    api: {
      InlineCode:
        "Pass a string such as a branch, filename or identifier. Selecting the token selects its entire text.",
      CodeBlock:
        "Pass a plain string with line breaks. Optional caption and actions sit above the wrapping text. A ref points directly to the code element for selection or copying.",
    },
  },
] as const satisfies readonly Example[];
