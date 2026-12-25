/** The person’s skate in its stall. */
export function SkateArt() {
  return (
    <>
      <svg
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        aria-hidden
        className="stride-skates-rest__floor"
      >
        <path fill="#cfe3ec" d="M0 0H1V1H0Z" />
      </svg>
      <svg
        viewBox="0 0 220 200"
        aria-hidden
        className="stride-skates-rest__skate"
      >
        <path fill="#7f8d96" d="M50 30 61 15Q83 10 105 17L108 34Z" />
        <path
          fill="#dfe7eb"
          d="M88 32 101 6Q104 1 110 3L119 6Q123 8 122 13L118 40 100 60Z"
        />
        <path
          fill="#2d343a"
          d="M43 9Q50 6 55 11L62 27Q84 21 110 31L121 66Q128 85 150 92L174 96Q203 101 209 125 212 142 202 142H46Q36 142 37 130 38 110 45 91 51 72 44 50 38 30 43 9Z"
        />
        <path
          fill="#454f57"
          d="M160 93.7 174 96Q203 101 209 125 212 142 202 142H163Q149 117 160 93.7Z"
        />
        <path
          fill="#3b444b"
          d="M45 91Q51 72 47 58 70 60 84 84 96 108 118 116 137 122 146 142H46Q36 142 37 130 38 110 45 91Z"
        />
        <path
          fill="var(--accent)"
          d="M61 27.5Q84 21 110 31L112.5 39Q86 29 63.5 35Z"
        />
        <path
          fill="none"
          stroke="#74828b"
          strokeWidth={1.6}
          d="M104 41Q112 78 154 101M56 98Q80 100 98 121 108 131 128 133"
        />
        <path
          fill="none"
          stroke="#f3f7f8"
          strokeWidth={4}
          strokeLinecap="round"
          d="M106 45 121 39M109.5 56 125 50M114.5 67 130 60.5M122 78 137 70.5M132 87.5 145 79"
        />
        <path
          fill="#55616a"
          d="M37.5 138H208.5Q209 150 199 151H48Q38 150 37.5 138Z"
        />
        <path
          fill="var(--accent)"
          fillRule="evenodd"
          d="M50 151H112Q111 160 116 165L121 169.5H141L146 165Q152 159 152 151H197Q198 161 189 167L185 178H56L52 168Q44 161 50 151Z"
        />
        <path
          fill="#aebbc3"
          d="M29 167Q34 177 48 177H190Q204 176 210 163L214.5 165.5Q213 189 188 189H50Q30 189 24.5 170Z"
        />
        <path
          fill="none"
          stroke="#f8fbfc"
          strokeWidth={1.8}
          d="M36 183Q42 187 50 187H188Q200 187 207 180"
        />
      </svg>
    </>
  );
}

const PARTS = [
  "M29 167Q34 177 48 177H190Q204 176 210 163L214.5 165.5Q213 189 188 189H50Q30 189 24.5 170Z",
  "M50 151H112Q111 160 116 165L121 169.5H141L146 165Q152 159 152 151H197Q198 161 189 167L185 178H56L52 168Q44 161 50 151Z",
  "M88 32 101 6Q104 1 110 3L119 6Q123 8 122 13L118 40 100 60Z",
  "M43 9Q50 6 55 11L62 27Q84 21 110 31L121 66Q128 85 150 92L174 96Q203 101 209 125 212 142 202 142H46Q36 142 37 130 38 110 45 91 51 72 44 50 38 30 43 9Z",
  "M37.5 138H208.5Q209 150 199 151H48Q38 150 37.5 138Z",
];

/** The place of a skate that is not there, dashed as a hollow that is not on offer. */
export function NoSkateArt() {
  return (
    <>
      <svg
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        aria-hidden
        className="stride-skates-rest__floor"
      >
        <path fill="var(--raised)" d="M0 0H1V1H0Z" />
      </svg>
      <svg
        viewBox="0 0 220 200"
        aria-hidden
        className="stride-skates-rest__skate"
      >
        {PARTS.map((d) => (
          <path
            key={d}
            d={d}
            fill="var(--block)"
            stroke="var(--ink)"
            strokeWidth={2}
            strokeDasharray="6 4"
          />
        ))}
      </svg>
    </>
  );
}
