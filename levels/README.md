# Level files

One level is one `levels/<name>.json`. Metres; x is width, y is up, z is depth; the middle of the ground is `[0, 0, 0]`.
`npm run check` names the line and the reason of anything wrong. Unknown fields are refused, so a typo is never silent.

| Field | What |
|---|---|
| `bounds` (required) | `{"width", "depth", "height"}`: drives the camera, shadows and ground |
| `name`, `ground.color`, `sky.color` | colors are `"#rrggbb"` |
| `light` | `"day"` (default) or `"night"`: dark, and shapes with a `glow` light what is near them |
| `viewpoints` | list of `{"id", "label", "position", "target"}`: the "Go to…" list on the page |
| `objects` | list, below |

Every object: `id` (required, never reused or changed), `label`, `position` (required: middle of its footprint, at its
lowest point), `rotation` (degrees around up, or `[x, y, z]`), and exactly one of:

- `"asset": "<id in assets/catalogue.json>"`, with an optional `size` that stretches it; without it, its real size.
- `"shape"` with `"size": [width, height, depth]` and an optional `color` and `glow` (shown at full brightness; the number is
  how many metres its light reaches at night, 0 for none):
  `box` (`"windows": true` covers its sides with windows), `ball`, `ring` (stands up, you go through it along x), `floor`, `column` (round), `ramp` and `stairs` (rise toward -z; `steps` optional), `roof` (ridge along x),
  `wall` (width is its length; `openings`: `[{"at": metres from its left end, "width", "height", "sill"}]`).
- `strip`, a shape with no `size`: follows `points` (`[x, z]` or `[x, y, z]`, metres from `position`, which is the middle of its
  footprint) with a `width` and `height`; `closed` joins its ends; `colors` with `dash` alternates colors every `dash` metres.
  Roads, kerbs, barriers, cables.

An asset that is missing, loading or failed shows as a labelled box of its size.

## Notes

Notes are not in the level file: `notes/<level>.json` holds `next` (the next number) and `notes`, each with `number`, `kind`,
its place, `comments` (`by`: `user` is the person at the page; `at`; `text`) and `done` when done. The place is
`points` (`[x, z]`) and `y` for an `area`, `object` (id) and the `position` where it was noted for an `object`, `position`
for a `spot`. Answer with `npm run notes`, not by hand.
