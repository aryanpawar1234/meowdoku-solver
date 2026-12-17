import { detectBoard, readBoard } from './detect.js';
import { createPuzzle, solve, findSolutions } from './solver.js';
import { explain, toText, cellName } from './explain.js';
import { nameColors, toHex, vivid } from './color.js';
import { generatePuzzle, rng } from './generate.js';
import { renderBoard } from './sample-board.js';
import { overlaySolve, overlayEdit, overlaySteps, frameFor } from './view.js';
import { buildMoves, cellRanges, clearGroups, whatIfFrames } from './walkthrough.js';

{
  const $ = (id) => document.getElementById(id);
  const svg = $('board'), photo = $('photo'), overlay = $('overlay'), panel = $('panel');
  const MAX_SIDE = 1600;
  const DEFAULT_SEED = 7310;

  const S = {
    img: null, // { data: ImageData, href, w, h }
    source: 'sample',
    seed: DEFAULT_SEED,
    board: null, // { n, box, regions, palette, unsure }
    names: [],
    puzzle: null,
    result: null,
    cats: [],
    mode: 'empty', // 'solve' | 'edit' | 'empty'
    sel: -1,
    reason: -1,
    brush: 0,
    message: '',
    caption: '',
    backup: null, // the solved board, kept while "Fix detection" is open
    view: 'cats', // 'cats' (solved board) | 'steps' (walkthrough)
    walk: null, // { moves, stepMove, crossedIn } from walkthrough.js
    pos: 0, // walkthrough position: 0 = start, k = after move k
    peek: -1, // walkthrough: the tapped cat whose reach is shown, -1 for none
    anim: null, // walkthrough: the "Explain" animation playing, see startExplain
  };
  let editFrame = null; // viewBox kept steady while the grid is being dragged
  let dragging = null; // active corner-handle drag

  // ------------------------------------------------------------ helpers --

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  const gridOf = (b) => Array.from({ length: b.n }, (_, r) => b.regions.slice(r * b.n, (r + 1) * b.n));
  // colors as shown: livelier than the screenshot's (detection keeps the originals)
  const hex = (g) => toHex(vivid(S.board.palette[g]));
  const shownPalette = () => S.board.palette.map((c) => toHex(vivid(c)));

  function uniqueSolvable(b) {
    try {
      const r = findSolutions(createPuzzle(gridOf(b)), { limit: 2 });
      return r.complete && r.solutions.length === 1;
    } catch {
      return false;
    }
  }

  const swatch = (g) => `<span class="rg"><span class="sw" style="--c:${hex(g)}"></span>${esc(S.names[g])}</span>`;

  function tokensHTML(tokens) {
    return tokens.map((t) => {
      if (typeof t === 'string') return esc(t);
      if (t.t === 'cell') return `<span class="cell">${cellName(S.board.n, t.i)}</span>`;
      if (t.t === 'region') return swatch(t.g);
      if (t.t === 'unit') return `${t.kind === 'row' ? 'row' : 'column'} ${t.index + 1}`;
      if (t.t === 'move') return `<button class="steplink" data-goto="${t.m + 1}" type="button">step ${t.m + 1}</button>`;
      return '';
    }).join('');
  }

  const catMoveOf = (cell) => S.walk.moves.findIndex((m) => m.kind === 'cat' && m.cell === cell);

  const RULE_TAGS = {
    row: 'Same row', col: 'Same column', touch: 'Touching', region: 'Color taken',
    confine: 'Locked to a line', 'confine-k': 'Group lock', attack: 'Would block',
    contradiction: 'What if', tried: 'Tried',
  };

  function shortWhy(c) {
    if (c.method === 'guess') return 'found by testing';
    if (c.others.length === 0) return 'one-box color';
    if (c.unit.kind === 'region') return 'last box of its color';
    return `last box in ${c.unit.kind === 'row' ? 'row' : 'column'} ${c.unit.index + 1}`;
  }

  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function busy(on, text = 'Reading the board…') {
    $('busy').hidden = !on;
    $('busyText').textContent = text;
  }

  // ----------------------------------------------------------- pipeline --

  function setImage(data, href) {
    S.img = { data, href, w: data.width, h: data.height };
    photo.setAttribute('href', href);
    photo.setAttribute('width', data.width);
    photo.setAttribute('height', data.height);
  }

  const copyBoard = (b) => ({ ...b, box: { ...b.box }, regions: b.regions.slice(), unsure: b.unsure?.slice(), palette: b.palette.map((c) => c.slice()) });

  async function analyze(caption) {
    S.result = null;
    S.cats = [];
    S.sel = -1;
    S.reason = -1;
    S.backup = null;
    stopAnim(false);
    S.walk = null;
    S.view = 'cats';
    S.pos = 0;
    busy(true);
    await nextFrame();
    let reading;
    try {
      reading = detectBoard(S.img.data, { accept: uniqueSolvable });
    } catch (e) {
      console.error(e);
      reading = { ok: false };
    }
    busy(false);
    S.caption = caption;
    if (reading.ok) return useBoard(reading);
    if (reading.regions) {
      S.board = reading;
      return edit('The colors on this board didn’t add up to a puzzle with one answer. Compare the little squares with the picture and repaint any that are wrong.');
    }
    // nothing found: start the editor with a centered grid
    const side = Math.min(S.img.w, S.img.h) * 0.8;
    S.board = readBoard(S.img.data, { x: (S.img.w - side) / 2, y: (S.img.h - side) / 2, w: side, h: side }, 8);
    return edit('Couldn’t find the board in this picture. Drag the two round handles onto the board’s corners and set the grid size.');
  }

  function useBoard(board) {
    S.board = board;
    S.names = nameColors(board.palette);
    let p, res;
    try {
      p = createPuzzle(gridOf(board));
      res = solve(p);
    } catch (e) {
      return edit(e.message);
    }
    if (res.status === 'unsolvable') {
      return edit('With these colors the board has no solution, so a cell is probably misread. Compare the little squares with the picture and repaint any that are wrong.');
    }
    S.puzzle = p;
    S.backup = null;
    S.result = res;
    S.cats = explain(p, res);
    stopAnim(false);
    S.walk = buildMoves(p, res);
    S.view = 'cats';
    S.pos = 0;
    S.mode = 'solve';
    S.sel = -1;
    S.reason = -1;
    S.message = res.unique ? '' : 'This board has more than one solution, so a color may be misread. Showing one of them.';
    render();
  }

  function edit(message) {
    S.mode = 'edit';
    S.names = nameColors(S.board.palette);
    S.message = message || '';
    S.brush = Math.min(S.brush, S.board.n - 1);
    editFrame = frameFor(S.board, 'edit');
    render();
  }

  async function loadBitmap(file) {
    if ('createImageBitmap' in window) {
      try { return await createImageBitmap(file); } catch { /* fall through */ }
    }
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('decode'));
      img.src = URL.createObjectURL(file);
    });
  }

  async function fromFile(file) {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) { toast('That file isn’t a picture. Try a JPG or PNG screenshot.'); return; }
    busy(true, 'Opening the picture…');
    try {
      const src = await loadBitmap(file);
      const k = Math.min(1, MAX_SIDE / Math.max(src.width, src.height));
      const w = Math.round(src.width * k), h = Math.round(src.height * k);
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(src, 0, 0, w, h);
      setImage(ctx.getImageData(0, 0, w, h), cv.toDataURL('image/jpeg', 0.9));
      S.source = 'upload';
      await analyze('Your screenshot');
    } catch (e) {
      console.error(e);
      busy(false);
      toast('Couldn’t open that picture.');
    }
  }

  async function makeSample(seed) {
    busy(true, 'Drawing a sample board…');
    await nextFrame();
    const sizes = [6, 7, 8, 8, 9];
    const n = seed === DEFAULT_SEED ? 8 : sizes[Math.floor(rng(seed)() * sizes.length)];
    const { grid } = generatePuzzle(n, seed);
    const img = renderBoard(grid, { width: 540, height: 900, seed, noise: 3 });
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const data = new ImageData(img.data, img.width, img.height);
    cv.getContext('2d').putImageData(data, 0, 0);
    setImage(data, cv.toDataURL('image/png'));
    S.source = 'sample';
    S.seed = seed;
    await analyze(`Sample ${n}×${n} board, made up for this demo. Upload your own screenshot to solve it.`);
  }

  // ------------------------------------------------------------- render --

  function render() {
    if (!S.board) return;
    const fr = S.mode === 'edit' ? (editFrame || frameFor(S.board, 'edit')) : frameFor(S.board, 'solve');
    svg.setAttribute('viewBox', [fr.x, fr.y, fr.w, fr.h].map((v) => Math.round(v * 10) / 10).join(' '));
    svg.classList.toggle('editing', S.mode === 'edit');
    const stepping = S.mode === 'solve' && S.view === 'steps';
    svg.classList.toggle('focused', S.sel >= 0 && !stepping);
    svg.classList.toggle('stepping', stepping);
    renderOverlay();
    renderPanel();
    $('stepbar').hidden = !stepping;
    if (stepping) {
      const M = S.walk.moves.length;
      const r = $('sRange');
      r.max = M;
      r.value = S.pos;
      $('sPrev').disabled = S.pos === 0;
      $('sNext').disabled = S.pos === M;
      $('sCat').disabled = !S.walk.moves.some((m, j) => j >= S.pos && m.kind === 'cat');
    }
    $('caption').textContent = stepping ? stepCaption() : S.caption;
    if (S.anim) updateAnimPanel(); // its caption follows the animation
    try {
      window.claude?.hot?.snapshot?.(() => (S.source === 'sample' ? { seed: S.seed, sel: S.sel, view: S.view, pos: S.pos } : {}));
    } catch { /* optional */ }
  }

  function renderOverlay() {
    if (S.mode === 'edit') {
      overlay.innerHTML = overlayEdit(S.board, shownPalette());
    } else if (S.view === 'steps') {
      overlay.innerHTML = overlaySteps(S.board, S.walk, S.pos, shownPalette(), S.peek, S.anim ? S.anim.frames[S.anim.i] : null);
    } else {
      overlay.innerHTML = overlaySolve(S.board, S.cats, S.sel, S.reason, {
        cell: (i) => cellName(S.board.n, i),
        region: (g) => S.names[g],
      });
    }
  }

  function renderPanel() {
    if (S.mode === 'edit') return renderEditPanel();
    if (S.view === 'steps') return renderStepsPanel();
    if (S.sel >= 0) return renderCatPanel();
    const { n } = S.board;
    const list = S.cats.map((c, k) => `
      <li><button class="catrow" data-cat="${k}" type="button">
        <span class="ord">${k + 1}</span>
        <span class="sw" style="--c:${hex(c.region)}"></span>
        <span class="nm">${esc(S.names[c.region])}</span>
        <span class="pos">${cellName(n, c.cell)}</span>
        <span class="short">${esc(shortWhy(c))}</span>
      </button></li>`).join('');
    panel.innerHTML = `
      <div class="summary">
        <h2>${S.cats.length} cats found</h2>
        <p class="lede">Follow the solution one move at a time, or tap a cat on the board to see why it goes there and why every other box of its color can’t hold it.</p>
        ${S.message ? `<p class="warn">${esc(S.message)}</p>` : ''}
        <div class="row">
          <button class="btn primary" data-goto="0" type="button">Step-by-step solution</button>
        </div>
        <ol class="cats">${list}</ol>
        <div class="row">
          <button class="btn" id="copy" type="button">Copy solution</button>
          <button class="btn" id="fix" type="button">Fix detection</button>
        </div>
      </div>`;
  }

  function renderCatPanel() {
    const c = S.cats[S.sel];
    const n = S.board.n;
    const reasons = c.others.map((o, k) => {
      const mv = S.walk.crossedIn[o.cell];
      return `
      <li class="rrow"><button class="reason${k === S.reason ? ' on' : ''}" data-r="${k}" type="button" aria-pressed="${k === S.reason}">
        <span class="num">${o.num}</span>
        <span class="body">
          <span class="meta"><span class="cell">${cellName(n, o.cell)}</span><span class="tag">${RULE_TAGS[o.rule] || ''}</span></span>
          <span class="txt">${tokensHTML(o.reason)}</span>
        </span>
      </button>${mv >= 0 ? `<button class="steplink side" data-goto="${mv + 1}" type="button" aria-label="Go to step ${mv + 1}">step ${mv + 1}</button>` : ''}</li>`;
    }).join('');
    panel.innerHTML = `
      <div class="detail">
        <div class="top">
          <button class="link" id="back" type="button">All cats</button>
          <span class="count">Cat ${S.sel + 1} of ${S.cats.length}</span>
        </div>
        <p class="where">${swatch(c.region)} <span class="cell">${cellName(n, c.cell)}</span> <span class="muted">row ${c.row + 1}, column ${c.col + 1}</span></p>
        <h2 class="headline">${tokensHTML(c.headline)}</h2>
        <div class="row tight"><button class="btn" data-goto="${catMoveOf(c.cell) + 1}" type="button">Show this in the steps</button></div>
        ${c.lead.length ? `<p class="lead">${tokensHTML(c.lead)}</p>` : ''}
        ${reasons ? `<ol class="reasons">${reasons}</ol>` : ''}
        ${reasons ? '<p class="hint">Tap a reason, or a numbered ✕ on the board, to see what it points at.</p>' : ''}
        <div class="row nav">
          <button class="btn" id="prev" type="button" ${S.sel === 0 ? 'disabled' : ''}>Previous cat</button>
          <button class="btn" id="next" type="button" ${S.sel === S.cats.length - 1 ? 'disabled' : ''}>Next cat</button>
        </div>
      </div>`;
  }

  function renderPeekPanel() {
    const cell = S.peek;
    const n = S.board.n;
    const k = catMoveOf(cell);
    const next = S.walk.moves[k + 1];
    const clearK = next?.kind === 'clear' && next.cell === cell ? k + 1 : -1;
    panel.innerHTML = `
      <div class="steps">
        <div class="top">
          <button class="link" id="unpeek" type="button">← Back to step ${S.pos}</button>
        </div>
        <p class="where">${swatch(S.board.regions[cell])} <span class="cell">${cellName(n, cell)}</span></p>
        <h2 class="headline">What this cat rules out</h2>
        <p class="body">One cat per row and column, and cats can’t touch. So no other cat can go in row ${((cell / n) | 0) + 1}, column ${(cell % n) + 1} or the boxes around ${cellName(n, cell)}. They’re the lit boxes on the board.</p>
        <div class="row">
          <button class="btn" data-goto="${k + 1}" type="button">Why it goes here: step ${k + 1}</button>
          ${clearK >= 0 ? `<button class="btn" data-goto="${clearK + 1}" type="button">Its cross-outs: step ${clearK + 1}</button>` : ''}
        </div>
      </div>`;
  }

  function peek(cell) {
    S.peek = S.peek === cell ? -1 : cell;
    render();
  }

  // --------------------------------------------- the "Explain" animation --

  const EXPLAINED = new Set(['contradiction', 'attack']);
  const LETTERS = 'ABCDEFGH';
  const PLAY_ICON = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
  const unitHTML = (u, capital) => (u.kind === 'region' ? swatch(u.index) : `${capital ? (u.kind === 'row' ? 'Row' : 'Column') : u.kind === 'row' ? 'row' : 'column'} ${u.index + 1}`);

  function startExplain(option = -1) {
    const k = S.pos;
    const m = S.walk.moves[k - 1];
    if (!m || !EXPLAINED.has(m.rule) || (option >= 0 && !m.options?.[option])) return;
    stopAnim(false);
    const before = k > 1 ? S.walk.moves[k - 2].after : new Uint8Array(S.puzzle.N);
    S.peek = -1;
    S.anim = { k, m, option, ...whatIfFrames(S.puzzle, before, m, { option }), i: 0, playing: true, timer: 0 };
    render();
    schedule();
  }

  function schedule() {
    const a = S.anim;
    clearTimeout(a.timer);
    if (a.playing) a.timer = setTimeout(tick, a.frames[a.i].delay);
  }

  function tick() {
    const a = S.anim;
    if (!a) return;
    if (a.i < a.frames.length - 1) a.i++;
    if (a.i === a.frames.length - 1) a.playing = false;
    renderOverlay();
    updateAnimPanel();
    schedule();
  }

  function togglePlay() {
    const a = S.anim;
    if (!a) return;
    if (a.i === a.frames.length - 1) { a.i = 0; a.playing = true; } // play again from the start
    else a.playing = !a.playing;
    renderOverlay();
    updateAnimPanel();
    schedule();
  }

  function stopAnim(rerender = true) {
    if (!S.anim) return;
    clearTimeout(S.anim.timer);
    const back = S.anim.option >= 0 ? 'whyNot' : '';
    S.anim = null;
    if (!rerender) return;
    render();
    if (back) $(back)?.scrollIntoView({ block: 'nearest' });
  }

  function renderAnimPanel() {
    const a = S.anim;
    panel.innerHTML = `
      <div class="steps explaining">
        <div class="top">
          <button class="link" id="animStop" type="button">← Back to step ${a.k}</button>
        </div>
        <p class="tagline"><span class="kind cross">${esc(a.m.tag)}</span>${a.option >= 0 ? `<span class="kind alt">Option ${LETTERS[a.option + 1]}</span>` : ''}</p>
        <h2 class="headline">${tokensHTML(a.option >= 0 ? a.title : a.m.title)}</h2>
        <p class="watch" id="watch"${a.watch ? '' : ' hidden'}></p>
        <ol class="beats">${a.beats.map((b) => `<li>${tokensHTML(b.say)}</li>`).join('')}</ol>
        <div class="row">
          <button class="btn primary" id="animPlay" type="button"></button>
          <button class="btn" id="animStop2" type="button">Done</button>
        </div>
      </div>`;
    updateAnimPanel();
  }

  function updateAnimPanel() {
    const a = S.anim;
    const f = a.frames[a.i];
    const watch = $('watch');
    if (!watch) return;
    if (a.watch) {
      const left = `${f.left === 0 ? 'no boxes' : `${f.left} ${f.left === 1 ? 'box' : 'boxes'}`} left`;
      watch.classList.toggle('zero', f.left === 0);
      watch.innerHTML = `Watch ${unitHTML(a.watch)}:&nbsp;<b>${left}</b>`;
      const name = a.watch.kind === 'region' ? S.names[a.watch.index] : `${a.watch.kind === 'row' ? 'Row' : 'Column'} ${a.watch.index + 1}`;
      $('caption').textContent = `${a.m.tag} · watch ${name}: ${left}`;
    } else {
      $('caption').textContent = `${a.m.tag} · option ${LETTERS[a.option + 1]}: ${f.hypCats.length ? `${f.hypCats.length} pretend ${f.hypCats.length === 1 ? 'cat' : 'cats'}` : 'the real board'}`;
    }
    const items = panel.querySelectorAll('.beats li');
    items.forEach((li, j) => {
      li.classList.toggle('past', j < f.beat);
      li.classList.toggle('now', j === f.beat);
    });
    const end = a.i === a.frames.length - 1;
    $('animPlay').innerHTML = a.playing ? 'Pause' : end ? `${PLAY_ICON}Play again` : `${PLAY_ICON}Play`;
    if (a.i === 0 || items[f.beat]?.dataset.seen !== '1') {
      items[f.beat]?.setAttribute('data-seen', '1');
      items[f.beat]?.scrollIntoView({ block: 'nearest' });
    }
  }

  const badge = (label, main) => `<span class="badge${main ? ' main' : ''}" aria-hidden="true">${label}</span>`;

  /** What if: the boxes worth testing, and why (A is the one tested). */
  function whereHTML(w) {
    const items = w.items.map((it) => `
      <li class="opt${it.chosen ? ' main' : ''}">${badge(it.label, it.chosen)}
        <span class="ob"><span class="meta"><span class="cell">${cellName(S.board.n, it.cell)}</span>${it.chosen ? '<span class="verdict used">Tested here</span>' : ''}</span>
        <span class="txt">${tokensHTML(it.text)}</span></span></li>`).join('');
    return `
      <h3 class="wi-h">Where to look</h3>
      <p class="wi-tip">${tokensHTML(w.tip)}</p>
      <ol class="opts" aria-label="Boxes worth testing">${items}</ol>`;
  }

  /** What if: how each of the other boxes' tests would go. */
  function whyNotHTML(w) {
    const names = w.items.map((it) => it.label);
    const items = w.items.map((it) => `
      <li class="opt">${badge(it.label)}
        <span class="ob"><span class="meta"><span class="cell">${cellName(S.board.n, it.cell)}</span><span class="verdict ${it.kind}">${esc(it.verdict)}</span></span>
        <span class="txt">${tokensHTML(it.why)}</span></span>
        <button class="btn small" data-opt="${it.option}" type="button" aria-label="Show option ${it.label} on the board">${PLAY_ICON}Show</button></li>`).join('');
    return `
      <h3 class="wi-h" id="whyNot">Why not ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]}?</h3>
      <p class="wi-tip">${tokensHTML(w.intro)}</p>
      <ol class="opts" aria-label="The other boxes">${items}</ol>`;
  }

  function renderStepsPanel() {
    if (S.anim) return renderAnimPanel();
    if (S.peek >= 0) return renderPeekPanel();
    const { moves } = S.walk;
    const M = moves.length;
    const k = S.pos;
    const m = k > 0 ? moves[k - 1] : null;
    const n = S.board.n;
    let inner;
    if (!m) {
      inner = `
        <h2 class="headline">Step by step</h2>
        <p class="body">Here’s your board, redrawn clean. The rules: one cat in every row, every column and every color, and cats can’t touch, not even diagonally.</p>
        <p class="body">Each step is one move: place a cat, cross out the boxes around it, or cross out boxes that a lock rules out. Press <b>›</b> to make the first move.</p>`;
    } else {
      let crossed = '';
      if (m.kind === 'clear') {
        crossed = clearGroups(S.puzzle, m).map((g) => `<li><span class="gl">${g.region !== undefined ? swatch(g.region) : esc(g.label)}</span><span>${esc(g.text)}</span></li>`).join('');
      } else if (m.kind === 'cross') {
        crossed = `<li><span>${esc(cellRanges(n, m.removed).join(', '))}</span></li>`;
      }
      const explain = EXPLAINED.has(m.rule) ? `<div class="row tight"><button class="btn primary" id="explain" type="button">${PLAY_ICON}Explain</button><span class="muted small">Plays it out on the board, box by box.</span></div>` : '';
      inner = `
        <p class="tagline"><span class="kind ${m.kind}">${esc(m.tag)}</span></p>
        <h2 class="headline">${tokensHTML(m.title)}</h2>
        ${m.where ? whereHTML(m.where) : ''}
        ${m.where ? `<h3 class="wi-h">Testing A</h3>` : ''}
        <p class="body">${tokensHTML(m.body)}</p>
        ${explain}
        ${crossed ? `<div class="crossed"><span class="label">Crossed out: ${m.removed.length} ${m.removed.length === 1 ? 'box' : 'boxes'}</span><ul>${crossed}</ul></div>` : ''}
        ${m.whyNot ? whyNotHTML(m.whyNot) : ''}
        ${m.depsText.length ? `<p class="deps">${tokensHTML(m.depsText)}</p>` : ''}
        ${k === M ? `<p class="done">All ${n} cats found. Solved!</p>` : ''}`;
    }
    panel.innerHTML = `
      <div class="steps">
        <div class="top">
          <button class="link" id="exitSteps" type="button">← Solved board</button>
        </div>
        ${inner}
        <p class="hint">Use the arrows under the board, or your arrow keys. Tap a cat to light up its row, column and the boxes around it. Tap a crossed box to jump to the step that crossed it out.</p>
      </div>`;
  }

  function stepCaption() {
    const M = S.walk.moves.length;
    const m = S.pos > 0 ? S.walk.moves[S.pos - 1] : null;
    const found = m ? m.after.reduce((a, v) => a + (v === 1 ? 1 : 0), 0) : 0;
    return S.pos === 0 ? `${M} steps to solve it · your board, redrawn clean` : `Step ${S.pos} of ${M} · ${found} of ${S.board.n} cats found`;
  }

  function goTo(pos) {
    if (!S.walk) return;
    stopAnim(false);
    const entering = S.view !== 'steps';
    S.view = 'steps';
    S.sel = -1;
    S.reason = -1;
    S.peek = -1;
    S.pos = Math.max(0, Math.min(S.walk.moves.length, pos));
    render();
    if (entering && matchMedia('(max-width: 860px)').matches) {
      setPinned(); // the step bar just appeared under the pinned board
      panel.querySelector('.steps')?.scrollIntoView({ block: 'start' });
    }
  }

  function exitSteps() {
    stopAnim(false);
    S.view = 'cats';
    S.peek = -1;
    render();
  }

  function nextCat() {
    const j = S.walk.moves.findIndex((m, i) => i >= S.pos && m.kind === 'cat');
    if (j >= 0) goTo(j + 1);
  }

  function renderEditPanel() {
    const b = S.board;
    const sw = b.palette.map((_, g) => `
      <button class="brush${g === S.brush ? ' on' : ''}" data-brush="${g}" type="button" aria-pressed="${g === S.brush}" title="${esc(S.names[g])}">
        <span class="sw" style="--c:${hex(g)}"></span>${esc(S.names[g])}
      </button>`).join('');
    const unsure = (b.unsure || []).filter(Boolean).length;
    panel.innerHTML = `
      <div class="editor">
        <h2>Check the board</h2>
        ${S.message ? `<p class="warn">${esc(S.message)}</p>` : ''}
        <div class="field">
          <span class="label">Grid size</span>
          <div class="stepper">
            <button class="btn" id="minus" type="button" aria-label="Smaller grid">−</button>
            <output id="size">${b.n} × ${b.n}</output>
            <button class="btn" id="plus" type="button" aria-label="Bigger grid">+</button>
          </div>
        </div>
        <p class="lede">Drag the two round handles onto the board’s corners. Each cell shows a small square in the color it was read as.</p>
        <p class="lede">To fix a cell, pick its color below, then tap the cell.${unsure ? ' Cells with a dashed ring were hard to read.' : ''}</p>
        <div class="brushes">${sw}</div>
        <div class="row">
          <button class="btn primary" id="solve" type="button">Solve</button>
          ${S.backup ? '<button class="btn" id="cancel" type="button">Cancel</button>' : ''}
        </div>
      </div>`;
  }

  // ------------------------------------------------------------ actions --

  function selectCat(k) {
    S.sel = k === S.sel ? -1 : k;
    S.reason = -1;
    render();
    if (S.sel >= 0 && matchMedia('(max-width: 860px)').matches) panel.querySelector('.detail')?.scrollIntoView({ block: 'start' });
  }

  function setReason(k) {
    S.reason = k === S.reason ? -1 : k;
    renderOverlay();
    panel.querySelectorAll('.reason').forEach((el) => {
      const on = Number(el.dataset.r) === S.reason;
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on);
    });
    const el = panel.querySelector(`.reason[data-r="${S.reason}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  function solutionJSON() {
    const { n } = S.board;
    const letters = (g) => String.fromCharCode(65 + g);
    return JSON.stringify({
      size: n,
      regions: gridOf(S.board).map((row) => row.map(letters).join('')),
      colors: Object.fromEntries(S.names.map((nm, g) => [letters(g), { name: nm, hex: toHex(S.board.palette[g]) }])),
      unique: S.result.unique,
      cats: S.cats.map((c) => ({
        order: c.order,
        row: c.row + 1,
        col: c.col + 1,
        color: S.names[c.region],
        why: toText(c.headline, n, S.names),
        ruledOut: c.others.map((o) => ({ cell: cellName(n, o.cell), why: toText(o.reason, n, S.names) })),
      })),
      steps: S.walk.moves.map((m, k) => ({
        step: k + 1,
        move: m.tag,
        title: toText(m.title, n, S.names),
        why: toText(m.body, n, S.names),
        ...(m.kind === 'cat' ? { cat: cellName(n, m.cell) } : { crossedOut: cellRanges(n, m.removed) }),
      })),
    }, null, 2);
  }

  async function copySolution() {
    try {
      await navigator.clipboard.writeText(solutionJSON());
      toast('Solution copied as JSON.');
    } catch {
      toast('Copying isn’t allowed here.');
    }
  }

  function reread(n = S.board.n, box = S.board.box) {
    const b = readBoard(S.img.data, box, n);
    S.board = { ...b, method: 'manual' };
    S.names = nameColors(S.board.palette);
    S.brush = Math.min(S.brush, n - 1);
  }

  // ------------------------------------------------------------- events --

  svg.addEventListener('click', (e) => {
    if (S.mode === 'solve' && S.view === 'steps') {
      if (S.anim) return;
      const c = e.target.closest('[data-cell]');
      if (c) return peek(Number(c.dataset.cell));
      const g = e.target.closest('[data-goto]');
      if (g) goTo(Number(g.dataset.goto));
      else if (S.peek >= 0) peek(S.peek);
      return;
    }
    if (S.mode === 'solve') {
      const cat = e.target.closest('[data-cat]');
      const why = e.target.closest('[data-reason]');
      if (cat) selectCat(Number(cat.dataset.cat));
      else if (why) setReason(Number(why.dataset.reason));
      else if (S.sel >= 0) selectCat(-1);
    } else if (S.mode === 'edit') {
      const cell = e.target.closest('[data-cell]');
      if (cell && !dragging) {
        S.board.regions[Number(cell.dataset.cell)] = S.brush;
        if (S.board.unsure) S.board.unsure[Number(cell.dataset.cell)] = false;
        renderOverlay();
      }
    }
  });

  svg.addEventListener('keydown', (e) => {
    const cat = e.target.closest?.('[data-cat]');
    if (cat && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectCat(Number(cat.dataset.cat)); }
  });

  // corner handles
  const toSvg = (e) => {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  };
  svg.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('[data-handle]');
    if (!h || S.mode !== 'edit') return;
    e.preventDefault();
    svg.setPointerCapture(e.pointerId);
    const { x, y, w } = S.board.box;
    dragging = { which: h.dataset.handle, x2: x + w, y2: y + w, x, y, moved: false };
  });
  let raf = 0;
  svg.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const p = toSvg(e);
    const d = dragging;
    const min = 20;
    if (d.which === 'br') {
      const size = Math.max(min, ((p.x - d.x) + (p.y - d.y)) / 2);
      S.board.box = { x: d.x, y: d.y, w: size, h: size };
    } else {
      const size = Math.max(min, ((d.x2 - p.x) + (d.y2 - p.y)) / 2);
      S.board.box = { x: d.x2 - size, y: d.y2 - size, w: size, h: size };
    }
    d.moved = true;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(renderOverlay);
  });
  const endDrag = () => {
    if (!dragging) return;
    const moved = dragging.moved;
    setTimeout(() => { dragging = null; }, 0);
    if (moved) {
      reread();
      editFrame = frameFor(S.board, 'edit');
      render();
    }
  };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  panel.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.goto !== undefined) return goTo(Number(t.dataset.goto));
    if (t.dataset.cat !== undefined) return selectCat(Number(t.dataset.cat));
    if (t.dataset.r !== undefined) return setReason(Number(t.dataset.r));
    if (t.dataset.opt !== undefined) return startExplain(Number(t.dataset.opt));
    if (t.dataset.brush !== undefined) {
      S.brush = Number(t.dataset.brush);
      return renderEditPanel();
    }
    switch (t.id) {
      case 'back': return selectCat(-1);
      case 'exitSteps': return exitSteps();
      case 'unpeek': return peek(S.peek);
      case 'explain': return startExplain(-1);
      case 'animPlay': return togglePlay();
      case 'animStop': case 'animStop2': return stopAnim();
      case 'prev': return selectCat(Math.max(0, S.sel - 1));
      case 'next': return selectCat(Math.min(S.cats.length - 1, S.sel + 1));
      case 'copy': return copySolution();
      case 'fix':
        S.backup = copyBoard(S.board);
        S.sel = -1;
        S.reason = -1;
        return edit('');
      case 'cancel':
        S.board = S.backup;
        S.names = nameColors(S.board.palette);
        S.backup = null;
        S.mode = 'solve';
        return render();
      case 'minus':
      case 'plus': {
        const n = Math.max(4, Math.min(16, S.board.n + (t.id === 'plus' ? 1 : -1)));
        if (n !== S.board.n) { reread(n); render(); }
        return undefined;
      }
      case 'solve': return useBoard(S.board);
      default: return undefined;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('textarea, input:not([type=range])')) return;
    if (S.mode !== 'solve') return;
    if (S.view === 'steps') {
      if (S.anim && e.key === ' ' && !e.target.closest?.('button')) { e.preventDefault(); togglePlay(); return; }
      if (S.anim && e.key === 'Escape') { stopAnim(); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); goTo(S.pos + 1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(S.pos - 1); }
      if (e.key === 'Escape') { if (S.peek >= 0) peek(S.peek); else exitSteps(); }
      return;
    }
    if (e.key === 'Escape' && S.sel >= 0) selectCat(-1);
    if (S.sel >= 0 && e.key === 'ArrowRight' && S.sel < S.cats.length - 1) selectCat(S.sel + 1);
    if (S.sel >= 0 && e.key === 'ArrowLeft' && S.sel > 0) selectCat(S.sel - 1);
  });

  $('sPrev').addEventListener('click', () => goTo(S.pos - 1));
  $('sNext').addEventListener('click', () => goTo(S.pos + 1));
  $('sCat').addEventListener('click', nextCat);
  $('sRange').addEventListener('input', (e) => goTo(Number(e.target.value)));

  $('file').addEventListener('change', (e) => {
    fromFile(e.target.files[0]);
    e.target.value = '';
  });
  $('sample').addEventListener('click', () => makeSample(Math.floor(Math.random() * 1e9)));

  window.addEventListener('paste', (e) => {
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); fromFile(file); }
  });
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; $('dropping').hidden = false; } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('dropping').hidden = true; });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('dropping').hidden = true;
    fromFile(e.dataTransfer?.files?.[0]);
  });

  // the board stays pinned on phones: keep scrolled-to items below it
  const stage = document.querySelector('.stage');
  function setPinned() {
    const pinned = getComputedStyle(stage).position === 'sticky' && matchMedia('(max-width: 860px)').matches;
    document.documentElement.style.setProperty('--pinned', pinned ? `${Math.round(stage.offsetHeight)}px` : '0px');
  }
  const ro = new ResizeObserver(setPinned);
  ro.observe(stage);

  // -------------------------------------------------------------- start --

  async function start(saved = {}) {
    await makeSample(Number.isFinite(saved.seed) ? saved.seed : DEFAULT_SEED);
    if (saved.view === 'steps' && Number.isInteger(saved.pos)) goTo(saved.pos);
    else if (Number.isInteger(saved.sel) && saved.sel >= 0 && saved.sel < S.cats.length) selectCat(saved.sel);
  }
  const hot = window.claude?.hot;
  if (hot?.ready) hot.ready((d) => start(d || {}));
  else start(hot?.data ?? {});
}
