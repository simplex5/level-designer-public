# Level files

One level is one `levels/<name>.json`. Metres; x is width, y is up, z is depth; the middle of the ground is `[0, 0, 0]`.
`npm run check` names the line and the reason of anything wrong. Unknown fields are refused, so a typo is never silent.

| Field | What |
|---|---|
| `bounds` (required) | `{"width", "depth", "height"}`: drives the camera, shadows and ground |
| `floors`, `roof` | `floors`: list of `{"id", "height", "objects"}`, lowest first; one of them has a `"start"`. What is on a floor is listed in it, what is on the top one in `roof`. See Floors |
| `name`, `ground.color`, `sky.color` | colors are `"#rrggbb"` |
| `light` | `"day"` (default) or `"night"`: dark, and shapes with a `glow` light what is near them |
| `viewpoints` | list of `{"id", "label", "position", "target"}`: the "Go to…" list on the page |
| `ground.heights` | hills: rows of heights in metres, spread evenly over the bounds; the first row is the back edge (-z), the first number of a row the left edge (-x). Without it the ground is flat at 0. The sides are drawn down to 0 |
| `ground.paint` | `{"colors": [...], "rows": ["0012", ...]}`: a color for each height, one digit each (an index into `colors`, at most 10). Needs `heights`; `ground.color` is then the color of the sides |
| `objects` | list, below; in a level with floors, only what is in no floor |

Every object: `id` (required, never reused or changed), `label`, `position` (required: middle of its footprint, at its
lowest point), `rotation` (degrees around up, or `[x, y, z]`), and exactly one of:

- `"asset": "<id in assets/catalogue.json>"`, with an optional `size` that stretches it (without it, its real size) and an
  optional `color` for all of it (textures are kept and take on the color).
- `"shape"` with `"size": [width, height, depth]` and an optional `color` and `glow` (shown at full brightness; the number is
  how many metres its light reaches at night, 0 for none):
  `box` (`"windows": true` covers its sides with windows), `ball`, `ring` (stands up, you go through it along x), `floor`, `column` (round), `ramp` and `stairs` (rise toward -z; `steps` optional), `roof` (ridge along x),
  `wall` (width is its length; `openings`: `[{"at": metres from its left end, "width", "height", "sill"}]`).
- `strip`, a shape with no `size`: follows `points` (`[x, z]` or `[x, y, z]`, metres from `position`, which is the middle of its
  footprint) with a `width` and `height`; `closed` joins its ends; `colors` with `dash` alternates colors every `dash` metres.
  Roads, kerbs, barriers, cables.

An asset that is missing, loading or failed shows as a labelled box of its size.

## Floors

The page numbers floors from the lowest (Floor 1, 2, 3; they have no names) and shows one at a time: the floors above it
are not drawn, and what reaches higher (a column, stairs, a hill) is cut at its ceiling. A level without `floors` has none;
they are never guessed from heights.

```json
"floors": [
  {"id": "a", "start": 0, "height": 3.2, "objects": [{"id": "slab-1", "shape": "floor", "position": [0, 0, 0], "size": [14, 0.2, 10]}]},
  {"id": "b", "height": 3.2, "objects": []}
],
"roof": []
```

- Floors stand on each other, lowest first, each `height` metres high. Exactly one has a `start`, the height it starts
  at: give it to the floor on the ground (`"start": 0`). That floor stays where it is whatever is done to the others:
  one put in under it goes down into the ground, the ones over it go up. The top must stay within `bounds.height`.
- What is on a floor is listed in that floor's `objects`, and the height in its `position` is measured from the floor's
  start: `[0, 0.2, 0]` stands 0.2 m above it. So it goes with its floor: make a floor taller or lower, put one in, take
  one out or move one in the list, and everything on the floors above moves with them; no object has to be changed.
- An object must stand in the floor that lists it: from 0 up to, not at, its height. Otherwise the check refuses the
  level and names the object (a floor made lower than a shelf hangs, a table left in the floor under its own).
- A height in `size` may be `["a", 0]` instead of a number: the shape then ends at the ceiling of floor `a`, or that
  many metres above it (`["a", 0.2]`), and grows when a floor is made taller. Use it for what fills a floor: a wall
  (`["<the floor it is in>", 0]`), stairs (`0.2`: the top of the next slab), a column or an outer wall through several
  floors (the id of the last one it reaches). A plain number never changes: `npm run check` names what is then higher than its
  floor.
- A floor starts at the underside of its slab: put the slab at height `0` in it and the rest on top of the slab. A
  stairwell is a gap between `floor` pieces.
- `id` is permanent, like an object's: kept whatever is done to the floors, never used again for another. Notes find
  their floor by it. It is never shown, so use a letter and not a number or a name.
- The person at the page can add a floor there ("Floors", then "Add floor"), take the top one out, or all of them. The
  page then saves the level file, so read it again before you edit it: what you read before may be older than the file.
  Nothing is typed there: a new floor always goes on top of the highest thing in the level (objects, the roof list, hills),
  so it is never inside what is there, and nothing is moved. In a level without floors, all there is becomes floor 1
  (`"start": 0`, as high as the highest thing) and its objects stay in the level's own `objects`: that is as intended,
  leave them there. With floors, a top floor that something on it has outgrown is made to reach it; when a `roof` list or a
  height naming that floor forbids that, what is above becomes a floor of its own and holds the `roof` list as written.
  The new floor is 3 m high with nothing on it: when you list objects in it, set its `height` to reach the top of the
  highest of them. Floors in between, floors below and other heights are yours to write in the file when asked for.
- `roof`, beside `floors`, lists what stands on the top floor, measured from its ceiling. It is no floor: it has no
  number and shows only with all floors.
- The level's own `objects` are in no floor: the land outside and what stands on it. Their height is measured from 0,
  they stay where they are when a floor changes, and each is shown with the floor its lowest point is in. Nothing of
  a building whose floors list their objects belongs there, or it is left behind when its floor moves: `npm run check`
  names what is in no floor then. A level that got its floors on the page has everything there, which is as intended.
- Below the ground, floors start under 0 (put them before the one with the `start`). The ground is never drawn over
  the floor in focus: a flat one is hidden, hills are cut at that floor's ceiling.
- At night a lamp (`glow`) listed in a floor lights that floor only.

## Notes

Notes are not in the level file: `notes/<level>.json` holds `next` (the next number) and `notes`, each with `number`, `kind`,
its place, `comments` (`by`: `user` is the person at the page; `at`; `text`) and `done` when done. The place is
`points` (`[x, z]`) and `y` for an `area`, `object` (id) and the `position` where it was noted for an `object`, `position`
for a `spot`. `floor` (when the level has floors) is the `id` of the floor it was made on and `up`, its height above that
floor's start: it goes along when the floor is moved. An object noted with all floors shown has none: it is about all of it. Answer with `npm run notes`, not by hand.
