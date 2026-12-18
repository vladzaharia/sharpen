import href from "./lesson.css?url";

// The list, lesson and references can each appear on their own. React hoists
// and deduplicates this same-origin stylesheet across all three surfaces.
export function LessonStyles() {
  return <link rel="stylesheet" href={href} precedence="hone-lesson" />;
}
