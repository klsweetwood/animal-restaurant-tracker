# Game tracker

An installable checklist app that works offline. The app knows nothing about any
particular game: each game is a folder of data files in `games/`. Animal Restaurant is the first.

| File | What it does |
| --- | --- |
| `index.html`, `app.js`, `app.css` | The header, the dashboard and each game's pages |
| `engine.js` | Filters, sorting, "ready" rules, data checks |
| `progress.js` | Saved progress, dashboard settings and backup files |
| `images.js` | Finds pictures, including on Fandom wikis |
| `sw.js` | Offline use |
| `letters.html`, `customers.html` | Forward old bookmarks |
| `reference/` | Source spreadsheets, not published |

To run it, serve the folder (`python3 -m http.server`) and open it in a browser.
To check the code and every game's data, run `node --test tests/*.test.mjs`.

## The dashboard

It shows when no game is open. A game is in My Games once the player adds it or starts tracking it, until
they remove it. Which games those are, the pinned ones and the card or list view are saved as settings.
Each game also has its own dashboard, listing its pages. Players can pin and reorder those, which also sets the order of the slide-out menu.
The completion percentage counts every tick in every list equally; something with levels counts for how far up it is.

A backup file (format 2) holds every game's progress and the settings. Files from before the
dashboard (format 1, one game) can still be imported.
Importing can replace the saved progress or add to it. Adding keeps every tick, the higher of two levels, and the dashboard settings.

## Adding a game

1. Make a folder `games/<id>/` with a `game.json` and one file of entries per list.
2. Add the id to `games/index.json`.
3. Run the check above. It names any entry with a mistake.

### game.json

- `format`: always `1`.
- `id`, `name`, and `theme`: see [Themes](#themes).
- `images`: `{ "source": "fandom", "wiki": "name" }`. Leave it out to use full addresses.
- `player`: numbers the player can enter, such as a star rating.
- `lists`: each has `id`, `name`, `items` (its file), `checks` and `fields`, and optionally `title`, `description`, `ready` and `groups`.
  - `checks`: the ticks. The first is the main one. `onlyWith` limits a tick to entries that have that field.
    For something that goes up in steps, add `levels`: a list, lowest first (`["D", "C", "B", "A", "S"]`), or a range (`{ "from": 0, "to": 24 }`). Optional with it: `levelPrefix` (`"Level "`), `noneLabel`, `haveLabel`, and `nextField`, the entry field that says what each level takes: `{ "C": { "needs": [], "needsText": "", "cost": "1,000 cod" } }`. A level is saved by name, so never rename one.
  - A second tick is taken to come after the main one, unless the entry lists it in its own `needs`.
  - `unconfirmed`: fields that are requirements the app cannot check, so the entry says "Check requirements".
  - `groups`: for a very long list, one or two choice fields every entry has, such as `["area", "place"]`. The page then shows headings that open, each with its own count, and What next lists it last.
  - `ready`: `{ "label": "Ready to Obtain" }` turns on the ready labels and filter.
  - `fields`: `type` is `text`, `number` or `choice`. Optional settings: `show` (`badge` or `none`), `filter`, `sort`, `options` (in order, each with an optional `tone` or `image`), `match` (`all`, `any`, `only`), `wildcard`, `emptyLabel`, `prefix`, `tone`.
  - Tones: `plain`, `slate`, `blue`, `purple`, `gold`, `pink`, `green`.

### Themes

`theme.primary` is the game's main colour. That alone is enough. For a full look of its own, add a stylesheet to the game's folder:

```json
"theme": { "primary": "#e60012", "css": "theme.css", "files": ["anton.woff2"] }
```

- `files` are the fonts and pictures the stylesheet uses, so they are saved for offline use too.
- Put every rule inside `[data-theme="<id>"] { ... }`. Only `@font-face` goes outside. The app sets `data-theme` on the whole page while the game is open, and on the game's card and rows in the main dashboard.
- Start with the colour variables at the top of `app.css`. Many themes need nothing else. For decoration on the open page only, nest under `&:root`.
- Leave out the theme file and the game uses the app's own look, as Animal Restaurant does.

`games/persona-5-royal/theme.css` is a full example. That game's entries are sample data, not checked against the game.

### Entries

Each entry needs an `id` and a `name`. **Never change an `id`**, because progress is saved under it.
The name can be corrected freely, and entries can be added or reordered.

- `page`: its wiki page, or `Page#Section`. `images`: picture names to try, in order.
- `needs`: rules the app can check: `"letters/some-id"`, `"customers/some-id#order"` for a second tick, `{ "player": "rating", "atLeast": 6800 }`, or `{ "item": "staff/some-id", "atLeast": "9" }` for a level.
- `needsText`: requirements the app can only show.

The "What next" page is worked out from `needs`: everything obtainable now, ordered by how many
other entries it holds up, directly or further along. The more complete the `needs`, the better the list.
