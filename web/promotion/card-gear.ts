import { mark, VIVID } from "./graphics";

const { ink, snow, player, gameday } = VIVID;

// Each lace runs from its eyelet to the far side of the tongue.
function lace(x: number, y: number, angle: number) {
  return `<g transform="translate(${x} ${y}) rotate(${angle})">
    <circle r="11" fill="${ink}" stroke="#91acba" stroke-width="3"/>
    <path fill="none" d="M0 0Q20 -3 43 0L46 6" stroke="${ink}" stroke-width="16"/>
    <path fill="none" d="M0 0Q20 -3 43 0L46 6" stroke="${snow}" stroke-width="10"/>
  </g>`;
}

export function stride(single: boolean) {
  const laces: [number, number, number][] = [
    [169, 29, -18],
    [178, 55, -23],
    [189, 82, -26],
    [203, 107, -28],
    [220, 130, -32],
    [240, 150, -37],
    [262, 167, -43],
    [288, 180, -49],
  ];
  return `<g transform="translate(${single ? "270 409" : "212 404"}) rotate(-13) scale(${single ? 0.86 : 0.755}) translate(-245 -179)" stroke-linecap="round" stroke-linejoin="round">
    <path fill="${snow}" d="M-440 105L149 129L-440 155ZM-430 178L123 169L-430 193ZM-420 222L188 243L-420 258Z"/>
    <path fill="${ink}" d="M-440 194L99 196L-440 207ZM-490 337L462 333L398 341L-490 371Z"/>
    <path fill="${snow}" d="M-420 375L453 341L-420 429ZM-419 451L305 355L-419 471Z"/>
    <path fill="${ink}" d="M-18 301L67 331L-6 314ZM-89 309L44 338L-66 325ZM-75 267L1 301L-52 284ZM-36 269L79 324L34 291Z"/>
    <path fill="${snow}" d="M6 246L75 329L44 274ZM-74 285L38 320L-42 281ZM-68 314L74 335L-46 318ZM49 287L101 336L60 290Z"/>
    <g stroke="${ink}" stroke-width="8">
      <path fill="#93afbe" d="M40 300H487L476 318Q440 336 385 336H136Q56 335 40 300Z"/>
      <path fill="${snow}" d="M49 221L477 223L451 278L481 295L467 309H51L45 299L73 279Z"/>
      <path fill="${player}" d="M153 239L209 239Q270 253 358 245L391 286H127Z"/>
      <path fill="#344553" d="M48 204L493 216L484 233H242L204 223H54Z"/>
      <path d="M120 16L203 -12L224 9L234 64L263 106L307 133L338 154L311 197L147 83Z" fill="#394955"/>
      <path fill="${ink}" d="M54 149L24 -34L39 -45L79 -36L103 14Q133 -6 181 12Q232 151 325 151L411 155Q490 160 497 199L493 225L52 219Q30 208 54 149Z"/>
    </g>
    <path fill="#91acba" d="M72 236H141L107 283L67 293L89 277ZM366 242L411 246L443 292L409 286ZM90 295H421L380 301H103Z"/>
    <path fill="${snow}" d="M69 313L453 313L420 320H87Z"/>
    <path fill="#718f9d" d="M155 313H201L162 331H116ZM357 331L394 313H414L380 331Z"/>
    <path fill="#273743" d="M34 -29L44 -35L73 -28L83 -6L54 -8L98 45L58 76ZM59 97L139 19L184 132L248 183L369 177L378 200L233 212L59 198Z"/>
    <path fill="${snow}" d="M57 42L144 16L153 47L66 102Z"/>
    <path fill="${player}" d="M54 25L105 14L155 15L58 51ZM66 113L154 53L170 114L116 172L69 193L99 148Z"/>
    <path fill="${ink}" d="M75 123L141 71L218 164L198 200L86 184Z"/>
    <path fill="${player}" d="M50 195L179 206L212 193L393 189L417 197L208 214L53 207Z"/>
    <path fill="#465768" d="M374 164Q459 147 489 192Q440 174 396 195ZM136 21L171 11Q230 162 325 162L298 194Q185 182 136 21Z"/>
    <path fill="none" stroke="#87a2b1" stroke-width="3" stroke-dasharray="3 6" d="M57 182L184 193L212 180M143 67Q176 189 305 200"/>
    <path fill="none" stroke="${snow}" stroke-width="4" d="M404 169Q445 164 469 179"/>
    <g transform="translate(103 102) rotate(-7) scale(4.35)">${mark("player", true)}</g>
    ${laces.map(([x, y, a]) => lace(x, y, a)).join("")}
    <g fill="${ink}"><circle cx="82" cy="245" r="5"/><circle cx="105" cy="245" r="5"/><circle cx="419" cy="250" r="5"/><circle cx="444" cy="250" r="5"/></g>
  </g>`;
}

function patch(path: string, seam: string, light: boolean) {
  const face = light ? snow : ink;
  const trim = light ? ink : snow;
  return `<g stroke-linejoin="round" fill-rule="evenodd">
    <path d="${path}" fill="${ink}" stroke="${ink}" stroke-width="30" transform="translate(-3 8)"/>
    <path d="${path}" fill="${face}" stroke="${trim}" stroke-width="29"/>
    <path d="${path}" fill="${face}" stroke="${gameday}" stroke-width="15"/>
    <path d="${path}" fill="${face}" stroke="${trim}" stroke-width="7"/>
    <path d="${seam}" fill="none" stroke="${trim}" stroke-width="2.2" stroke-dasharray="4 4"/>
  </g>`;
}

// Cut and sewn varsity letters with separate inner and outer twill edges.
export function leaders(single: boolean) {
  const c = patch(
    "M34 0H136L168 32V77H114V49H55V157H114V129H168V174L136 206H34L0 172V34Z",
    "M38 10H132L158 36V67H124V39H45V167H124V139H158V170L132 196H38L10 168V38Z",
    true,
  );
  const a = patch(
    "M52 0H137L190 206H130L122 166H67L58 206H0ZM77 120H112L95 42Z",
    "M60 10H129L177 196H138L130 156H59L50 196H13ZM65 130H125L102 27H88Z",
    false,
  );
  return `<path fill="${ink}" d="M-64 339L578 660H326L-64 465Z"/>
    <path fill="${snow}" d="M-64 378L500 660H404L-64 426Z"/>
    <path fill="none" stroke="${ink}" stroke-dasharray="6 6" stroke-width="2" d="M-64 327L602 660M-64 477L302 660"/>
    <g transform="translate(${single ? "60 275" : "39 284"}) scale(${single ? 1.11 : 0.91}) rotate(-12 84 103)">${c}</g>
    <g transform="translate(${single ? "282 305" : "219 346"}) scale(${single ? 1.08 : 0.91}) rotate(7 95 103)">${a}</g>`;
}
