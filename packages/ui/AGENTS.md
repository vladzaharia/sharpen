# SharpenUI

Find a component in the directory or the package’s `llms.txt`. Open Source or API under any of its examples for the exact typed source, props, hooks and related types. The setup page includes the dependency entry for this archive. Hockey groups the controls that depend on the sport.

## Start a page

- For a new Vite app, use the starter ZIP. It includes the package archive, a `package.json` file and all typed examples in `examples/`.
- For an existing app, install the `@sharpen/ui` archive with matching React 19 and React DOM 19 peers. Keep one React instance.
- If an example imports `lucide-react`, declare it as a direct dependency of your app.
- The `BagLabel.tsx` example uses `uqr` 0.1.3 to encode its value. `QRCode` takes a boolean matrix from your encoder.
- Import components and types from `@sharpen/ui` and load `@sharpen/ui/styles.css` once. Preserve the stylesheet’s relative font URLs.
- Set `data-sharpen-ui` on the document’s root element. Use one React root and one `ComponentProvider` per page. Multiple providers duplicate notifications.
- To render in another part of the page, use `createPortal` from `react-dom` inside the provider.
- Choose a volume and set it as `data-volume` on the root: `loud` for what a player does, `working` where hands are busy, `calm` for administration and settings. A part inside another volume may only be quieter. Never restyle a part to get another volume.
- Use one `Frame` per app page with a labelled `AppNav`. Give the current link `aria-current="page"` and keep the skip link’s target in the page.
- Open a place with a `Band` and put its `Group`s on a `Page`. A list, a table or settings takes a low band. Keep one `h1` and do not skip heading levels.
- A `Group` is a heading and its content without a box. Do not put a border round a single row.
- Take color from a paint, a tone or the volume, never from a hex value. Pass a team’s hex to `paintProps`; neighboring fields never share a paint.
- Give every part a sign or a word, not both twice. A sign beside its words is decorative.

## Compose controls

- Use the public exports and their TypeScript declarations. Keep shared behavior in the component. Keep network requests and application state in the caller.
- Give each action a clear label. Supply `label` to `IconButton` and mark its icon decorative. Keep the action’s name while it is disabled.
- Use `Form` with a `Field` around each native control. Use `Options` for a native select and `SelectField` for custom option content. Keep the last confirmed value of a `Choice` separate from a pending one. Give a control that cannot be used now its reason in `blocked`.
- `Empty` is one line that states the fact, with an action the reader can take.
- `Pending` is for a first load only: a running line at the place of the first row. A page without a heading yet takes `page` and `name`, the name of the place, and stands where its poster or heading will. It never promises rows, holds the page back or covers content that is already shown.
- `Failure` stands above the content and never replaces it. Pass `since` when the content is older and `retry` to read again. Only when nothing of a page could be read, pass `poster` (with one drawing as `art`).
- A refused save of a form or sheet shows in its foot as `Refusal`; a banner is for writes without a form.
- Show failures with a recovery action. Reuse a toast scope for a request and its retry. Preserve focus on dismissal and put the safe action first in destructive confirmations.
- Keep jersey numbers as strings so `0` and `00` stay distinct. Pass a six-digit hex color to `palette` and apply the whole returned set of properties to the document root so portalled overlays inherit the same palette.
- Attach `useChangeMotion` to the changed detail. Keep controls stationary and respect reduced motion and forced colors.

## Verify changes

- For every public API change, update the group’s exports, type guidance, typed example and browser checks together. Give each exported value one API entry. Use the packed module and stylesheet in the guide.
- Exercise the guide itself with the keyboard and pointer. Verify validation, pending, disabled, cancellation, failure, retry, success and focus return where applicable.
- Inspect phone, tablet and desktop layouts, including 320 CSS pixels and doubled text. Check contrast for light and dark accents. Keep source, links and downloads readable with scripting disabled.
