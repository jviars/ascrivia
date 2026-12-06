# The pack format

Packs are made by Ascrivia's studio and reach writers through the **Stationer**, the catalogue in the account menu. Every pack is free for everyone in the circle. Writers can't import packs. This page is the studio's reference for the format.

A pack changes how Ascrivia looks, sounds, and feels while someone writes. A pack file can hold any of five kinds of item, at most one of each:

| Item | What it does |
| --- | --- |
| **Theme** | Colors for the signed-in app, plus an optional page texture and backdrop image. The setup and sign-in pages keep Ascrivia's own look. |
| **Companion** | A small animated friend in the corner that reacts to writing, grows with the writer's streak, and can say short lines. |
| **Atmosphere** | Weather and light on the desk around the page while writing: rain, snow, a fire's embers, fireflies, shafts of sun, rain on glass, lights going by, or falling leaves. |
| **Typing sounds** | A sound for each key pressed in the editor. |
| **Page font** | A typeface for the writing page. The page is set in Newsreader unless a writer has a pack with a font. |

A Stationer pack can also carry a **profile look** for the writer's profile, which the rest of the circle sees: its colors, banner art, an effect that plays over the banner, and an animated frame for their picture. Profile looks aren't in pack files (see [Profile looks](#profile-looks)).

Writers equip each item on its own, so one pack's theme can sit beside another pack's companion. A pack that has one item of each kind can also be put on all at once with **Use all**.

A pack is a zip file renamed to `.ascrivia-pack`. Every pack ships in [`public/packs`](../public/packs) and is drawn and synthesized by [`scripts/build-sample-packs.ts`](../scripts/build-sample-packs.ts), so there are no third-party assets to license.

### Every pack belongs together

A Stationer pack holds things that go together, never a grab bag.

- **Places** (Hearth, Greenhouse, Night Train, Maple Hollow) have one of every kind of item, all on one idea: a theme with paper texture, a companion with three growth stages and a sound for reaching a goal, an atmosphere, typing sounds, a page font from the ones that ship with the app, and a profile look. Hearth is fire: firelight and embers, a campfire, keys that snap like twigs, Merriweather, and a profile by a stone hearth with a ring of coals. Greenhouse is rain on glass: a seedling, drops beading and running, keys like water drops, Lora, and a profile seen through the panes with a vine around the picture. Night Train is travel after dark: a lantern that becomes a signal lamp, lights going by, a ticket punch, Courier Prime, and a profile with a train on a viaduct and a brass window frame. Maple Hollow is fall: a pixel black cat that grows from a kitten to a familiar on a pumpkin and purrs at a goal, falling leaves, keys that crunch like dry leaves, Literata, and a profile with maples at the edge of a wood and a ring of maple leaves. A new place gets the same six.
- **Collections** gather the rest by what they're for: House Themes (the colors Ascrivia comes in), Weather & Night (rain, snow and fireflies on the desk), and The Study (typing instruments and a sunbeam).

`npm run test:packs` checks that every place has all six.

## Adding a pack to the Stationer

1. Draw and record it in `scripts/build-sample-packs.ts`, with an `ascrivia.` id, and add its file to `BUILTIN_PACK_FILES` in [`lib/appearance/builtin-packs.ts`](../lib/appearance/builtin-packs.ts). Companions also get preview images in `public/packs/previews`.
2. List it in [`lib/appearance/stationer.ts`](../lib/appearance/stationer.ts): a name, a description, its colors, and its items. A Stationer pack can gather items from several pack files, the way House Themes does.
3. Run `npm run packs:build`, then `npm run test:packs`, which checks that every Stationer item matches its pack file and that everything Ascrivia ships is in exactly one Stationer pack.

## What a pack can and can't do

A pack is data. It can't run code. Ascrivia opens every pack with the same checks and refuses anything it doesn't understand, so a mistake in a pack can never touch anyone's writing.

- A pack holds one `manifest.json` plus the images, fonts, and sounds it names. Ascrivia ignores every other file.
- Colors must be hex values. CSS, HTML, SVG, and scripts are never read.
- Each file's type is identified from its contents, not its name, and must match how the manifest uses it.
- Packs can't load anything from the internet or read what someone writes. Companions learn only the signals listed below and the writer's streak.

## Layout

```
my-pack.ascrivia-pack   (a zip)
├── manifest.json        required, at the top level
├── art/
│   ├── sprite.png
│   └── paper.png
├── fonts/
│   └── page.woff2
└── sound/
    ├── rain.ogg
    └── key-1.wav
```

## manifest.json

```json
{
  "format": "ascrivia-pack",
  "schemaVersion": 1,
  "id": "yourname.cozy-cabin",
  "name": "Cozy Cabin",
  "version": "1.0.0",
  "author": { "name": "Your Name", "url": "https://example.com" },
  "description": "Snow outside, a kettle on, and a cat that naps when you stop typing.",
  "theme": {},
  "companion": {},
  "atmosphere": {},
  "typing": {},
  "font": {}
}
```

| Field | Rules |
| --- | --- |
| `format` | Always `"ascrivia-pack"`. |
| `schemaVersion` | Always `1` for now. Packs for a newer version are refused with a message asking the writer to update. |
| `id` | `creator.pack-name`: lowercase letters, numbers, and dashes, 64 characters at most. Keep it the same across versions: writers' settings store it. The studio's packs use `ascrivia.`, which is reserved for them. |
| `name` | Up to 48 characters. Items without their own `name` use this one. |
| `version` | `major.minor.patch`, like `1.2.0`. |
| `author.name` | Up to 64 characters. |
| `author.url` | Optional. Must start with `https://`. |
| `description` | Optional. Up to 280 characters. |
| Items | At least one of `theme`, `companion`, `atmosphere`, `typing`, or `font`. |

Unknown fields are errors, not silently ignored, so a typo can't hide a mistake. The one exception is `ambience`, the background loops packs had until October 2026: a pack from before then still opens, and its loops are left out.

## Themes

```json
"theme": {
  "light": {
    "colors": { "background": "#efe4d2", "text": "#2b1d14", "accent": "#9c4616", "paper": "#fbf5ea" },
    "paperTexture": "art/paper-light.png",
    "backdrop": "art/window.jpg"
  },
  "dark": {
    "colors": { "background": "#17110d", "text": "#f3e6d3", "accent": "#e8893a" }
  }
}
```

A theme needs `light`, `dark`, or both. Writers choose light, dark, or "match my device" separately from the theme. If a theme has only one side, the app stays on that side while the theme is on.

`background`, `text`, and `accent` are required. Ascrivia fills in the rest from those three, so set them only when you want control. Status colors used as text are adjusted automatically until they're readable.

| Color | Used for |
| --- | --- |
| `background` | Behind everything |
| `surface` | Sidebars, menus, dialogs |
| `text` | Labels and headings |
| `mutedText` | Hints and captions |
| `border` | Lines and dividers |
| `accent` | Buttons, selection, focus rings |
| `accentText` | Text on accent buttons |
| `paper` | The page being written on |
| `paperText` | The writer's words |
| `highlight` | Comment highlights |
| `mention` | Story-bible mentions |
| `danger` | Destructive actions and errors |
| `warning` | Warnings |
| `success` | Confirmations, and added text in snapshot comparisons |

Aim for at least 4.5:1 contrast between text and its background. `npm run test:packs` checks the studio's themes.

`paperTexture` (an image tiled across the page) and `backdrop` (an image covering the workspace) are optional, per side. Keep textures faint; a few percent opacity is plenty.

## Companions

```json
"companion": {
  "name": "Ember",
  "sprite": { "image": "art/ember.png", "frameWidth": 32, "frameHeight": 32, "pixelated": true, "scale": 3 },
  "animations": {
    "idle":       { "row": 0, "frames": 6, "fps": 7 },
    "typing":     { "row": 1, "frames": 6, "fps": 11 },
    "sleeping":   { "row": 2, "frames": 4, "fps": 3 },
    "celebrate":  { "row": 3, "frames": 8, "fps": 12, "loop": false },
    "small-idle": { "row": 4, "frames": 6, "fps": 6 }
  },
  "states": { "idle": "idle", "typing": "typing", "sleeping": "sleeping" },
  "growth": [
    { "streak": 0, "name": "Spark", "states": { "idle": "small-idle" } },
    { "streak": 3, "name": "Flame" }
  ],
  "reactions": {
    "goalReached": { "animation": "celebrate", "sound": "sound/cheer.ogg", "lines": ["Goal reached!", "{name} is proud of you."] },
    "streakKept": { "animation": "celebrate", "lines": ["{streak} days in a row."] }
  }
}
```

**The sprite sheet** is a single image. Each animation is one row of equal-sized frames laid left to right, starting at the left edge. `row` is zero-based. Frames are 8 to 512 pixels on each side, and each animation has up to 64 frames at 1 to 30 fps. Set `pixelated: true` for pixel art so it stays crisp when scaled. `scale` (0.25 to 8) sets the display size. Writers can make companions smaller or larger; at the largest setting they're never shown bigger than about 200 pixels.

**States** are what the companion settles into. `idle` is required.

| State | When |
| --- | --- |
| `idle` | Resting. |
| `typing` | While the writer is typing. It returns to idle about 2.5 seconds after they stop. |
| `sleeping` | After five minutes without typing. |

**Reactions** play once and then return to the current state. A looping animation used as a reaction plays for about 2.4 seconds. The optional `sound` plays only if the writer turned on companion sounds.

| Reaction | When |
| --- | --- |
| `projectOpened` | A project is opened. |
| `saved` | The writer saves on purpose (autosaves don't count). |
| `wordMilestone` | Every 100 new words in a writing session. |
| `goalReached` | The session word goal is reached. |
| `firstWordsToday` | The first new words of a calendar day. |
| `streakKept` | Today's words keep a streak of two or more days going. |
| `lateNight` | Writing between 11pm and 4am, once a night. |

These signals and the streak are the whole companion API. New signals may be added later, but these won't be renamed.

**Speech lines** are optional, up to 4 per reaction and 80 characters each. Ascrivia picks one at random and shows it in a bubble. `{name}` becomes the companion's name (writers can rename it) and `{streak}` becomes the streak length. Everyday reactions speak at most every 90 seconds; `goalReached`, `streakKept`, `firstWordsToday`, and `lateNight` always speak. Writers can turn bubbles off.

**Growth** is optional: up to 6 stages, each with a `streak` (days, 0 to 365, increasing) and a `name`. A stage's `states` replace the base states while the writer's streak is at least that many days; states a stage leaves out use the base ones. A streak counts days with at least 50 new words, across all of the writer's projects.

When the window is hidden, or the writer has asked their system to reduce motion, companions hold still on their first frame.

## Atmosphere

```json
"atmosphere": {
  "name": "First Snow",
  "layers": [
    { "effect": "snow", "density": 0.6, "speed": 0.8, "opacity": 0.9, "color": "#ffffff" },
    { "effect": "dust", "density": 0.3 }
  ]
}
```

Up to 3 layers. Ascrivia draws the effects ([`lib/appearance/atmosphere-effects.ts`](../lib/appearance/atmosphere-effects.ts)); a pack only chooses them and sets the dials. Each effect has depth and, where it has one, its own light: `embers` glows up from below, `dust` falls in shafts of sun, `lights` washes the desk as lamps go by.

| Field | Range | Default |
| --- | --- | --- |
| `effect` | `rain`, `snow`, `embers`, `fireflies`, `dust` (sunbeam), `droplets` (rain on glass), `lights` (passing in the dark), `leaves` (falling in a fall wind) | required |
| `density` | 0.1 to 1 | 0.5 |
| `speed` | 0.25 to 2 | 1 |
| `opacity` | 0.1 to 1 | 0.8 |
| `color` | hex | a color that suits light or dark |

While writing, the atmosphere fills the desk around the page; the page itself is never covered. Effects pause when the window is hidden and show a single still frame when the writer asks for reduced motion. The Stationer draws the same effect, smaller, in its previews.

## Typing sounds

```json
"typing": {
  "name": "Brass Typewriter",
  "keys": ["sound/key-1.wav", "sound/key-2.wav", "sound/key-3.wav"],
  "space": "sound/space.wav",
  "enter": "sound/return.wav",
  "backspace": "sound/backspace.wav",
  "volume": 0.6
}
```

`keys` holds 1 to 8 variations, played at random for ordinary keys so typing doesn't sound mechanical. `space`, `enter`, and `backspace` are optional and fall back to a key sound. Keep sounds short and trim the silence at the start; anything after the first fraction of a second will overlap the next key. Shortcuts make no sound, and a key held down sounds once, except Backspace, which keeps going.

## Page font

```json
"font": {
  "name": "Cabin Serif",
  "regular": "fonts/cabin-regular.woff2",
  "italic": "fonts/cabin-italic.woff2",
  "bold": "fonts/cabin-bold.woff2",
  "boldItalic": "fonts/cabin-bold-italic.woff2"
}
```

`regular` is required. The font is used for text on the page that has no font picked in the toolbar. Exports keep their own fonts. Make sure the font's license allows you to distribute it.

## Profile looks

A profile look dresses the writer's profile, so the rest of the circle sees it. That's why it isn't in a pack file: another writer's browser loads two small images, never the pack. Each look is an item of kind `profile` in [`lib/appearance/stationer.ts`](../lib/appearance/stationer.ts), with the pack file's id as its `source`, and its art in [`public/packs/profiles`](../public/packs/profiles).

- **Colors**: `surface` (the profile's blocks), `surfaceAlt` (the bookplate under the banner), `text`, `muted`, `border`, and the `accent` it starts with. The card keeps them whatever the viewer's app looks like. `npm run test:community` checks that text reads at 7:1 and muted text at 4.5:1 on both grounds, and the accent at 3:1.
- **Banner**: an SVG drawn at 1200 by 300 and shown to cover the top of the profile, so phones crop the sides and wide screens trim about 20 units from the top and bottom. The writer's picture overlaps the bottom middle (about x 500 to 700, below y 200), so keep anything that matters out of there. A writer's own banner image shows in its place.
- **Frame**: two SVGs drawn on a 132-unit square, a third wider than the picture, which is the circle of radius 50 at its center. `frame` is still, and shows around the writer's picture in lists, anywhere it's 32 pixels or larger, so it has to read small. `liveFrame` is the same drawing moving, with CSS animation inside the SVG, and shows where the picture is large (the profile itself, previews). Its animation must stop under `@media (prefers-reduced-motion:reduce)`, and the app shows the still one to anyone who asks for less motion.
- **Effect**: atmosphere layers (see Atmospheres) drawn over the banner, with a name (`effectName`). They hold still when the viewer asks for reduced motion.

A writer wears a look whole, then can swap its frame and its effect for another look's, or none. The effect plays over whatever banner shows: the look's art, the writer's own image, or the card's own color when there's neither.

The images are plain drawing: no scripts, links, embedded HTML, outside files or imports, and under 64 KB. `npm run test:packs` checks this. Every look, frame and effect is free for everyone in the circle.

## File types and limits

| Kind | Formats |
| --- | --- |
| Images | PNG, JPEG, WebP. Up to 4096×4096 pixels and 8 MB each. |
| Fonts | WOFF2, WOFF, TTF, OTF. Up to 2 MB each. |
| Sounds | OGG, MP3, WAV, FLAC, M4A. Up to 12 MB each. |

A pack can be up to 32 MB, with up to 40 MB of files once unzipped and up to 256 files in the zip. Paths are relative, such as `art/paper.png`: no leading `/`, no `..`, and no folder or file names that start with a dot. A file can be used more than once, but only as one kind.

## Building the pack

`npm run packs:build` builds the studio's packs. To build one by hand, zip the *contents* of its folder so that `manifest.json` sits at the top of the zip, not inside a subfolder, then rename the file to end in `.ascrivia-pack`. On macOS:

```bash
cd my-pack && zip -r ../my-pack.ascrivia-pack . -x '.*'
```

`npm run packs:build` writes packs this way and opens each one with the app's reader, so a pack with a problem never ships: the reader lists every problem with the field or file it belongs to.
