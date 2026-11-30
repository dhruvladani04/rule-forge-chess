/* RuleForge engine: a deterministic interpreter for chess-variant rule specs.
 * The AI never executes code. It only produces a JSON spec; this file validates,
 * compiles and runs it. Works in the browser (window.RF) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RF = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const L = { minDim: 3, maxDim: 12, maxPieces: 16, maxAtoms: 24, maxRules: 12, maxAbilities: 4, maxWin: 4, maxPlies: 400 };
  const SYMS = ['none', 'x', 'y', 'xy', 'all'];
  const MODES = ['move', 'capture', 'both'];
  const THEMES = ['classic', 'fantasy', 'competitive', 'experimental'];
  const SIDE = ['White', 'Black'];
  const STD = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
  const OUTLINE = { '♔': '♚', '♕': '♛', '♖': '♜', '♗': '♝', '♘': '♞', '♙': '♟' };
  const INF = 1e9;
  const WINSCORE = 90000;

  // ---------- helpers ----------
  const clean = (v, max, d) => (typeof v === 'string' ? v : d || '').replace(/[\u0000-\u001f<>&"'`\\]/g, '').trim().slice(0, max);
  const num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const oneOf = (v, list, d) => (list.includes(v) ? v : d);
  const pid = (v) => (typeof v === 'string' && /^[A-Z]$/.test(v) ? v : '');
  const bool = (v, d) => (typeof v === 'boolean' ? v : d);
  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));

  function rng32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function expandDirs(a, b, sym) {
    const seen = new Map();
    const add = (x, y) => { x = x || 0; y = y || 0; seen.set(x + ',' + y, [x, y]); };
    const sx = sym === 'x' || sym === 'xy' || sym === 'all';
    const sy = sym === 'y' || sym === 'xy' || sym === 'all';
    const bases = [[a, b]];
    if (sym === 'all') bases.push([b, a]);
    for (const [p, q] of bases) {
      add(p, q);
      if (sx) add(-p, q);
      if (sy) add(p, -q);
      if (sx && sy) add(-p, -q);
    }
    return [...seen.values()];
  }

  // ---------- normalize: whitelist and clamp everything the AI or a user may send ----------
  function normalize(raw) {
    const errors = [];
    const warnings = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { spec: null, errors: ['The rule spec must be a JSON object.'], warnings };
    const spec = {
      name: clean(raw.name, 40, 'Untitled variant') || 'Untitled variant',
      description: clean(raw.description, 240),
      theme: oneOf(raw.theme, THEMES, 'classic'),
      rows: [],
      pieces: {},
      rules: [],
      abilities: [],
      win: [],
      maxPlies: num(raw.maxPlies, 20, L.maxPlies, 300),
      noMoves: oneOf(raw.noMoves, ['draw', 'lose'], 'draw'),
    };
    if (!Array.isArray(raw.rows) || !raw.rows.length) errors.push('"rows" must be a non-empty array of strings.');
    else {
      if (raw.rows.length > L.maxDim) errors.push(`The board has more than ${L.maxDim} rows.`);
      spec.rows = raw.rows.slice(0, L.maxDim).map((r) => (typeof r === 'string' ? r.slice(0, L.maxDim + 1) : ''));
    }
    const rp = raw.pieces && typeof raw.pieces === 'object' && !Array.isArray(raw.pieces) ? raw.pieces : null;
    if (!rp) errors.push('"pieces" must be an object keyed by single uppercase letters.');
    else {
      const ids = Object.keys(rp);
      if (ids.length > L.maxPieces) errors.push(`At most ${L.maxPieces} piece types are allowed.`);
      for (const id of ids.slice(0, L.maxPieces)) {
        if (!/^[A-Z]$/.test(id)) { errors.push(`Piece id "${clean(id, 6)}" must be one uppercase letter.`); continue; }
        const p = rp[id] && typeof rp[id] === 'object' ? rp[id] : {};
        const ra = Array.isArray(p.atoms) ? p.atoms : [];
        if (ra.length > L.maxAtoms) errors.push(`${id}: too many movement atoms (max ${L.maxAtoms}).`);
        const atoms = [];
        for (const a of ra.slice(0, L.maxAtoms)) {
          if (!a || typeof a !== 'object') continue;
          const d = Array.isArray(a.d) ? a.d : [];
          const dx = num(d[0], -12, 12, 0);
          const dy = num(d[1], -12, 12, 0);
          if (dx === 0 && dy === 0) { errors.push(`${id}: a movement atom has direction (0,0).`); continue; }
          atoms.push({
            k: oneOf(a.k, ['leap', 'slide'], 'leap'), d: [dx, dy], sym: oneOf(a.sym, SYMS, 'none'), mode: oneOf(a.mode, MODES, 'both'),
            range: num(a.range, 1, 12, 12), jump: bool(a.jump, false), first: bool(a.first, false), clear: bool(a.clear, false),
          });
        }
        const val = p.value == null || p.value === '' ? null : Number(p.value);
        spec.pieces[id] = {
          name: clean(p.name, 24, id) || id, glyph: clean(p.glyph, 4), royal: bool(p.royal, false),
          value: val != null && Number.isFinite(val) ? Math.min(100, Math.max(0, val)) : null, atoms,
        };
        if (!atoms.length) warnings.push(`${id} (${spec.pieces[id].name}) has no movement and can never move.`);
      }
    }
    (Array.isArray(raw.rules) ? raw.rules : []).slice(0, L.maxRules).forEach((r) => {
      if (!r || typeof r !== 'object') return;
      if (r.type === 'promotion') spec.rules.push({ type: 'promotion', piece: pid(r.piece), to: (Array.isArray(r.to) ? r.to : []).map(pid).filter(Boolean).slice(0, 6) });
      else if (r.type === 'transform_every') spec.rules.push({ type: 'transform_every', every: num(r.every, 1, 50, 3), from: pid(r.from), to: pid(r.to), who: oneOf(r.who, ['both', 'mover'], 'both') });
      else if (r.type === 'evolve_on_capture') spec.rules.push({ type: 'evolve_on_capture', piece: pid(r.piece), to: pid(r.to) });
      else if (r.type === 'respawn') spec.rules.push({ type: 'respawn', piece: pid(r.piece), delay: num(r.delay, 1, 10, 2) });
      else warnings.push(`Unknown rule type "${clean(String(r.type), 30)}" was ignored.`);
    });
    if (Array.isArray(raw.rules) && raw.rules.length > L.maxRules) warnings.push(`Only the first ${L.maxRules} rules are used.`);
    (Array.isArray(raw.abilities) ? raw.abilities : []).slice(0, L.maxAbilities).forEach((a, i) => {
      if (!a || typeof a !== 'object') return;
      const kind = oneOf(a.kind, ['teleport', 'undo'], null);
      if (!kind) { warnings.push(`Unknown ability kind "${clean(String(a.kind), 20)}" was ignored.`); return; }
      let id = clean(a.id, 16).replace(/[^a-zA-Z0-9_]/g, '') || kind;
      if (spec.abilities.some((x) => x.id === id)) id += i;
      const star = Array.isArray(a.pieces) && a.pieces.includes('*');
      const pcs = Array.isArray(a.pieces) ? a.pieces.map(pid).filter(Boolean) : [];
      spec.abilities.push({
        id, kind, label: clean(a.label, 40) || (kind === 'undo' ? 'Undo' : 'Teleport'),
        pieces: kind === 'teleport' ? (star || !pcs.length ? ['*'] : pcs) : [], uses: num(a.uses, 1, 5, 1), target: oneOf(a.target, ['empty', 'own_half'], 'empty'),
      });
    });
    (Array.isArray(raw.win) ? raw.win : []).slice(0, L.maxWin).forEach((w) => {
      if (!w || typeof w !== 'object') return;
      if (w.type === 'capture_royal' || w.type === 'eliminate') spec.win.push({ type: w.type });
      else if (w.type === 'reach_rank') spec.win.push({ type: 'reach_rank', piece: pid(w.piece) || '*' });
      else if (w.type === 'capture_count') spec.win.push({ type: 'capture_count', n: num(w.n, 1, 50, 3) });
      else warnings.push(`Unknown win condition "${clean(String(w.type), 30)}" was ignored.`);
    });
    return { spec, errors, warnings };
  }

  function autoValue(atoms) {
    let total = 0;
    const W = 8, H = 8;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const set = new Set();
      for (const a of atoms) {
        if (a.first) continue;
        for (const [dx, dy0] of a.dirs) {
          const dy = -dy0;
          if (a.k === 'leap') { const tx = x + dx, ty = y + dy; if (tx >= 0 && ty >= 0 && tx < W && ty < H) set.add(ty * W + tx); }
          else { let cx = x, cy = y; for (let s = 0; s < a.range; s++) { cx += dx; cy += dy; if (cx < 0 || cy < 0 || cx >= W || cy >= H) break; set.add(cy * W + cx); } }
        }
      }
      total += set.size;
    }
    const avg = total / (W * H);
    return Math.max(0.5, Math.round(0.55 * Math.pow(avg, 0.9) * 10) / 10);
  }

  // ---------- compile: semantic validation + derived tables ----------
  function compile(raw) {
    const { spec, errors, warnings } = normalize(raw);
    if (!spec) return { ok: false, errors, warnings, C: null, spec: null };
    const e = errors, w = warnings;
    const H = spec.rows.length;
    const W = H ? spec.rows[0].length : 0;
    if (H < L.minDim || W < L.minDim) e.push(`The board must be at least ${L.minDim}×${L.minDim}.`);
    if (W > L.maxDim) e.push(`The board is wider than ${L.maxDim} squares.`);
    if (spec.rows.some((r) => r.length !== W)) e.push('Every row must have the same length.');
    if (e.length) return { ok: false, errors: e, warnings: w, C: null, spec };

    const n = W * H;
    const tile = new Uint8Array(n);
    const portalTo = new Int16Array(n).fill(-1);
    const init = [];
    const portalSpots = {};
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = spec.rows[y][x], idx = y * W + x;
      if (ch === '.') continue;
      if (ch === '#') tile[idx] = 1;
      else if (ch === '^') tile[idx] = 2;
      else if (/[1-9]/.test(ch)) { tile[idx] = 3; (portalSpots[ch] = portalSpots[ch] || []).push(idx); }
      else if (/[A-Za-z]/.test(ch)) {
        const id = ch.toUpperCase();
        if (!spec.pieces[id]) e.push(`The layout uses piece "${ch}" but "${id}" is not defined in pieces.`);
        else init.push({ t: id, s: ch === id ? 0 : 1, idx });
      } else e.push(`Unknown layout character "${ch}". Use letters, ".", "#", "^" or digits 1-9.`);
    }
    for (const d of Object.keys(portalSpots)) {
      if (portalSpots[d].length !== 2) e.push(`Portal ${d} must appear exactly twice (found ${portalSpots[d].length}).`);
      else { portalTo[portalSpots[d][0]] = portalSpots[d][1]; portalTo[portalSpots[d][1]] = portalSpots[d][0]; }
    }

    const pieces = {};
    for (const id of Object.keys(spec.pieces)) {
      const p = spec.pieces[id];
      const atoms = p.atoms.map((a) => ({ k: a.k, d: a.d, dirs: expandDirs(a.d[0], a.d[1], a.sym), mode: a.mode, range: a.k === 'leap' ? 1 : a.range, jump: a.jump, first: a.first, clear: a.clear }));
      pieces[id] = { id, name: p.name, glyph: p.glyph, royal: p.royal, atoms, pawnLike: atoms.length > 0 && atoms.every((a) => a.dirs.every(([, dy]) => dy > 0)) };
      pieces[id].val = p.value != null ? p.value : p.royal ? 1000 : autoValue(atoms);
    }

    const need = (id, what) => { if (!pieces[id]) { e.push(`${what} refers to an undefined piece "${id || '?'}".`); return false; } return true; };
    const promos = [], transforms = [], evolves = [], respawn = {};
    for (const r of spec.rules) {
      if (r.type === 'promotion') { need(r.piece, 'Promotion'); if (!r.to.length) e.push('Promotion needs at least one target piece.'); r.to.forEach((t) => need(t, 'Promotion target')); promos.push(r); }
      else if (r.type === 'transform_every') {
        need(r.from, 'Transform rule'); need(r.to, 'Transform rule');
        if (r.from && r.from === r.to) w.push('A transform rule changes a piece into itself.');
        if (pieces[r.to] && pieces[r.to].royal && pieces[r.from] && !pieces[r.from].royal) w.push('A transform rule creates royal pieces, which may make the game unwinnable.');
        transforms.push(r);
      } else if (r.type === 'evolve_on_capture') { need(r.piece, 'Evolve rule'); need(r.to, 'Evolve rule'); evolves.push(r); }
      else if (r.type === 'respawn') { need(r.piece, 'Respawn rule'); if (pieces[r.piece] && pieces[r.piece].royal) w.push('Respawning royal pieces makes capture-the-king impossible.'); respawn[r.piece] = r.delay; }
    }
    for (const a of spec.abilities) if (a.kind === 'teleport') a.pieces.forEach((p) => p !== '*' && need(p, 'Teleport ability'));

    const royalCount = [0, 0], count = [0, 0];
    for (const p of init) { count[p.s]++; if (pieces[p.t].royal) royalCount[p.s]++; }
    if (!count[0] || !count[1]) e.push(`${!count[0] ? 'White' : 'Black'} has no pieces in the starting layout.`);

    let win = spec.win.slice();
    if (!win.length) {
      const anyRoyal = Object.values(pieces).some((p) => p.royal);
      win = [{ type: anyRoyal ? 'capture_royal' : 'eliminate' }];
      w.push(`No win condition was given, so "${win[0].type === 'capture_royal' ? 'capture the royal piece' : 'eliminate all enemy pieces'}" is used.`);
    }
    for (const c of win) {
      if (c.type === 'capture_royal') {
        if (!Object.values(pieces).some((p) => p.royal)) e.push('"Capture the royal piece" needs at least one piece marked royal.');
        else { if (!royalCount[0]) e.push('White has no royal piece in the starting layout.'); if (!royalCount[1]) e.push('Black has no royal piece in the starting layout.'); }
      }
      if (c.type === 'reach_rank' && c.piece !== '*') need(c.piece, 'Reach-rank win');
    }
    const hasRespawn = Object.keys(respawn).length > 0;
    if (hasRespawn && win.some((c) => c.type === 'eliminate')) w.push('Respawning pieces can make "eliminate all pieces" hard to achieve.');
    if (e.length) return { ok: false, errors: e, warnings: w, C: null, spec };

    const abilities = spec.abilities.map((a) => Object.assign({}, a, { pieces: a.pieces.slice() }));
    const C = {
      spec, W, H, n, tile, portalTo, init, pieces, promos, transforms, evolves, respawn, abilities,
      abById: Object.fromEntries(abilities.map((a) => [a.id, a])), win, maxPlies: spec.maxPlies, noMoves: spec.noMoves,
      reachWin: win.some((c) => c.type === 'reach_rank'),
    };
    return { ok: true, errors: [], warnings: w, C, spec };
  }

  // ---------- state ----------
  function initState(C) {
    const b = new Array(C.n).fill(null);
    for (const p of C.init) b[p.idx] = { t: p.t, s: p.s, m: false, h: p.idx };
    const ab = [{}, {}];
    for (const a of C.abilities) { ab[0][a.id] = a.uses; ab[1][a.id] = a.uses; }
    return { b, turn: 0, ply: 0, ab, caps: [0, 0], pend: [], prev: null, ev: [], res: null, last: null };
  }

  const sqName = (C, i) => String.fromCharCode(97 + (i % C.W)) + (C.H - ((i / C.W) | 0));

  function pathClear(C, b, x, y, dx, dy) {
    const g = gcd(dx, dy);
    if (g <= 1) return true;
    const sx = dx / g, sy = dy / g;
    for (let k = 1; k < g; k++) { const i = (y + sy * k) * C.W + (x + sx * k); if (b[i] || C.tile[i] === 1) return false; }
    return true;
  }

  // ---------- move generation ----------
  function genMoves(C, st, o) {
    const abilities = !o || o.abilities !== false;
    const side = st.turn, b = st.b, out = [], seen = new Set();
    const lastRank = side === 0 ? 0 : C.H - 1;
    const emit = (f, t, cap, p) => {
      let promo = null;
      if (C.promos.length && ((t / C.W) | 0) === lastRank) promo = C.promos.find((r) => r.piece === p.t);
      if (promo) {
        for (const to of promo.to) { const key = f + ',' + t + ',' + to; if (!seen.has(key)) { seen.add(key); out.push({ f, t, cap, pr: to }); } }
      } else { const key = f + ',' + t; if (!seen.has(key)) { seen.add(key); out.push({ f, t, cap }); } }
    };
    for (let i = 0; i < C.n; i++) {
      const p = b[i];
      if (!p || p.s !== side) continue;
      const def = C.pieces[p.t];
      const x = i % C.W, y = (i / C.W) | 0;
      for (const a of def.atoms) {
        if (a.first && p.m) continue;
        for (const [dx, dy] of a.dirs) {
          const ry = side === 0 ? -dy : dy;
          if (a.k === 'leap') {
            const tx = x + dx, ty = y + ry;
            if (tx < 0 || ty < 0 || tx >= C.W || ty >= C.H) continue;
            const ti = ty * C.W + tx;
            if (C.tile[ti] === 1) continue;
            if (a.clear && !pathClear(C, b, x, y, dx, ry)) continue;
            const q = b[ti];
            if (!q) { if (a.mode !== 'capture') emit(i, ti, false, p); }
            else if (q.s !== side && a.mode !== 'move') emit(i, ti, true, p);
          } else {
            let cx = x, cy = y;
            for (let s = 0; s < a.range; s++) {
              cx += dx; cy += ry;
              if (cx < 0 || cy < 0 || cx >= C.W || cy >= C.H) break;
              const ci = cy * C.W + cx;
              if (C.tile[ci] === 1) { if (a.jump) continue; break; }
              const q = b[ci];
              if (!q) { if (a.mode !== 'capture') emit(i, ci, false, p); }
              else if (q.s !== side) { if (a.mode !== 'move') emit(i, ci, true, p); if (!a.jump) break; }
              else if (!a.jump) break;
            }
          }
        }
      }
    }
    if (abilities) {
      for (const a of C.abilities) {
        if (!(st.ab[side][a.id] > 0)) continue;
        if (a.kind === 'undo') { if (st.prev && st.prev.prev) out.push({ f: -1, t: -1, cap: false, ab: a.id }); }
        else if (a.kind === 'teleport') {
          for (let i = 0; i < C.n; i++) {
            const p = b[i];
            if (!p || p.s !== side) continue;
            if (a.pieces[0] === '*' ? C.pieces[p.t].royal : !a.pieces.includes(p.t)) continue;
            for (let t = 0; t < C.n; t++) {
              if (b[t] || C.tile[t] === 1) continue;
              const ty = (t / C.W) | 0;
              if (a.target === 'own_half' && (side === 0 ? ty < C.H / 2 : ty >= C.H / 2)) continue;
              out.push({ f: i, t, cap: false, ab: a.id });
            }
          }
        }
      }
    }
    return out;
  }

  // ---------- applying a move ----------
  function queueRespawn(C, pend, piece, ply) {
    const d = C.respawn[piece.t];
    if (d) pend.push({ t: piece.t, s: piece.s, h: piece.h, due: ply + 2 * d });
  }

  function land(C, b, idx, pend, ply, ev) {
    const p = b[idx];
    if (!p) return -1;
    const tl = C.tile[idx];
    if (tl === 2) {
      b[idx] = null; queueRespawn(C, pend, p, ply);
      ev.push(`${C.pieces[p.t].name} falls into a hazard on ${sqName(C, idx)}`);
      return -1;
    }
    if (tl === 3) {
      const o = C.portalTo[idx];
      if (o >= 0 && !b[o]) { b[o] = p; b[idx] = null; ev.push(`${C.pieces[p.t].name} warps ${sqName(C, idx)} → ${sqName(C, o)}`); return o; }
    }
    return idx;
  }

  function checkWin(C, n, side, dest) {
    const b = n.b;
    for (const w of C.win) {
      if (w.type === 'capture_royal') {
        const has = [false, false];
        for (const p of b) if (p && C.pieces[p.t].royal) has[p.s] = true;
        if (!has[0] || !has[1]) return !has[0] && !has[1] ? { w: null, why: 'Both royal pieces were lost' } : { w: has[0] ? 0 : 1, why: 'Royal piece captured' };
      } else if (w.type === 'eliminate') {
        const cnt = [0, 0];
        for (const p of b) if (p) cnt[p.s]++;
        if (!cnt[0] || !cnt[1]) return { w: cnt[0] ? 0 : cnt[1] ? 1 : null, why: 'All enemy pieces eliminated' };
      } else if (w.type === 'reach_rank') {
        if (dest >= 0) {
          const p = b[dest];
          if (p && p.s === side && (w.piece === '*' || w.piece === p.t) && ((dest / C.W) | 0) === (side === 0 ? 0 : C.H - 1)) return { w: side, why: 'Reached the far rank' };
        }
      } else if (w.type === 'capture_count') {
        if (n.caps[side] >= w.n) return { w: side, why: `Captured ${w.n} pieces` };
      }
    }
    if (n.ply >= C.maxPlies) return { w: null, why: 'Move limit reached' };
    return null;
  }

  function applyMove(C, st, m) {
    const side = st.turn;
    const ev = [];
    const ability = m.ab ? C.abById[m.ab] : null;
    if (ability && ability.kind === 'undo') {
      const back = st.prev.prev;
      const ab = [Object.assign({}, st.ab[0]), Object.assign({}, st.ab[1])];
      ab[side][ability.id]--;
      return Object.assign({}, back, { ab, ev: [`${SIDE[side]} used ${ability.label}`], res: null, last: null });
    }
    const b = st.b.slice();
    const n = { b, turn: 1 - side, ply: st.ply + 1, ab: st.ab, caps: st.caps, pend: st.pend, prev: st, ev, res: null, last: { f: m.f, t: m.t } };
    const pend = st.pend.slice();
    let mover;
    if (ability) {
      const ab = [Object.assign({}, st.ab[0]), Object.assign({}, st.ab[1])];
      ab[side][ability.id]--;
      n.ab = ab;
      const p = b[m.f];
      b[m.f] = null;
      mover = Object.assign({}, p, { m: true });
      b[m.t] = mover;
      ev.push(`${SIDE[side]} teleports ${C.pieces[p.t].name} to ${sqName(C, m.t)}`);
    } else {
      const p = b[m.f], q = b[m.t];
      mover = { t: m.pr || p.t, s: side, m: true, h: p.h };
      if (q) {
        n.caps = st.caps.slice(); n.caps[side]++;
        queueRespawn(C, pend, q, st.ply);
        ev.push(`${C.pieces[p.t].name} captures ${C.pieces[q.t].name} on ${sqName(C, m.t)}`);
      }
      b[m.f] = null; b[m.t] = mover;
      if (m.pr) ev.push(`${C.pieces[p.t].name} promotes to ${C.pieces[m.pr].name}`);
      if (q) {
        const evr = C.evolves.find((r) => r.piece === mover.t);
        if (evr) { b[m.t] = mover = Object.assign({}, mover, { t: evr.to }); ev.push(`${C.pieces[evr.piece].name} evolves into ${C.pieces[evr.to].name}`); }
      }
    }
    const dest = land(C, b, m.t, pend, st.ply, ev);
    for (const r of C.transforms) {
      if (n.ply % r.every !== 0) continue;
      let c = 0;
      for (let i = 0; i < C.n; i++) { const p = b[i]; if (p && p.t === r.from && (r.who === 'both' || p.s === side)) { b[i] = Object.assign({}, p, { t: r.to }); c++; } }
      if (c) ev.push(`Shapeshift: ${c} ${C.pieces[r.from].name} became ${C.pieces[r.to].name}`);
    }
    const keep = [];
    for (const pd of pend) {
      if (n.ply >= pd.due && !b[pd.h] && C.tile[pd.h] !== 1 && C.tile[pd.h] !== 2) { b[pd.h] = { t: pd.t, s: pd.s, m: false, h: pd.h }; ev.push(`${C.pieces[pd.t].name} respawns on ${sqName(C, pd.h)}`); }
      else keep.push(pd);
    }
    n.pend = keep;
    n.res = checkWin(C, n, side, dest);
    return n;
  }

  function outcome(C, st) {
    if (st.res) return st.res;
    if (!genMoves(C, st).length) return C.noMoves === 'lose' ? { w: 1 - st.turn, why: `${SIDE[st.turn]} has no legal moves` } : { w: null, why: 'No legal moves (draw)' };
    return null;
  }

  // ---------- evaluation and search ----------
  function evaluate(C, st) {
    let s = 0;
    const cx = (C.W - 1) / 2, cy = (C.H - 1) / 2;
    for (let i = 0; i < C.n; i++) {
      const p = st.b[i];
      if (!p) continue;
      const d = C.pieces[p.t];
      const x = i % C.W, y = (i / C.W) | 0;
      const prog = p.s === 0 ? C.H - 1 - y : y;
      let v = d.val * 100 - (Math.abs(x - cx) + Math.abs(y - cy)) * 2;
      if (d.pawnLike) v += prog * 6;
      if (C.reachWin && !d.pawnLike) v += prog * 8;
      s += p.s === 0 ? v : -v;
    }
    return s;
  }

  function order(C, st, ms, rnd) {
    const sc = ms.map((m) => {
      const q = st.b[m.t];
      const mv = st.b[m.f];
      return { m, s: (q ? C.pieces[q.t].val * 10 - (mv ? Math.min(C.pieces[mv.t].val, 50) : 0) : 0) + (m.pr ? 5 : 0) + rnd() * 0.5 };
    });
    sc.sort((a, b) => b.s - a.s);
    return sc.map((x) => x.m);
  }

  function negamax(C, st, d, alpha, beta, ctx) {
    ctx.nodes++;
    if (ctx.nodes > ctx.maxNodes || ((ctx.nodes & 255) === 0 && Date.now() > ctx.deadline)) ctx.abort = true;
    if (st.res) return st.res.w === null ? 0 : st.res.w === st.turn ? WINSCORE - st.ply : -WINSCORE + st.ply;
    if (d <= 0 || ctx.abort) return (st.turn === 0 ? 1 : -1) * evaluate(C, st);
    const ms = genMoves(C, st, { abilities: false });
    if (!ms.length) return C.noMoves === 'lose' ? -WINSCORE + st.ply : 0;
    let best = -INF;
    for (const m of order(C, st, ms, ctx.rnd)) {
      const v = -negamax(C, applyMove(C, st, m), d - 1, -beta, -alpha, ctx);
      if (v > best) best = v;
      if (best > alpha) alpha = best;
      if (alpha >= beta || ctx.abort) break;
    }
    return best;
  }

  function aiMove(C, st, level, rnd) {
    rnd = rnd || Math.random;
    const moves = genMoves(C, st, { abilities: false });
    if (!moves.length) return null;
    const side = st.turn, sgn = side === 0 ? 1 : -1;
    if (level === 'easy') {
      let best = null, bs = -INF;
      for (const m of moves) {
        const ch = applyMove(C, st, m);
        const s = ch.res ? (ch.res.w === side ? WINSCORE : ch.res.w === null ? 0 : -WINSCORE) : sgn * evaluate(C, ch) + rnd() * 320;
        if (s > bs) { bs = s; best = m; }
      }
      return best;
    }
    const wide = moves.length;
    const cfg = level === 'hard'
      ? { maxDepth: wide > 60 ? 3 : wide > 38 ? 4 : 6, maxNodes: 70000, ms: 1100 }
      : { maxDepth: wide > 60 ? 1 : 2, maxNodes: 6000, ms: 500 };
    const ctx = { nodes: 0, maxNodes: cfg.maxNodes, deadline: Date.now() + cfg.ms, abort: false, rnd };
    let bestMove = order(C, st, moves, rnd)[0];
    for (let d = 1; d <= cfg.maxDepth; d++) {
      let alpha = -INF, cur = null;
      for (const m of order(C, st, moves, rnd)) {
        const v = -negamax(C, applyMove(C, st, m), d - 1, -INF, -alpha, ctx);
        if (ctx.abort && d > 1) { cur = null; break; }
        if (v > alpha) { alpha = v; cur = m; }
      }
      if (cur) bestMove = cur;
      if (ctx.abort || Math.abs(alpha) > WINSCORE - 100) break;
    }
    return bestMove;
  }

  // ---------- validation: invariants, perft, self-play ----------
  function assertState(C, st, errs) {
    const fail = (t) => { if (errs.length < 6 && !errs.includes(t)) errs.push(t); };
    if (st.b.length !== C.n) fail('Board array has the wrong size.');
    for (let i = 0; i < C.n; i++) {
      const p = st.b[i];
      if (!p) continue;
      if (!C.pieces[p.t]) fail(`Unknown piece type "${p.t}" on the board.`);
      if (p.s !== 0 && p.s !== 1) fail('A piece has an invalid owner.');
      if (C.tile[i] === 1) fail(`A piece stands on a blocked square (${sqName(C, i)}).`);
      if (C.tile[i] === 2) fail(`A piece survived on a hazard square (${sqName(C, i)}).`);
    }
    for (const m of genMoves(C, st)) {
      if (m.ab && m.f < 0) continue;
      const p = st.b[m.f];
      if (!p || p.s !== st.turn) { fail('A move starts from an empty or enemy square.'); continue; }
      if (m.t < 0 || m.t >= C.n) { fail('A move lands off the board.'); continue; }
      const q = st.b[m.t];
      if (q && q.s === st.turn) fail('A move captures a friendly piece.');
      if (C.tile[m.t] === 1) fail('A move lands on a blocked square.');
      if (m.ab && q) fail('A teleport lands on an occupied square.');
    }
  }

  function perft(C, st, d) {
    if (d === 0) return 1;
    const ms = genMoves(C, st, { abilities: false });
    if (d === 1) return ms.length;
    let t = 0;
    for (const m of ms) { const ch = applyMove(C, st, m); t += ch.res ? 1 : perft(C, ch, d - 1); }
    return t;
  }

  function selfPlay(C, opt) {
    opt = opt || {};
    const games = opt.games || 20, cap = Math.min(opt.cap || 160, C.maxPlies);
    const rnd = rng32(opt.seed || 7);
    const rep = { games, wins: [0, 0], draws: 0, capped: 0, plies: 0, minPlies: 1e9, maxPlies: 0, branch: 0, branchN: 0, positions: 0, errors: [], reasons: {}, abilityUses: 0 };
    for (let g = 0; g < games; g++) {
      let st = initState(C);
      while (!st.res && st.ply < cap) {
        assertState(C, st, rep.errors);
        rep.positions++;
        const all = genMoves(C, st);
        if (!all.length) { st.res = outcome(C, st); break; }
        const normal = all.filter((m) => !m.ab && !(m.pr && false)), abil = all.filter((m) => m.ab && m.f >= 0);
        rep.branch += normal.length; rep.branchN++;
        let pool = normal.length ? normal : all;
        if (abil.length && rnd() < 0.05) { pool = abil; rep.abilityUses++; }
        else { const caps = pool.filter((m) => m.cap); if (caps.length && rnd() < 0.5) pool = caps; }
        st = applyMove(C, st, pool[Math.floor(rnd() * pool.length)]);
      }
      rep.plies += st.ply; rep.minPlies = Math.min(rep.minPlies, st.ply); rep.maxPlies = Math.max(rep.maxPlies, st.ply);
      const res = st.res;
      if (!res) rep.capped++;
      else { if (res.w === 0) rep.wins[0]++; else if (res.w === 1) rep.wins[1]++; else rep.draws++; rep.reasons[res.why] = (rep.reasons[res.why] || 0) + 1; }
    }
    rep.avgPlies = rep.plies / games;
    rep.avgBranch = rep.branchN ? rep.branch / rep.branchN : 0;
    const flags = [];
    if (rep.errors.length) flags.push({ level: 'bad', text: `The engine found ${rep.errors.length} invalid position${rep.errors.length > 1 ? 's' : ''}: ${rep.errors[0]}` });
    else flags.push({ level: 'ok', text: `No invalid positions in ${rep.positions} positions across ${games} games.` });
    const decisive = rep.wins[0] + rep.wins[1];
    if (rep.avgPlies < 6) flags.push({ level: 'warn', text: 'Games end extremely fast. One side may win almost immediately.' });
    if (decisive / games < 0.2) flags.push({ level: 'warn', text: `Only ${decisive} of ${games} random games had a winner. The win condition may be hard to reach.` });
    else flags.push({ level: 'ok', text: `${decisive} of ${games} random games reached a winner.` });
    if (decisive >= 6 && Math.abs(rep.wins[0] - rep.wins[1]) / decisive > 0.7) flags.push({ level: 'warn', text: `Random play favours ${rep.wins[0] > rep.wins[1] ? 'White' : 'Black'} heavily (${rep.wins[0]}:${rep.wins[1]}). The variant may be unbalanced.` });
    if (rep.avgBranch > 80) flags.push({ level: 'warn', text: `Very high branching (${rep.avgBranch.toFixed(0)} moves per position). The computer will play at reduced depth.` });
    rep.flags = flags;
    return rep;
  }

  // ---------- text: rulebook ----------
  function glyphOf(C, id) {
    const g = (C.pieces[id] && C.pieces[id].glyph) || STD[id] || id;
    return OUTLINE[g] || g;
  }
  function dirName(x, y) {
    const v = y > 0 ? 'forward' : y < 0 ? 'backward' : '', h = x > 0 ? 'right' : x < 0 ? 'left' : '';
    return v && h ? v + '-' + h : v || h;
  }
  function describeAtom(a) {
    const dirs = a.dirs, nd = dirs.length;
    const orth = dirs.every(([x, y]) => x === 0 || y === 0), diag = dirs.every(([x, y]) => Math.abs(x) === Math.abs(y));
    const mag = Math.max(Math.abs(a.d[0]), Math.abs(a.d[1]));
    let t;
    if (a.k === 'slide') {
      const where = nd === 4 && orth ? 'orthogonally' : nd === 4 && diag ? 'diagonally' : nd === 8 ? 'in all 8 directions' : dirs.map(([x, y]) => dirName(x, y)).join(' or ');
      t = `slides ${where}` + (a.range < 12 ? `, up to ${a.range} square${a.range > 1 ? 's' : ''}` : '');
    } else if ((orth || diag) && nd === 1) t = `steps ${mag} square${mag > 1 ? 's' : ''} ${dirName(dirs[0][0], dirs[0][1])}`;
    else if (nd === 4 && (orth || diag)) t = `steps ${mag} square${mag > 1 ? 's' : ''} ${orth ? 'orthogonally' : 'diagonally'}`;
    else if (nd === 1) t = `leaps (${Math.abs(dirs[0][0])},${Math.abs(dirs[0][1])}) ${dirName(dirs[0][0], dirs[0][1])}`;
    else t = `leaps (${Math.abs(a.d[0])},${Math.abs(a.d[1])}) in ${nd === 8 ? 'all 8 orientations' : nd + ' directions'}`;
    const tags = [];
    if (a.mode === 'move') tags.push('moves only'); else if (a.mode === 'capture') tags.push('captures only');
    if (a.k === 'slide' && a.jump) tags.push('jumps over pieces');
    if (a.first) tags.push('first move only');
    if (a.clear && a.k === 'leap') tags.push('path must be clear');
    return t + (tags.length ? ` (${tags.join(', ')})` : '');
  }
  function describeRule(C, r) {
    const nm = (id) => (C.pieces[id] ? C.pieces[id].name : id);
    if (r.type === 'promotion') return `${nm(r.piece)} reaching the far rank promotes to ${r.to.map(nm).join(' / ')}.`;
    if (r.type === 'transform_every') return `Every ${r.every}${r.every === 1 ? 'st' : r.every === 2 ? 'nd' : r.every === 3 ? 'rd' : 'th'} ply, ${r.who === 'both' ? 'all' : "the mover's"} ${nm(r.from)} pieces turn into ${nm(r.to)}.`;
    if (r.type === 'evolve_on_capture') return `${nm(r.piece)} evolves into ${nm(r.to)} after making a capture.`;
    if (r.type === 'respawn') return `A captured ${nm(r.piece)} returns to its starting square at the end of its owner's ${r.delay}${r.delay === 1 ? 'st' : r.delay === 2 ? 'nd' : r.delay === 3 ? 'rd' : 'th'} turn after capture (if the square is free).`;
    return '';
  }
  function describeWin(C, w) {
    if (w.type === 'capture_royal') return 'Capture the opponent’s royal piece. Check is not enforced.';
    if (w.type === 'eliminate') return 'Eliminate every enemy piece.';
    if (w.type === 'reach_rank') return `Move ${w.piece === '*' ? 'any piece' : C.pieces[w.piece] ? C.pieces[w.piece].name : w.piece} onto the opponent’s back rank.`;
    return `Capture ${w.n} enemy pieces first.`;
  }
  function rulebook(C) {
    const S = [];
    S.push({ title: 'Overview', lines: [`${C.spec.name}: ${C.W}×${C.H} board, White moves first.`, C.spec.description].filter(Boolean) });
    const tiles = [];
    const cnt = (v) => { let c = 0; for (let i = 0; i < C.n; i++) if (C.tile[i] === v) c++; return c; };
    if (cnt(1)) tiles.push(`${cnt(1)} blocked square${cnt(1) > 1 ? 's' : ''}: nothing can stand on or (unless it jumps) pass through them.`);
    if (cnt(2)) tiles.push(`${cnt(2)} hazard square${cnt(2) > 1 ? 's' : ''}: any piece that lands there is destroyed.`);
    if (cnt(3)) tiles.push(`${cnt(3) / 2} portal pair${cnt(3) > 2 ? 's' : ''}: landing on one warps the piece to its twin if that square is empty.`);
    if (tiles.length) S.push({ title: 'Board', lines: tiles });
    const pc = [];
    for (const id of Object.keys(C.pieces)) {
      const p = C.pieces[id];
      pc.push({ head: `${glyphOf(C, id)} ${p.name}${p.royal ? ' (royal)' : ''}  •  value ${p.val >= 1000 ? '∞' : p.val}`, items: p.atoms.length ? p.atoms.map((a) => describeAtom(a)) : ['Cannot move.'] });
    }
    S.push({ title: 'Pieces', pieces: pc });
    if (C.spec.rules.length) S.push({ title: 'Special rules', lines: C.spec.rules.map((r) => describeRule(C, r)).filter(Boolean) });
    if (C.abilities.length) S.push({ title: 'Abilities', lines: C.abilities.map((a) => a.kind === 'undo' ? `${a.label}: each player may take back their last move pair ${a.uses} time${a.uses > 1 ? 's' : ''}.` : `${a.label}: ${a.uses} use${a.uses > 1 ? 's' : ''} per player. Move ${a.pieces[0] === '*' ? 'any non-royal piece' : a.pieces.map((p) => C.pieces[p].name).join(' / ')} to any empty ${a.target === 'own_half' ? 'square in your half' : 'square'}. Counts as your turn.`) });
    S.push({ title: 'How to win', lines: C.win.map((w) => describeWin(C, w)).concat([`The game is drawn after ${C.maxPlies} plies${C.noMoves === 'lose' ? '. A player with no legal move loses.' : ' or when a player has no legal move.'}`]) });
    S.push({ title: 'Engine notes', lines: ['No castling or en passant in this prototype.', 'Moves are checked by a deterministic engine, never by generated code.'] });
    return S;
  }
  function features(C) {
    const f = [`${C.W}×${C.H}`];
    const t = (v) => { for (let i = 0; i < C.n; i++) if (C.tile[i] === v) return true; return false; };
    if (t(3)) f.push('portals'); if (t(2)) f.push('hazards'); if (t(1)) f.push('walls');
    if (C.abilities.some((a) => a.kind === 'teleport')) f.push('teleport');
    if (C.abilities.some((a) => a.kind === 'undo')) f.push('undo');
    if (C.transforms.length) f.push('shapeshift');
    if (Object.keys(C.respawn).length) f.push('respawn');
    if (C.evolves.length) f.push('evolve');
    if (C.win.some((w) => w.type !== 'capture_royal')) f.push('new goal');
    return f;
  }
  function moveText(C, st, m) {
    if (m.ab) { const a = C.abById[m.ab]; return a.kind === 'undo' ? 'undo' : `${st.b[m.f] ? st.b[m.f].t : ''}${sqName(C, m.f)}⇢${sqName(C, m.t)}`; }
    const p = st.b[m.f];
    return `${p ? p.t : ''}${sqName(C, m.f)}${m.cap ? 'x' : '-'}${sqName(C, m.t)}${m.pr ? '=' + m.pr : ''}`;
  }

  return { L, SIDE, STD, normalize, compile, initState, genMoves, applyMove, outcome, evaluate, aiMove, selfPlay, perft, rulebook, features, describeAtom, glyphOf, sqName, moveText, rng32, assertState };
});
