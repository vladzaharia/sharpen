// The still picture of each error scene, drawn in by the server and the web app so it shows without script.
// public/scenes.js moves the parts it finds by their data-p, data-l, data-o and data-t names.
import type { SceneName } from "./copy.ts";

export const SCENE_ART: Record<SceneName, string> = {
  missing: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<defs><pattern id="er-mesh" width="16" height="16" patternUnits="userSpaceOnUse"><path class="meshline" d="M0 8 8 0 16 8 8 16Z"/></pattern></defs>
<g data-p="board" data-o="322 0">
<path class="k" d="M318 -215h8V0h-8z"/>
<rect class="k" x="262" y="-272" width="120" height="70" rx="7"/>
<text class="cap" x="272" y="-247">Shots</text><text class="cap" x="272" y="-217">Goals</text>
<g data-p="tick" data-o="352 -252"><text class="num" x="372" y="-243" text-anchor="end" data-t="shots">1</text></g>
<text class="num" x="372" y="-212" text-anchor="end">0</text>
</g>
<g data-p="net" data-o="280 0">
<path class="mesh-bg" d="M178 -22V-140L292 -140 330 -22ZM222 0V-118H288Q318 -112 352 0Z"/>
<path class="post-w" d="M178 -22V-140L222 -118V0"/>
<g data-p="cloth" data-o="222 -60"><path class="mesh" d="M178 -140H262L290 -118H222Z"/><path class="mesh" d="M222 -118H290Q322 -108 352 -3H222Z"/></g>
<path class="post" d="M178 -22V-140L222 -118V0"/><path class="post" d="M222 -3H350" stroke-width="7"/>
<path class="day day-holidays s" d="M170 -143q-1 -9 9 -10 9 -8 20 -3 8 -6 18 -1l12 24h54q11 0 11 9 0 6 -7 6 -4 0 -5 4 -2 6 -6 0 -2 -4 -6 -3h-28q-3 0 -4 5 -2 5 -5 0 -1 -5 -5 -5h-10q-7 0 -11 -6l-9 -8q-3 5 -6 1l-6 -6q-3 -4 -7 -3 -8 1 -9 -4z"/>
</g>
<g data-p="old" data-o="0 -7.5" class="off"><rect class="k" x="-22" y="-15" width="44" height="15" rx="5"/><path class="lg" d="M-13 -10v5M-4.500 -10v5M4.500 -10v5M13 -10v5"/></g>
<g data-p="stick" data-o="42 -236">
<path class="k" d="M37 -236h11V-24q0 7 8 8l38 4q8 1 8 7v5H44q-7 0-7-8z"/>
<path class="s" d="M37 -236h11v44h-11z"/><path class="s" d="M62 -14.500l7 .8V0h-7zM76 -13l7 .8V0h-7z"/>
</g>
<g data-p="puck" data-o="0 -7.5"><rect class="k" x="-22" y="-15" width="44" height="15" rx="5"/><path class="lg" d="M-13 -10v5M-4.500 -10v5M4.500 -10v5M13 -10v5"/><g class="day day-halloween"><path fill="#0d1113" d="M-3 -14q-1 -7 5 -9l3 3q-4 1 -3 6z"/><rect fill="#ff8a1f" x="-22" y="-15" width="44" height="15" rx="6"/><path fill="none" stroke="#a34a00" stroke-width="2" d="M-11 -14q-4 6.500 0 13M0 -15v15M11 -14q4 6.500 0 13"/></g></g>
<g data-p="ping" data-o="0 0" class="off"><path class="ln" d="M-14 -22-24 -38M-26 -4-46 -8M-20 16-34 28"/></g>
</svg>`,
  broke: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="puck" data-o="0 -7.5" transform="translate(330 0)"><rect class="k" x="-26" y="-18" width="52" height="18" rx="6"/><path class="lg" d="M-16 -12v6M-5 -12v6M5 -12v6M16 -12v6"/></g>
<g data-p="low" data-o="196 -150">
<path class="k" d="M183 -146l9 -12 4 9 5 -13 4 14 26 122q2 8 10 8l58 4q9 1 9 8v6h-88q-8 0 -10 -8z"/>
<path class="s" d="M250 -16.500l9 .7V0h-9zM268 -15.200l9 .7V0h-9z"/>
<g data-p="b0" class="off"><path class="s" d="M186 -150l18 -4 3 12 -18 4z"/></g>
</g>
<g data-p="up" data-o="150 -350">
<path class="k" d="M143 -350h16l43 192 -6 13 -4 -9 -5 12 -5 -9z"/><path class="s" d="M143 -350h16l12 54 -16 4z"/><g data-p="whole" class="off"><path class="k2" d="M177 -178H197.300L208.300 -130H186.500z"/></g>
</g>
<g data-p="tape" data-o="196 -150">
<g data-p="t0" class="off"><path class="s" d="M176 -178l22 -6 3 14 -22 6z"/></g><g data-p="t1" class="off"><path class="s" d="M179 -163l23 -6 3 14 -23 6z"/></g>
<g data-p="t2" class="off"><path class="s" d="M182 -148l24 -6 3 14 -24 6z"/></g><g data-p="t3" class="off"><path class="s" d="M186 -133l23 -6 3 14 -23 6z"/></g>
<g data-p="t4" class="off"><path class="s" d="M174 -170l28 14 -4 9 -28 -15z"/></g><g data-p="t5" class="off"><path class="s" d="M210 -161l-28 24 6 8 28 -24z"/></g>
<g data-p="lines" class="off"><path class="lg" d="M179 -164l22 -6M182 -149l23 -6M186 -134l23 -6"/></g>
</g>
<g data-p="pull" class="off"><path class="ln" data-l="pull" d="M0 0"/></g>
<g data-p="roll" data-o="0 0" class="off"><circle class="k" r="24"/><circle class="s" r="20"/><circle class="k2" r="10"/><path class="lg" d="M-15 0A15 15 0 0 1 0 -15"/></g>
<g data-p="bits"></g>
</svg>`,

  unread: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="helmet" data-o="236 0">
<g data-p="strap" data-o="218 -28"><path class="lk w12" d="M218 -28Q196 -2 164 -10"/><path class="ln" d="M218 -28Q196 -2 164 -10"/><path class="k" d="M170 -18l-20 -4q-8 6 -2 14l18 4z"/></g>
<path class="k" d="M102 -110Q100 -166 144 -198 184 -226 234 -222 294 -218 324 -174 346 -140 340 -92 336 -60 320 -34H272Q268 -72 240 -80 214 -84 202 -62L194 -88Q150 -98 112 -96 102 -98 102 -110z"/>
<path class="k" d="M202 -68Q190 0 232 0 274 0 274 -42L258 -46Q256 -16 234 -16 212 -18 220 -62z"/>
<path class="f" d="M146 -172l34 -22 6 9 -34 22zM238 -204l40 8 -2 11 -40 -8zM296 -182l18 28 -9 6 -18 -28zM230 -176l46 10 -2 11 -46 -10z"/>
<path class="lg" d="M206 -221Q224 -160 200 -92M114 -112Q160 -117 196 -103M325 -70L280 -62"/>
<circle class="s" cx="122" cy="-123" r="5"/><circle class="s" cx="193" cy="-113" r="5"/>
</g>
<g data-p="bits"></g>
<g data-p="screw0" data-o="0 0" class="off"><path class="k" d="M-12 -7h7v14h-7zM-5 -3h18v6h-18z"/></g>
<g data-p="screw1" data-o="0 0" class="off"><path class="k" d="M-12 -7h7v14h-7zM-5 -3h18v6h-18z"/></g>
<g data-p="cage" data-o="126 -54"><g transform="translate(112 -108)"><path class="lk w14" d="M0 0C-38 6 -58 34 -58 62 -58 90 -42 106 -10 108L46 98Q74 70 86 14 44 2 0 0zM-26 10Q-30 58 -30 101M6 1Q12 56 8 105M36 5Q46 54 36 100M-50 32Q10 18 82 34M-58 62Q4 50 74 62M-50 88Q6 78 58 85"/><path class="ln w5" d="M-26 10Q-30 58 -30 101M6 1Q12 56 8 105M36 5Q46 54 36 100M-50 32Q10 18 82 34M-58 62Q4 50 74 62M-50 88Q6 78 58 85"/><path class="ln w7" d="M0 0C-38 6 -58 34 -58 62 -58 90 -42 106 -10 108L46 98Q74 70 86 14 44 2 0 0z"/></g></g>
</svg>`,
  down: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<path class="water" data-l="wet" d="M-60 0H40V6H-60z"/><path class="shine" data-l="wet2" d="M-40 1.500H10V3.500H-40z"/>
<g data-p="puffs"></g>
<g data-p="zam" data-o="0 0" transform="translate(196 0)">
<g data-p="sled" data-o="-88 -20"><path class="k" d="M-150 -22q0 -10 10 -10h44v32h-48q-6 0 -6 -6z"/><path class="g" d="M-146 -8h48v8h-48z"/><path class="lk" d="M-96 -26l26 -18"/></g>
<g data-p="body" data-o="0 -24">
<path class="lk" d="M-50 -92V-128"/><path class="k" d="M-78 -92v-34q0 -8 8 -8h6q7 0 7 7v22h22v15z"/>
<path class="k" d="M-104 -30V-84q0 -8 8 -8H-14V-134q0 -10 10 -10H88q8 0 11 8l19 52q2 5 2 10v44q0 8 -8 8H-96q-8 0 -8 -8z"/>
<path class="a" d="M-104 -58H120v14H-104z"/>
<path class="lk" d="M-14 -92l-14 -22"/><g data-p="wheel" data-o="-30 -118"><ellipse cx="-30" cy="-118" rx="5" ry="17" transform="rotate(-32 -30 -118)" fill="none" stroke="#000" stroke-width="6"/></g>
<g transform="translate(18 -124) scale(3.700)"><path class="s" d="M3.900 0H15V3H1.500ZM0 4H4L7 7H0ZM15 11H11L8 8H15Z"/><path class="a" d="M11 15H0V12H14Z"/></g>
<g data-p="hood" data-o="-12 -144"><path class="k" d="M-14 -156q0 -6 6 -6H88q7 0 8 6l1 10H-14z"/></g>
<path class="k" d="M100 -84V-178q0 -5 5 -5h5q5 0 5 5v94z"/>
<g data-p="lamp"><path class="amber" d="M104 -78h16v16h-16z"/></g><path class="lk w4" d="M104 -78h16v16h-16z"/>
</g>
<g data-p="w1" data-o="-62 -25"><circle class="k" cx="-62" cy="-25" r="25"/><circle class="st" cx="-62" cy="-25" r="11"/><path class="lk w4" d="M-62 -36V-14M-73 -25h22"/></g>
<g data-p="w2" data-o="72 -25"><circle class="k" cx="72" cy="-25" r="25"/><circle class="st" cx="72" cy="-25" r="11"/><path class="lk w4" d="M72 -36V-14M61 -25h22"/></g>
</g>
<g data-p="nut" data-o="0 0" class="off"><path class="k" d="M-11 -6 0 -12 11 -6V6L0 12 -11 6Z"/><circle class="st" r="5"/></g>
</svg>`,
  update: `<svg class="er__sheet" width="390" height="330" aria-hidden="true"><g data-p="old"></g><path data-l="clean" fill="none" d="M0 0"/><path data-l="gloss" fill="none" d="M0 0"/>
<g data-p="spot" class="off"><g fill="none" stroke="#000" stroke-opacity=".2" stroke-width="7"><circle r="104"/><path d="M-150 -26H-124M-150 26H-124M150 -26H124M150 26H124M-60 -40V-20H-86M-60 40V20H-86M60 -40V-20H86M60 40V20H86"/></g><circle r="18" fill="#000" fill-opacity=".2"/></g>
<g data-p="first" class="off"><circle class="k" r="34"/><circle r="25" fill="none" stroke="#5d676d" stroke-width="2.500"/><g transform="translate(-15 -15) scale(2)"><path class="s" d="M3.900 0H15V3H1.500ZM0 4H4L7 7H0ZM15 11H11L8 8H15Z"/><path fill="#c9fa3d" d="M11 15H0V12H14Z"/></g></g>
<g data-p="top" data-o="0 0" class="off">
<path class="water" d="M-128 -76h34v152h-34z" opacity=".75"/>
<path class="k" d="M-104 -84h26v168h-26z"/><path class="g" d="M-98 -78h10v156h-10z"/>
<path class="k" d="M-66 -66h20v28h-20zM-66 38h20v28h-20zM48 -66h30v28h-30zM48 38h30v28h-30z"/>
<path class="k" d="M-80 -50H84q26 4 26 20V30q0 16 -26 20H-80q-8 0 -8 -8V-42q0 -8 8 -8z"/>
<path class="a" d="M-88 -9H-6V9H-88z"/><path class="k" d="M-6 -44H78q16 4 16 16V28q0 12 -16 16H-6z"/>
<path class="s" d="M4 -34H74q10 3 10 10V24q0 7 -10 10H4z"/>
<g data-p="snow"><path class="st" d="M14 -22q12 -8 24 2 14 -10 26 2 8 12 -4 22 6 16 -14 18 -20 6 -30 -8 -14 -4 -8 -16 -6 -14 6 -20z"/></g>
<circle class="k" cx="-46" cy="0" r="17"/><g data-p="steer" data-o="-22 0"><circle cx="-22" cy="0" r="12" fill="none" stroke="#f3f7f8" stroke-width="4"/><path class="ln w3" d="M-22 -12V12"/></g>
<path class="amber" d="M104 -38h10v14h-10zM104 24h10v14h-10z"/>
</g>
</svg>`,
  offline: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="lights"></g>
<g data-p="hang" data-o="195 -760">
<path class="cable" d="M92 -230V-2600M298 -230V-2600"/>
<g data-p="box" data-o="195 -236">
<path class="k" d="M80 -254h24v24h-24zM286 -254h24v24h-24z"/>
<rect class="k" x="18" y="-236" width="354" height="142" rx="12"/>
<path class="g" d="M18 -224q0 -12 12 -12h330q12 0 12 12v6h-354z"/>
<g data-p="word"></g>
<g data-p="bulbs"></g>
<g data-p="wire" data-o="340 -94"><path class="lk w7" d="M340 -94v34"/><path class="ln w3" d="M340 -94v34"/><circle class="k" cx="340" cy="-48" r="12"/><g data-p="dangle"><circle class="a" cx="340" cy="-48" r="8"/></g></g>
</g>
</g>
<g data-p="fall"></g>
</svg>`,
  denied: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<path fill="#04182e" d="M214 -236h116V0H214z"/><path class="g" d="M222 -46h100v12H222zM236 -34h10V0h-10zM298 -34h10V0h-10z"/>
<g data-p="wall" data-o="195 0">
<path class="glass" d="M-4000 -236H206V-92H-4000zM338 -236H4400V-92H338z"/><path class="shine" d="M34 -222h22l-54 116h-22zM68 -222h9l-54 116h-9zM372 -222h16l-40 84v-34z" opacity=".55"/>
<path class="k" d="M-4000 -100H206V0H-4000zM338 -100H4400V0H338z"/>
<path class="amber" d="M-4000 -20H206V0H-4000zM338 -20H4400V0H338z"/><path class="s" d="M-4000 -100H206v10H-4000zM338 -100H4400v10H338z"/>
<path class="k" d="M198 -250h12V0h-12zM334 -250h12V0h-12zM-10 -240h8v140h-8z"/><path class="k" d="M198 -250H346v14H198z"/>
</g>
<g data-p="leaf" data-o="334 0">
<path class="glass" d="M212 -234h120v136H212z"/><path class="shine" d="M262 -226h22l-46 116h-22zM296 -226h8l-46 116h-8z" opacity=".6"/>
<path class="k" d="M212 -100H332V0H212z"/><path class="amber" d="M212 -20H332V0H212z"/><path class="s" d="M212 -100H332v10H212z"/>
<g data-p="bang" data-o="272 -55" class="off"><path class="ln" d="M240 -72l8 10M236 -52h12M240 -34l8 -9"/></g>
</g>
<g data-p="latch" data-o="204 -66"><path class="k" d="M198 -72h46q5 0 5 6t-5 6h-46z"/><circle class="s" cx="204" cy="-66" r="4"/></g>
<g data-p="puck" data-o="0 -7.5" transform="translate(120 0)"><rect class="k" x="-26" y="-18" width="52" height="18" rx="6"/><path class="lg" d="M-16 -12v6M-5 -12v6M5 -12v6M16 -12v6"/></g>
</svg>`,
  limited: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="heap"></g>
<g data-p="flown"></g>
<g data-p="tower"></g>
<g data-p="rod" data-o="0 0"><path class="k" d="M20 -22H156v8H20z"/><path class="k" d="M156 -30h18v24h-18z"/><path class="a" d="M164 -30h10v24h-10z"/></g>
<g data-p="spring" data-o="150 0"><path class="ln w9" d="M118 -8l6 -22 6 22 6 -22 6 22 6 -22 6 22"/><path class="lk w4" d="M118 -8l6 -22 6 22 6 -22 6 22 6 -22 6 22"/></g>
<g data-p="box" data-o="60 0">
<path class="k" d="M28 -118q0 -8 8 -8H112q8 0 8 8V0H28z"/><path class="g" d="M28 -14H120V0H28z"/>
<path fill="#15191b" d="M34 -114H114v42H34z"/><text class="num" x="74" y="-83" text-anchor="middle" data-t="clock">0:24</text>
<g data-p="crank" data-o="74 -38"><circle class="st" cx="74" cy="-38" r="13"/><path class="lk w7" d="M74 -38v-16"/><circle class="a" cx="74" cy="-55" r="6"/></g>
</g>
</svg>`,
  expired: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="beams" data-o="172 -214"><g data-p="b1" data-o="172 -214"><path class="beam" d="M172 -214 9452 -3674V3526Z"/></g><g data-p="b2" data-o="172 -214"><path class="beam" d="M172 -214 -9548 -3674V3526Z"/></g></g>
<g data-p="rig" data-o="172 0">
<g data-p="legs" data-o="172 0"><path class="k" d="M96 -56h14L98 0H82zM234 -56h14L262 0h-16z"/></g>
<g data-p="case" data-o="172 -44">
<path class="k" d="M138 -186h68v16h-68z"/>
<path class="k" d="M142 -186V-220q0 -32 30 -32t30 32v34z"/><path class="red" d="M148 -186V-220q0 -26 24 -26t24 26v34z"/>
<g data-p="mirror" data-o="172 -214"><path fill="#ffd9d2" d="M160 -232h24v38h-24z"/></g><path class="shine" d="M154 -222q2 -14 11 -17l2 5q-6 3 -7 13z" opacity=".8"/>
<rect class="k" x="78" y="-170" width="188" height="122" rx="10"/><path fill="#15191b" d="M94 -154H250v72H94z"/>
<text class="num num--big" x="172" y="-97" text-anchor="middle" data-t="clock">0:00</text>
<path class="amber" d="M94 -72H250v10H94z"/>
<g data-p="horn" data-o="266 -118">
<path class="k" d="M262 -128h22v20h-22z"/><g data-p="bell" data-o="284 -118"><path class="k" d="M284 -130q34 -2 58 -34h14v92h-14q-24 -32 -58 -34z"/><path class="a" d="M350 -164h9v92h-9z"/><path class="shine" d="M296 -127q24 -4 40 -22l-4 14q-14 14 -34 16z" opacity=".35"/></g>
</g>
</g>
</g>
<g data-p="r0" data-o="352 -118" class="off"><path class="ring" d="M372 -152q22 34 0 68"/></g><g data-p="r1" data-o="352 -118" class="off"><path class="ring" d="M372 -152q22 34 0 68"/></g><g data-p="r2" data-o="352 -118" class="off"><path class="ring" d="M372 -152q22 34 0 68"/></g>
<g data-p="puck" data-o="0 -7.5" class="off"><rect class="k" x="-22" y="-15" width="44" height="15" rx="5"/><path class="lg" d="M-13 -10v5M-4.500 -10v5M4.500 -10v5M13 -10v5"/></g>
</svg>`,
  old: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="spider" data-o="0 0" transform="translate(300 -196)"><path class="web" d="M0 -1200V0"/><path d="M-5 -4-17 -13-21 -4M-6 0-19 -3-22 8M-5 4-15 6-17 16M5 -4 17 -13 21 -4M6 0 19 -3 22 8M5 4 15 6 17 16" fill="none" stroke="#000" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/><ellipse cx="0" cy="3" rx="8" ry="10"/><circle cx="0" cy="-8" r="5"/></g>
<g data-p="ropes"></g>
<g data-p="rail"></g>
<g data-p="plinth">
<path class="k" d="M106 -72H284V-12H106z"/><path class="k" d="M94 -16H296V0H94zM92 -84H298V-68H92z"/><path class="lg w3" d="M110 -8H280M108 -76H282"/>
<g data-p="plq" data-o="195 -42"><rect class="s" x="146" y="-61" width="98" height="38" rx="3"/><path class="k2" d="M150 -57h4v4h-4zM236 -57h4v4h-4zM150 -31h4v4h-4zM236 -31h4v4h-4z"/>
<g data-p="year"><text x="195" y="-33" text-anchor="middle" class="year" data-t="year">1896</text></g>
<g data-p="mark" class="off"><g transform="translate(180 -57) scale(2)"><path class="k2" d="M3.900 0H15V3H1.500ZM0 4H4L7 7H0ZM15 11H11L8 8H15Z"/><path d="M11 15H0V12H14Z" fill="#5c8f00"/></g></g></g>
<g data-p="web2"><path class="web" d="M284 -68V-26M284 -68H322M284 -68L310 -34M284 -58Q292 -58 294 -68M284 -46Q300 -48 304 -68M284 -34Q306 -38 314 -68" transform="translate(4 0)"/></g>
</g>
<g data-p="gust"></g>
<g data-p="antique" data-o="0 0" transform="translate(195 -84)">
<path class="web" d="M-68 -150Q-90 -80 -98 0M-68 -150L-70 -30M-66 -92Q-78 -50 -98 0M-70 -124Q-74 -118 -79 -116M-70 -96Q-78 -88 -86 -82M-70 -64Q-82 -54 -92 -46M-70 -40Q-84 -28 -96 -16"/>
<path d="M-50 -30h13V-4h-13zM26 -30h13V-4H26z" class="k iron"/>
<path class="runner-w" d="M-74 -6H58Q92 -6 100 -30Q104 -56 86 -59Q71 -60 70 -47Q71 -37 81 -39"/><path class="runner" d="M-74 -6H58Q92 -6 100 -30Q104 -56 86 -59Q71 -60 70 -47Q71 -37 81 -39"/>
<g data-p="shaft" data-o="-38 -94">
<path class="k leather" d="M-61 -84L-69 -152Q-44 -146 -13 -160L-9 -88Q-36 -76 -61 -84z"/>
<path class="k2" d="M-65 -151Q-42 -137 -16 -157Q-42 -152 -65 -151z"/>
<path class="tongue" d="M-22 -158q10 -12 20 -6 4 10 -4 26l-14 -4z"/>
<path class="seam" d="M-60 -122q22 7 47 -4M-60 -104q22 9 49 -2"/>
<path class="lace" d="M-16 -146l-13 5M-15 -132l-13 5M-13 -118l-13 5M-12 -104l-13 5"/>
<g data-p="lace" data-o="-14 -140"><path class="lace" d="M-14 -140q14 2 14 14t10 18"/></g>
</g>
<path class="k leather" d="M-64 -42Q-70 -76 -62 -101Q-36 -91 -10 -105Q-4 -90 24 -86Q68 -78 66 -42z"/>
<path class="seam" d="M-60 -64q16 6 32 0M40 -78q-10 14 -6 36"/>
<path class="patch" d="M46 -72l16 6 -4 17 -17 -5z"/>
<path class="k wood" d="M-74 -44H66q14 0 21 -9l5 8q-5 18 -22 19H-66q-8 0 -8 -8z"/><path class="grain" d="M-62 -36H10M22 -36h34M-40 -31H40"/>
<path class="k2" d="M-14 -38L-19 -99L-3 -100L4 -38z"/><path d="M-15 -74h18v16h-18z" fill="none" stroke="#f3f7f8" stroke-width="3.500"/>
<g data-p="strap" data-o="34 -40"><path class="k2" d="M28 -36L22 -86L35 -84L43 -36z"/><path d="M23 -66h17v14h-17z" fill="none" stroke="#f3f7f8" stroke-width="3.500"/></g>
<g data-p="fluff"><path class="fluff" d="M-72 -150q2 -9 12 -8 6 -8 15 -3 9 -8 17 -2 10 -7 15 3 6 4 1 7 -28 10 -56 6 -5 1 -4 -3z"/><path class="fluff" d="M12 -86q4 -8 13 -5 8 -6 15 1 9 -1 12 7 6 1 6 7 -24 -8 -46 -10z"/></g>
</g>
<g data-p="heap"><path class="fluff" d="M98 -82q4 -9 14 -7 8 -7 17 0 8 -5 15 2 7 0 8 5zM262 -82q3 -7 10 -5 6 -4 11 1 7 0 9 4z"/></g>
<g data-p="fresh" data-o="0 0" class="off"><g transform="scale(.82)">
<path class="k edge" d="M-100 -17H96q10 1 8 9 -4 8 -18 8H-84q-14 0 -20 -10 -2 -6 4 -7z"/>
<path class="k" d="M-84 -46h48l10 22H28l10 -22H84l10 30H-92z"/>
<path class="k" d="M-88 -178q0 -8 8 -8l10 1 6 14 40 -4q7 0 8 7l6 58q2 9 12 12 30 8 62 14 38 8 36 40 0 4 -6 4H-84q-8 0 -8 -8 -6 -58 4 -130z"/>
<path class="edge" d="M-90 -62q-2 -9 -2 -18 90 14 186 14 5 6 6 14 -100 4 -190 -10z"/>
<path class="ln w4" d="M-34 -148l20 -5M-32 -130l20 -5M-28 -112l20 -7M-10 -100l14 -14M14 -92l10 -15"/></g></g>
<g data-p="stud" data-o="0 0" class="off"><path class="k" d="M-7 -7H7V7H-7z"/></g>
<g data-p="puffs"></g>
<g data-p="moth" data-o="0 0" class="off"><g data-p="wl" data-o="0 0"><path class="wing" d="M-1 -4Q-18 -26 -27 -16Q-28 -2 -1 2Q-20 4 -17 14Q-8 18 -1 6z"/><circle cx="-18" cy="-13" r="3"/></g><g data-p="wr" data-o="0 0"><path class="wing" d="M1 -4Q18 -26 27 -16Q28 -2 1 2Q20 4 17 14Q8 18 1 6z"/><circle cx="18" cy="-13" r="3"/></g><path d="M0 -10V12" stroke="#000" stroke-width="5" stroke-linecap="round"/><path d="M-1 -10q-3 -8 -8 -10M1 -10q3 -8 8 -10" fill="none" stroke="#000" stroke-width="2"/></g>
<g data-p="hit" data-o="0 0" class="off"><path class="ln w6" d="M-10 -24-18 -44M8 -26 14 -48M24 -12 44 -22M26 8 48 10M-26 -10-44 -18"/></g>
<g data-p="glint" data-o="0 0" class="off"><path class="shine" d="M0 -34Q4 -4 34 0 4 4 0 34 -4 4 -34 0 -4 -4 0 -34Z"/></g>
</svg>`,
  label: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="others"></g>
<g data-p="bag" data-o="195 0">
<g data-p="grip" data-o="195 -140"><path class="post-w" d="M128 -138C136 -196 254 -196 262 -138" stroke-width="22"/><path class="lk w12" d="M128 -138C136 -196 254 -196 262 -138"/></g>
<path class="k" d="M44 -10Q26 -66 52 -122q8 -18 32 -18H306q24 0 32 18 26 56 8 112 -2 10 -14 10H58q-12 0 -14 -10z"/>
<path class="a" d="M82 -140h20V0H82zM288 -140h20V0h-20z"/><path class="ln w4" d="M112 -122H278" stroke-dasharray="5 7"/>
<path fill="none" stroke="#5d6a72" stroke-width="3" stroke-dasharray="7 7" d="M150 -109h90v90h-90z"/>
</g>
<g data-p="dust" data-o="195 -64" class="off"><path class="ln w6" d="M122 -118l-20 -14M268 -118l20 -14M116 -64H92M274 -64h24M126 -10l-18 10M264 -10l18 10"/></g>
<g data-p="tag" data-o="0 0" transform="translate(195 -64) rotate(-4)">
<clipPath data-clip><path data-l="cut" d="M-50 -50H50V50H-50z"/></clipPath>
<path data-l="front" fill="#fff" stroke="#000" stroke-width="2.500" stroke-linejoin="round" d="M-50 -50H50V50H-50z"/>
<g data-face>
<path fill="#000" fill-rule="evenodd" d="M-40 -40h26v26h-26zM-34 -34v14h14v-14zM14 -40h26v26H14zM20 -34v14h14v-14zM-40 14h26v26h-26zM-34 20v14h14V20zM-6 -40h6v12h-6zM2 -28h6v12H2zM-8 -20h6v12h-6zM-40 -8h12v6h-12zM-22 -6h6v12h-6zM-8 -2h12v6H-8zM10 -8h12v6H10zM28 -6h12v6H28zM-6 10h6v18h-6zM4 14h12v6H4zM20 8h6v12h-6zM30 12h10v6H30zM8 26h6v14H8zM18 26h12v6H18zM34 24h6v16h-6zM20 36h8v4h-8zM-6 34h8v6h-8z"/>
</g>
<path data-l="flap" fill="#c4d0d6" stroke="#000" stroke-width="2.500" stroke-linejoin="round" d="M0 0"/>
</g>
</svg>`,
  again: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="lock" data-o="140 0">
<g data-p="shackle"><path class="post-w" style="stroke-width:44" d="M88 -118V-172L116 -202H164L192 -172V-118"/><path class="lk" style="stroke-width:26" d="M88 -118V-172L116 -202H164L192 -172V-118"/></g>
<path class="k" d="M48 -112L70 -134H232V-22L210 0H48z"/>
<path class="a" d="M140 -98L160 -88V-70L149 -58L156 -30H124L131 -58L120 -70V-88z"/>
<path class="ln w4" d="M62 -104L76 -118H112" opacity=".55"/>
</g>
<g data-p="snap" data-o="140 -210" class="off"><path class="lk" d="M96 -226L80 -240M140 -236V-256M184 -226L200 -240"/></g>
<g data-p="key" data-o="0 0">
<path fill="none" stroke="#f3f7f8" stroke-width="30" stroke-linejoin="round" d="M16 0H82M16 0V14M38 0V14"/><circle cx="104" cy="0" r="22" fill="none" stroke="#f3f7f8" stroke-width="30"/>
<path fill="none" stroke="#000" stroke-width="13" d="M9 0H84M16 0V20M38 0V20"/><circle cx="104" cy="0" r="22" fill="none" stroke="#000" stroke-width="13"/>
</g>
</svg>`,
  link: `<svg viewBox="0 -330 390 330" width="390" height="330" aria-hidden="true">
<g data-p="mine" data-o="4 0"><path class="k" d="M4 -100L26 -122H126V-22L104 0H4z"/>
<g transform="translate(24 -102) scale(5.400)"><path fill="#f3f7f8" d="M3.900 0H15V3H1.500ZM0 4H4L7 7H0ZM15 11H11L8 8H15Z"/><path fill="#c9fa3d" d="M11 15H0V12H14Z"/></g>
<path class="ln w4" d="M14 -92L30 -110H46" opacity=".55"/></g>
<g data-p="other" data-o="312 0"><path class="k" d="M190 -122H290L312 -100V0H212L190 -22z"/>
<g fill="none" stroke="#f3f7f8" stroke-width="12"><circle cx="234" cy="-76" r="17"/><path d="M246 -64L284 -26M264 -46L277 -59M277 -33L290 -46"/></g>
<path class="lk w5" data-l="end" d="M0 0"/></g>
<path class="lk w5" data-l="thread" d="M0 0"/>
<g data-p="needle" data-o="0 0" class="off"><path fill="#f3f7f8" stroke="#000" stroke-width="3" stroke-linejoin="round" d="M-6 -5H14L44 0L14 5H-6z"/></g>
<g data-p="snap" data-o="0 0" class="off"><path class="lk" d="M-16 -18L-26 -34M0 -22V-42M16 -18L26 -34M-16 18L-26 34M0 22V42M16 18L26 34"/></g>
</svg>`,
};
