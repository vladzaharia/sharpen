import { mark } from "./common";

function Pass() {
  return (
    <g className="club-pass">
      <g transform="rotate(-10 76 71)">
        <path fill="#90a4af" d="M33 24H116L124 32V114L115 123H32L24 115V33Z" />
        <path fill="#293b48" d="M36 31H112L117 36V108H31V36Z" />
        <path fill="#dae6ea" d="M32 112H116L112 118H37Z" />
        <path fill="#101315" d="M59 32H90V43H59Z" />
        <path fill="#c9fa3d" d="M66 1H83V38H66Z" />
        <path fill="#758d2c" d="M66 17 83 9V19L66 27Z" />
        <image href={mark()} x="47" y="48" width="55" height="55" />
      </g>
      <g className="pass-stamp">
        <circle
          cx="119"
          cy="93"
          r="29"
          fill="#c9fa3d"
          stroke="#101315"
          strokeWidth="6"
        />
        <path
          fill="none"
          stroke="#101315"
          strokeWidth="9"
          d="M103 93 114 104 135 81"
        />
      </g>
    </g>
  );
}

function Office() {
  return (
    <>
      <g className="lift-screen">
        <path fill="#9fb5c1" d="M19 14H139L146 21V102H12V21Z" />
        <path fill="#19252e" d="M20 22H138V94H20Z" />
        <image
          className="power-on"
          href={mark("dashboard")}
          x="49"
          y="29"
          width="60"
          height="60"
        />
      </g>
      <path fill="#748c9c" d="M3 99H155L143 114H15Z" />
      <path d="M3 99H57L62 104H96L101 99H155L151 105H8Z" />
    </>
  );
}

// The selected club sweater carries through to the first game in Discord.
function Sweater({ away = false }: { away?: boolean }) {
  const band = away ? "#c33749" : "#c9fa3d";
  return (
    <g stroke="#101315" strokeWidth="5" strokeLinejoin="round">
      <path
        fill={away ? "#f3f7f8" : "#41586a"}
        d="M-13-39-34-32-52 10-30 21-23 4V38H23V4L30 21 52 10 34-32 13-39Z"
      />
      <path
        fill={away ? band : "#f3f7f8"}
        stroke="none"
        d="M-31-29-12-36H12L31-29 35-20 23-14 17-20H-17L-23-14-35-20Z"
      />
      <path
        fill="none"
        stroke={band}
        strokeWidth="9"
        d="M-42-4-24 4M42-4 24 4M-20 25H20"
      />
      <path fill="#101315" d="M-12-38H12L0-26Z" />
    </g>
  );
}

function Kit() {
  return (
    <>
      <g className="kit-skate">
        <path fill="#637887" d="M7 5 26 11H46L52 37 78 48V62H8Z" />
        <path fill="#293640" d="M12 14 28 23H40L45 43H12Z" />
        <path
          fill="none"
          stroke="#f3f7f8"
          strokeWidth="5"
          d="M32 22H48M35 32H51M39 42H55"
        />
        <path d="M5 58H81V66H6ZM13 65H24V77H13ZM64 65H75V77H64Z" />
        <path fill="#c3d2d9" d="M4 74H88L80 82H8Z" />
      </g>
      <g className="kit-schedule">
        <path fill="#b6c9d2" d="M86 14H151V85H86Z" />
        <path fill="#b93d4e" d="M86 14H151V34H86Z" />
        <path strokeWidth="8" stroke="#f8fafb" d="M101 6V23M136 6V23" />
        <path
          fill="#4b6272"
          d="M99 43H113V57H99ZM124 43H138V57H124ZM124 65H138V77H124Z"
        />
      </g>
      <g transform="translate(83 89) scale(1.02)">
        <g className="kit-team">
          <Sweater />
        </g>
      </g>
    </>
  );
}

function Post() {
  return (
    <>
      <path
        className="post-game"
        fill="#577182"
        d="M7 14H150L157 21V95H87L62 118V95H1V21Z"
      />
      <g transform="translate(43 55) rotate(-8) scale(.73)">
        <g className="post-home">
          <Sweater />
        </g>
      </g>
      <g transform="translate(115 55) rotate(8) scale(.73)">
        <g className="post-away">
          <Sweater away />
        </g>
      </g>
      <g className="puck">
        <path fill="#101315" d="M60 70V85Q79 99 98 85V70Z" />
        <ellipse
          cx="79"
          cy="70"
          rx="19"
          ry="8"
          fill="#252f36"
          stroke="#101315"
          strokeWidth="4"
        />
        <path fill="#f3f7f8" d="M64 77 73 80V85L64 82Z" />
      </g>
    </>
  );
}

const scenes = [Pass, Office, Kit, Post];
export function SetupArt({ step }: { step: number }) {
  const Scene = scenes[step];
  if (!Scene) throw new Error(`Missing artwork for setup step ${step + 1}`);
  return (
    <>
      <svg aria-hidden focusable="false" viewBox="-4 0 165 135" fill="#f3f7f8">
        <Scene />
      </svg>
      <span className="step-number" aria-hidden>
        {step + 1}
      </span>
    </>
  );
}
