import { Book, BookCover, type BookPage } from "@sharpen/ui";
import { useState } from "react";

const pages: BookPage[] = [
  {
    id: "start",
    title: "First pass",
    content: (
      <p>
        Start behind your net. Look up ice before choosing a side. The winger on
        that side drops to the boards.
      </p>
    ),
  },
  {
    id: "support",
    title: "Center support",
    content: (
      <p>
        The center curls below the puck. Leave room for a short pass into the
        middle.
      </p>
    ),
  },
  {
    id: "finish",
    title: "Exit together",
    content: (
      <p>
        The far winger moves into the open lane. Once the puck clears the zone,
        turn up ice together.
      </p>
    ),
  },
];

export default function PlayBook() {
  const [page, turn] = useState(1);
  return (
    <Book
      label="Breakout drills"
      page={page}
      onPageChange={turn}
      pages={pages}
      cover={
        <BookCover title="Breakout drills" edition="Practice 3">
          <svg
            viewBox="0 0 200 88"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            aria-hidden
          >
            <circle cx="14" cy="60" r="8" />
            <circle cx="103" cy="16" r="8" />
            <circle cx="122" cy="75" r="8" />
            <path d="M26 54 90 22l-16-1M90 22l-8 14M128 66Q150 20 185 23l-10-10M185 23l-13 10" />
          </svg>
        </BookCover>
      }
    />
  );
}
