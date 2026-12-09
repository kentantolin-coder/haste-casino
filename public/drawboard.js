// A drawing board for Draw & Pass: the same 800x600 drawing operations as Sketch Clash
// (strokes and fills), kept in the browser until the player hands the drawing in.
const DB_W = 800, DB_H = 600;
const DB_PALETTE = ['#111111', '#ffffff', '#7a7a7a', '#c0392b', '#e67e22', '#f1c40f', '#27ae60', '#16a085', '#2980b9', '#8e44ad', '#ff7ab6', '#8b5a2b', '#f5cba7', '#1abc9c'];
const DB_SIZES = [4, 9, 18, 34];

function dbRender(cx, op) {
  if (op.t === 's') {
    const p = op.p;
    cx.strokeStyle = op.c === 'erase' ? '#ffffff' : op.c; cx.lineWidth = op.w; cx.lineCap = 'round'; cx.lineJoin = 'round';
    cx.beginPath(); cx.moveTo(p[0], p[1]);
    if (p.length === 2) cx.lineTo(p[0] + 0.01, p[1]);
    for (let i = 2; i < p.length; i += 2) cx.lineTo(p[i], p[i + 1]);
    cx.stroke();
  } else if (op.t === 'f') dbFlood(cx, op.x, op.y, op.c);
}
// Scanline flood fill with a little tolerance, so anti-aliased edges don't leave gaps.
function dbFlood(cx, x, y, hex) {
  const img = cx.getImageData(0, 0, DB_W, DB_H), d = img.data;
  const n = parseInt(hex.slice(1), 16), fr = n >> 16 & 255, fg = n >> 8 & 255, fb = n & 255;
  const i0 = (y * DB_W + x) * 4, tr = d[i0], tg = d[i0 + 1], tb = d[i0 + 2];
  if (Math.abs(tr - fr) + Math.abs(tg - fg) + Math.abs(tb - fb) < 8) return;
  const same = i => Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) < 110;
  const seen = new Uint8Array(DB_W * DB_H), stack = [x, y];
  while (stack.length) {
    const yy = stack.pop(); let xx = stack.pop();
    let i = yy * DB_W + xx;
    while (xx >= 0 && !seen[i] && same(i * 4)) { xx--; i--; }
    xx++; i++;
    let up = false, down = false;
    while (xx < DB_W && !seen[i] && same(i * 4)) {
      seen[i] = 1; const k = i * 4; d[k] = fr; d[k + 1] = fg; d[k + 2] = fb; d[k + 3] = 255;
      if (yy > 0) { const a = i - DB_W; if (!seen[a] && same(a * 4)) { if (!up) { stack.push(xx, yy - 1); up = true; } } else up = false; }
      if (yy < DB_H - 1) { const b = i + DB_W; if (!seen[b] && same(b * 4)) { if (!down) { stack.push(xx, yy + 1); down = true; } } else down = false; }
      xx++; i++;
    }
  }
  cx.putImageData(img, 0, 0);
}
// Draws a finished list of operations onto a canvas (any size: it is scaled).
function dbPaint(canvas, ops) {
  canvas.width = DB_W; canvas.height = DB_H;
  const cx = canvas.getContext('2d', { willReadFrequently: true });
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, DB_W, DB_H);
  for (const op of ops || []) dbRender(cx, op);
}

class DrawBoard {
  // wrap: an element to fill with the canvas and the tools
  constructor(wrap, { onChange } = {}) {
    this.ops = []; this.g = 0; this.tool = 'brush'; this.color = '#111111'; this.size = 9; this.onChange = onChange;
    wrap.innerHTML = `<div class="db-canvas"><canvas width="${DB_W}" height="${DB_H}"></canvas></div><div class="sk-tools db-tools"></div>`;
    this.cv = wrap.querySelector('canvas'); this.cx = this.cv.getContext('2d', { willReadFrequently: true });
    this.toolsEl = wrap.querySelector('.db-tools');
    this.redraw(); this.tools(); this.bind();
  }
  redraw() { this.cx.fillStyle = '#fff'; this.cx.fillRect(0, 0, DB_W, DB_H); for (const op of this.ops) dbRender(this.cx, op); }
  pos(e) {
    const r = this.cv.getBoundingClientRect();
    return [Math.max(0, Math.min(DB_W, Math.round((e.clientX - r.left) / r.width * DB_W))), Math.max(0, Math.min(DB_H, Math.round((e.clientY - r.top) / r.height * DB_H)))];
  }
  pen() { return this.tool === 'eraser' ? { c: 'erase', w: Math.max(18, this.size) } : { c: this.color, w: this.size }; }
  bind() {
    const cv = this.cv;
    cv.classList.add('can');
    cv.addEventListener('pointerdown', e => {
      if (this.locked) return;
      e.preventDefault();
      const [x, y] = this.pos(e);
      if (this.tool === 'fill') { const op = { t: 'f', g: ++this.g, c: this.color, x: Math.min(DB_W - 1, x), y: Math.min(DB_H - 1, y) }; this.ops.push(op); dbRender(this.cx, op); this.changed(); return; }
      cv.setPointerCapture(e.pointerId);
      this.cur = { t: 's', g: ++this.g, ...this.pen(), p: [x, y] };
      dbRender(this.cx, { ...this.cur });
    });
    cv.addEventListener('pointermove', e => {
      if (!this.cur) return;
      for (const ev of (e.getCoalescedEvents ? e.getCoalescedEvents() : [e])) {
        const [x, y] = this.pos(ev), p = this.cur.p, lx = p[p.length - 2], ly = p[p.length - 1];
        if (Math.hypot(x - lx, y - ly) < 2) continue;
        dbRender(this.cx, { t: 's', c: this.cur.c, w: this.cur.w, p: [lx, ly, x, y] });
        // long strokes are split into pieces the server accepts
        if (p.length >= 1000) { this.ops.push(this.cur); this.cur = { ...this.cur, p: [lx, ly] }; }
        this.cur.p.push(x, y);
      }
    });
    const end = () => { if (this.cur) { this.ops.push(this.cur); this.cur = null; this.changed(); } };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  }
  changed() { if (this.onChange) this.onChange(this.ops); }
  undo() { if (!this.ops.length) return; const g = this.ops[this.ops.length - 1].g; while (this.ops.length && this.ops[this.ops.length - 1].g === g) this.ops.pop(); this.redraw(); this.changed(); }
  clear() { this.ops = []; this.redraw(); this.changed(); }
  lock() { this.locked = true; this.cv.classList.remove('can'); this.toolsEl.classList.add('hidden'); }
  result() { if (this.cur) { this.ops.push(this.cur); this.cur = null; } return this.ops.map(({ g, ...op }) => op); }
  tools() {
    const t = this.toolsEl;
    t.innerHTML = `<div class="sk-palette">${DB_PALETTE.map(c => `<button type="button" class="sk-sw ${this.color === c && this.tool !== 'eraser' ? 'on' : ''}" data-color="${c}" style="--c:${c}"></button>`).join('')}</div>
      <div class="sk-sizes">${DB_SIZES.map(s => `<button type="button" class="sk-size ${this.size === s ? 'on' : ''}" data-size="${s}"><i style="width:${Math.min(26, s)}px;height:${Math.min(26, s)}px"></i></button>`).join('')}</div>
      <div class="sk-acts">
        <button type="button" class="sk-tool ${this.tool === 'brush' ? 'on' : ''}" data-tool="brush" title="Brush">🖌️</button>
        <button type="button" class="sk-tool ${this.tool === 'fill' ? 'on' : ''}" data-tool="fill" title="Fill">🪣</button>
        <button type="button" class="sk-tool ${this.tool === 'eraser' ? 'on' : ''}" data-tool="eraser" title="Eraser">🧽</button>
        <button type="button" class="sk-tool" data-act="undo" title="Undo">↶</button>
        <button type="button" class="sk-tool" data-act="clear" title="Clear">🗑️</button></div>`;
    t.querySelectorAll('[data-color]').forEach(b => b.onclick = () => { this.color = b.dataset.color; if (this.tool === 'eraser') this.tool = 'brush'; this.tools(); });
    t.querySelectorAll('[data-size]').forEach(b => b.onclick = () => { this.size = +b.dataset.size; this.tools(); });
    t.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => { this.tool = b.dataset.tool; this.cv.dataset.tool = this.tool; this.tools(); });
    t.querySelector('[data-act=undo]').onclick = () => this.undo();
    t.querySelector('[data-act=clear]').onclick = () => { if (confirm('Clear your drawing?')) this.clear(); };
  }
}
