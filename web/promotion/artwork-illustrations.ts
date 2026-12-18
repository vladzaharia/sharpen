// The three drawings share the app's actual crest and fabric colour.
export type Kit = { accent: string; crest: string };

export function skate({ accent, crest }: Kit) {
  // Quarter, tongue and eyelets follow the same bend down to the toe.
  const laces = [
    [321, 108, 377, 92],
    [327, 143, 387, 123],
    [338, 177, 401, 154],
    [359, 209, 417, 181],
    [385, 239, 440, 205],
    [419, 264, 469, 224],
    [457, 284, 504, 242],
    [500, 301, 543, 260],
    [546, 313, 582, 277],
  ]
    .map(
      ([
        x,
        y,
        a,
        b,
      ]) => `<circle cx="${x}" cy="${y}" r="11" fill="#12191e" stroke="#85929d" stroke-width="3"/>
    <path d="M${x} ${y}L${a} ${b}" fill="none" stroke="#f3f7f8" stroke-width="10"/>`,
    )
    .join("");
  return `<g stroke-linejoin="round" stroke-linecap="round">
    <path d="M116 459H679Q650 500 581 501H191Q134 499 116 459Z" fill="#303b44" stroke="#101214" stroke-width="6"/>
    <path d="M134 476H653Q633 492 577 494H207Q155 493 134 476Z" fill="#a9bac6"/>
    <path d="M138 354L696 364 672 399Q602 418 627 438L682 451V468H112V451L156 433Q183 416 147 385ZM282 390Q244 406 261 436H504Q524 424 482 402Z" fill="#fff" fill-rule="evenodd" stroke="#101214" stroke-width="7"/>
    <path d="M187 390L241 396 214 438H172ZM516 406L584 405 591 439H544ZM130 453H667" fill="#ced8df" stroke="#a9bac6" stroke-width="5"/>
    <path d="M351 156L297 41Q314 9 364 20L428 156Q476 205 556 231L621 286 555 366 278 223Z" fill="#323e47" stroke="#101214" stroke-width="8"/>
    <path d="M383 91L360 37 326 42 354 107Z" fill="${accent}"/>
    <path d="M133 365Q108 329 137 258L159 189 132 25Q170 17 192 51L226 118 316 73Q344 64 360 97L407 183Q446 240 581 275L663 291Q729 302 717 364L683 383Q551 408 414 386L290 364Z" fill="#1e2932" stroke="#101214" stroke-width="9"/>
    <path d="M137 311L168 213 198 159 315 113 342 202 437 282 589 337 533 369H368L274 343 148 355Z" fill="#344250"/>
    <path d="M174 151L310 84 327 96 178 173ZM136 288L164 291 235 352H160L129 341Z" fill="${accent}"/>
    <path d="M189 189L308 131 332 212 398 277 337 323 205 294 167 255Z" fill="#19232b" stroke="#4b5b68" stroke-width="5"/>
    <path d="M150 196L176 274 239 333 285 349H150ZM296 101Q321 60 355 95L406 181Q449 239 580 271L590 337Q379 309 318 176Z" fill="#11171c"/>
    <path d="M169 308L223 330 337 345 390 300 511 342 581 347 553 369 378 361 280 344 207 343Z" fill="${accent}"/>
    <path d="M323 378L394 316 486 351M304 116Q341 314 574 333" fill="none" stroke="#738695" stroke-width="3" stroke-dasharray="4 7"/>
    <g transform="translate(213 197) rotate(-15) scale(5.5)">${crest}</g>
    ${laces}
    <path d="M586 280Q716 268 717 355L701 373 580 392 545 373Q581 345 586 280Z" fill="#10161b"/>
    <path d="M604 293Q673 290 696 326L673 320Q641 306 600 313Z" fill="#465460"/>
    <path d="M144 354L280 351 433 376Q548 394 709 358L696 378Q583 414 414 393L278 372H143Z" fill="#101214"/>
    <path d="M316 368L421 385Q492 395 549 393" fill="none" stroke="#6c7880" stroke-width="4"/>
  </g>`;
}

export function sweater({ accent, crest }: Kit) {
  const sleeve = `<path fill="#2b353e" d="M176 84 99 111Q78 119 72 147L10 482 110 503 178 272Z"/>
    <path fill="${accent}" d="M72 147Q77 119 99 111L176 84 177 168 64 193ZM37 335L139 358 125 418 26 394Z"/>
    <path d="M42 311L145 335 142 347 40 324ZM24 406L123 429 120 441 22 419Z" fill="#f3f7f8"/>
    <path d="M21 424L106 445 132 310 155 254 165 156 179 175 173 349 110 503 11 482Z" fill="#0a1117" opacity=".28"/>
    <path d="M20 464L114 483M70 202L153 184" fill="none" stroke="#b2bbc0" stroke-opacity=".45" stroke-width="3" stroke-dasharray="5 5"/>`;
  return `<g>
    ${sleeve}<g transform="translate(600) scale(-1 1)">${sleeve}</g>
    <path fill="#202a32" d="M149 95L224 62Q300 32 376 62L451 95Q424 185 474 556Q300 603 126 556Q176 185 149 95Z"/>
    <path fill="${accent}" d="M149 95L224 62Q300 32 376 62L451 95Q441 121 442 166L367 131 300 170 233 131 158 166Z"/>
    <path d="M143 410Q300 447 457 410L459 424Q300 463 141 424ZM132 515Q300 555 468 515L470 528Q300 568 130 528Z" fill="#f3f7f8"/>
    <path d="M139 439Q300 477 461 439L467 500Q300 539 133 500Z" fill="${accent}"/>
    <path d="M155 113L196 181 162 407 204 349 161 539 234 562 129 556 152 278ZM443 137L405 226 446 512 373 574 474 556 445 291Z" fill="#101214" opacity=".32"/>
    <path d="M153 180L233 146 300 185 367 146 447 180M128 543Q300 586 472 543" fill="none" stroke="#75818a" stroke-width="3" stroke-dasharray="6 6"/>
    <path d="M210 68Q300 24 390 68Q378 136 300 170Q222 136 210 68Z" fill="#f3f7f8"/>
    <path d="M218 60Q300 19 382 60Q365 123 300 153Q235 123 218 60Z" fill="#101214"/>
    <path d="M235 67Q300 41 365 67L353 85Q300 63 247 85Z" fill="#3e4d59"/>
    <path d="M273 137L327 162M327 137L273 162" stroke="#101214" stroke-width="7" stroke-linecap="round"/>
    <g transform="translate(208 209) scale(11.5)">${crest}</g>
  </g>`;
}

export function puck({ accent, crest }: Kit) {
  // Space the knurling around the near half of the cylinder.
  const ribs = Array.from({ length: 37 }, (_, i) => {
    const angle = ((i + 1) * Math.PI) / 38;
    return `M${Math.round(272 * Math.cos(angle))} ${Math.round(112 * Math.sin(angle)) + 10}v82`;
  }).join("");
  return `<g transform="rotate(-11)">
    <path d="M-900 0H-144M-900 56H-132M-900 93H-461M-429 93H-184" stroke="${accent}" stroke-width="19"/>
    <path d="M-691 23H-510M-494 23H-160M-356 114H-154" stroke="#8396a4" stroke-width="6"/>
    <path d="M-280 0H280V105A280 115 0 0 1 -280 105Z" fill="#29343e" stroke="#667987" stroke-width="5"/>
    <path d="${ribs}" stroke="#12191f" stroke-width="8"/>
    <ellipse rx="280" ry="115" fill="#3b4750" stroke="#9cabb5" stroke-width="6"/>
    <ellipse rx="245" ry="98" fill="#171f26" stroke="${accent}" stroke-width="7"/>
    <g transform="translate(-125 -79) scale(15.625 9.875)">${crest}</g>
  </g>`;
}
