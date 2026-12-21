import guideStyles from "./guide.css?url";

export function GuideStyles() {
  return <link rel="stylesheet" href={guideStyles} precedence="rink-guide" />;
}
