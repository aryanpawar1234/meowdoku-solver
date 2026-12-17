# Meowdoku solver

Upload a screenshot of a Meowdoku board and get every cat, solved the way a person would do it. Step through the solution one move at a time (place a cat, cross out the boxes around it, cross out the boxes a lock rules out, find the next cat), or tap any cat to see why it goes there and why every other box of its color (or row, or column) can't hold it.

![The step-by-step view: the board redrawn with white ✕ marks on the boxes ruled out so far, the two columns of the current move lit while the rest is shaded, and the panel explaining the move.](docs/screenshot.png)

Everything runs in the browser. Pictures are never uploaded anywhere.

## Using it

1. Take a screenshot of the board in the game (a fresh board, or one you're stuck on halfway; ✕ marks and placed cats are fine).
2. Open the page and press **Upload screenshot**. You can also drop the image onto the page or paste it with Ctrl/⌘+V.
3. The cats appear on your picture. Press **Step-by-step solution** to watch it get solved, or tap a cat to see why it goes there.
4. **Copy solution** copies a JSON summary: the regions, the cats, every reason and every step.

### Step by step

The board is redrawn clean, and each press of **›** makes one move, in the order you'd make them yourself:

1. **Cat found.** A color, row or column with only one box left gets its cat.
2. **Cross out.** Cross out the rest of that cat's row, column and color, and the boxes touching it.
3. **Locks.** If a color only fits in one row or column, nothing else can use that line: cross out its other boxes. The same goes for two or three colors squeezed into the same two or three lines.
4. Repeat until every cat is found.

Each move lights up what it's about (the rows, columns or colors it uses, or a new cat's row, column and the boxes around it) and shades the rest of the board. The boxes it crossed out get a fresh ✕. When a move only works because of an earlier one, the panel says so with a link back to that step. Tap a cat to light up its row, column and the boxes around it, or tap a crossed box to jump to the step that crossed it out. **Next cat** skips ahead to the next cat, and the arrow keys work too.

**What if** and **Would block** steps have an **Explain** button that plays the idea out on the board, slowly: a pretend cat goes on the tested box, pink ✕ marks cross out everything it rules out one box at a time, any cats that are then forced follow, and a counter shows the color, row or column that runs out of boxes until it hits zero and flashes. Then the board goes back to normal and the tested box gets its real ✕. Space pauses and Esc stops.

**What if** steps also teach how to pick the box to test. **Where to look** lists the boxes worth testing, lettered A to D on the board: each one would leave some color, row or column with a single box, so the next cat is forced and the test runs without more guessing. A is the one the step tests. **Why not the others?** says how each other test would go. A test pays off if it hits a dead end (the box is crossed out) or its forced cats fill the whole board (the box is a cat). If the forced cats run out first, it proves nothing. Each option has a **Show** button that plays its test on the board, then puts the board back.

### Why this cat?

Tap a cat on the solved board to light up its color, row, column and the boxes around it, and to see the move that puts it there and, for every other box of its color (or row, or column), what ruled it out. Tap a reason, or a numbered ✕ on the board, to see what it points at, or follow its **step** link into the walkthrough.

If a color is misread, the page opens **Check the board**: drag the corner handles onto the board, set the grid size, and repaint any cell by picking a color and tapping the cell.

## The rules

One cat in every row, every column and every color region, and no two cats may touch, not even diagonally. (The same puzzle is also known as Star Battle with one star, or Queens.)

## How it works

### Reading the picture ([js/detect.js](js/detect.js))

1. **Tiles.** The game draws each cell as a colored rounded square with a light gap around it. The detector finds those squares, keeps the most common size, and fits a regular lattice through their centers. That gives the board's position and size.
2. **Gaps.** If the squares are broken up (for example by ✕ marks), it looks for the light gaps instead: they run the full height and width of the board, which marks drawn inside cells never do.
3. **Edges.** For boards drawn with dark grid lines instead of gaps, it picks the grid size whose cell boundaries best line up with color changes.
4. **Colors.** Each cell's color is the most common color in its middle, ignoring white and black (✕ marks, `?` marks, cats). Cells mostly covered by a cat are read from their edge instead and don't shape the regions. The colors are then grouped into exactly *n* regions.

Each candidate reading is checked by the solver, and the first one that gives a puzzle with exactly one solution wins. If none does, the editor opens.

### Solving like a person ([js/solver.js](js/solver.js))

The solver keeps track of which boxes can still hold a cat and always uses the simplest move available, recording why each box was ruled out. Within each kind of move it prefers the one that leads straight to a cat, so the walkthrough reads like a person's solve:

| Move | Idea |
| --- | --- |
| Last spot | A color, row or column with one open cell must put its cat there. |
| Same row / column, touching, color taken | Once a cat is placed, everything it sees is out. |
| Locked to a line | All of a color's open cells are in one row, so that row's cat is that color (and the reverse). |
| Would block | A cat on this cell would leave some color, row or column with nowhere to go. |
| Group lock | *k* colors squeezed into the same *k* rows use those rows up (and the reverse, and the same with columns). |
| What if | Suppose a cat on a box that would force another cat, follow only forced cats, reach a dead end. Every open box is tested this way; the step uses the shortest dead end and shows how the other likely boxes would have gone. |
| Tested | Last resort when nothing else works: try each option with a search. In testing on hundreds of generated 5×5 to 11×11 boards this was never needed. |

[js/walkthrough.js](js/walkthrough.js) turns that record into the step-by-step moves: a cat placement becomes two moves (the cat, then the cross-outs around it), runs of "would block" moves against the same color merge into one, and every move knows the board after it and which earlier moves it relied on. It also builds the frames of the **Explain** animation by replaying the solver's what-if on a copy of the board, and the same for each of the other boxes listed under **Why not the others?**.

[js/explain.js](js/explain.js) turns the same record into the explanation for each cat: the unit where it was the last open box, and for every other box of that unit, the move that ruled it out. Explanations are built from tokens, so the page can render boxes and colors as chips and highlight them on the board.

## Development

No build step and no dependencies: it's plain ES modules.

```sh
npm test            # node --test: solver, walkthrough, explanations and detection
npm run serve       # python3 -m http.server 8080, then open http://localhost:8080
```

The detection tests draw synthetic screenshots with [js/sample-board.js](js/sample-board.js) (tile and grid-line styles, ✕ marks, cats, noise, tight crops) so they run in Node without image files.

```
index.html          page
css/app.css         styles
js/app.js           UI: upload, panel, editor
js/view.js          SVG overlays: solved board, walkthrough, editor
js/detect.js        board detection and color reading
js/solver.js        logic solver with a deduction log
js/walkthrough.js   step-by-step moves
js/explain.js       per-cat explanations
js/color.js         Lab colors and color names
js/generate.js      puzzle generator (demo boards, tests)
js/sample-board.js  draws a board as a screenshot-like image
test/               node:test suites
```

## Deploying

The repository deploys itself to GitHub Pages: in the repository settings, under **Pages**, set the source to **GitHub Actions**. Every push to `main` runs the tests and publishes the site

## Not affiliated

A fan-made helper. Not affiliated with or endorsed by the makers of the Meowdoku app.

## License

[MIT](LICENSE)
