/* Preset variants and "What if?" mutators. Everything here is plain data or small pure functions. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RFP = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const sym = (k, a, b, extra) => Object.assign({ k, d: [a, b], sym: 'all' }, extra || {});

  const STD_PIECES = {
    P: { name: 'Pawn', value: 1, atoms: [
      { k: 'leap', d: [0, 1], mode: 'move' },
      { k: 'leap', d: [0, 2], mode: 'move', first: true, clear: true },
      { k: 'leap', d: [1, 1], sym: 'x', mode: 'capture' },
    ] },
    N: { name: 'Knight', value: 3, atoms: [sym('leap', 1, 2)] },
    B: { name: 'Bishop', value: 3.2, atoms: [sym('slide', 1, 1)] },
    R: { name: 'Rook', value: 5, atoms: [sym('slide', 1, 0)] },
    Q: { name: 'Queen', value: 9, atoms: [sym('slide', 1, 0), sym('slide', 1, 1)] },
    K: { name: 'King', royal: true, atoms: [sym('leap', 1, 0), sym('leap', 1, 1)] },
  };

  function classic() {
    return clone({
      name: 'Classic Chess', theme: 'classic',
      description: 'The familiar game, minus castling and en passant. Capture the king to win.',
      rows: ['rnbqkbnr', 'pppppppp', '........', '........', '........', '........', 'PPPPPPPP', 'RNBQKBNR'],
      pieces: STD_PIECES,
      rules: [{ type: 'promotion', piece: 'P', to: ['Q', 'R', 'B', 'N'] }],
      abilities: [], win: [{ type: 'capture_royal' }], maxPlies: 300,
    });
  }

  function camelCharge() {
    const s = classic();
    s.name = 'Camel Charge'; s.theme = 'experimental';
    s.description = 'Knights are camels that leap (1,3). Pawns also capture backwards and each side may teleport one pawn.';
    delete s.pieces.N;
    s.pieces.C = { name: 'Camel', glyph: '🐪', value: 3, atoms: [sym('leap', 1, 3)] };
    s.pieces.P.atoms.push({ k: 'leap', d: [1, -1], sym: 'x', mode: 'capture' });
    s.rows = s.rows.map((r) => r.replace(/N/g, 'C').replace(/n/g, 'c'));
    s.rules[0].to = ['Q', 'R', 'B', 'C'];
    s.abilities = [{ id: 'teleport', kind: 'teleport', label: 'Teleport a pawn', pieces: ['P'], uses: 1, target: 'empty' }];
    return s;
  }

  function shapeshifters() {
    const s = classic();
    s.name = 'Shapeshifters'; s.theme = 'fantasy';
    s.description = 'Every 5th ply bishops turn into knights, every 7th ply knights turn back. Captured pawns respawn after 2 turns.';
    s.rules.push({ type: 'transform_every', every: 5, from: 'B', to: 'N', who: 'both' });
    s.rules.push({ type: 'transform_every', every: 7, from: 'N', to: 'B', who: 'both' });
    s.rules.push({ type: 'respawn', piece: 'P', delay: 2 });
    return s;
  }

  function portalGarden() {
    const P = STD_PIECES;
    return clone({
      name: 'Portal Garden', theme: 'experimental',
      description: 'A 7×7 garden with portals, hazards and walls. Capture the king or walk yours to the far rank.',
      rows: ['rnbkbnr', 'ppppppp', '.1.^.2.', '.#...#.', '.2.^.1.', 'PPPPPPP', 'RNBKBNR'],
      pieces: { P: P.P, N: P.N, B: P.B, R: P.R, K: P.K },
      rules: [{ type: 'promotion', piece: 'P', to: ['R', 'B', 'N'] }],
      abilities: [], win: [{ type: 'capture_royal' }, { type: 'reach_rank', piece: 'K' }], maxPlies: 300,
    });
  }

  function pocketAmazons() {
    const P = STD_PIECES;
    return clone({
      name: 'Pocket Amazons', theme: 'competitive',
      description: 'A fast 5×6 game. The Amazon moves as a queen and a knight combined.',
      rows: ['rnakr', 'ppppp', '.....', '.....', 'PPPPP', 'RNAKR'],
      pieces: {
        P: { name: 'Pawn', value: 1, atoms: [{ k: 'leap', d: [0, 1], mode: 'move' }, { k: 'leap', d: [1, 1], sym: 'x', mode: 'capture' }] },
        N: P.N, R: P.R, K: P.K,
        A: { name: 'Amazon', glyph: 'A', value: 12, atoms: [sym('slide', 1, 0), sym('slide', 1, 1), sym('leap', 1, 2)] },
      },
      rules: [{ type: 'promotion', piece: 'P', to: ['A', 'R', 'N'] }],
      abilities: [{ id: 'undo', kind: 'undo', label: 'Undo your last move', pieces: [], uses: 1, target: 'empty' }],
      win: [{ type: 'capture_royal' }], maxPlies: 200,
    });
  }

  const PRESETS = [
    { id: 'classic', make: classic, tag: 'Baseline' },
    { id: 'camel', make: camelCharge, tag: 'Crowd favourite' },
    { id: 'shift', make: shapeshifters, tag: 'Chaotic' },
    { id: 'garden', make: portalGarden, tag: 'Board mechanics' },
    { id: 'amazon', make: pocketAmazons, tag: 'Quick game' },
  ];

  // ---------- "What if?" mutators: each takes a spec and returns a changed copy, or null if not applicable ----------
  const has = (s, id) => !!s.pieces[id];
  const rulesHave = (s, t, f) => s.rules.some((r) => r.type === t && (!f || f(r)));
  function emptyPair(s, y1, y2) {
    const rows = s.rows.map((r) => r.split(''));
    return rows[y1] && rows[y2] ? rows : null;
  }
  const MUTATORS = [
    { id: 'camel', label: 'Knights become camels', run(s) { if (!has(s, 'N')) return null; s.pieces.N.name = 'Camel'; s.pieces.N.glyph = '🐪'; s.pieces.N.atoms = [sym('leap', 1, 3)]; return s; } },
    { id: 'jump', label: 'Bishops jump over pieces', run(s) { if (!has(s, 'B')) return null; let c = false; s.pieces.B.atoms.forEach((a) => { if (a.k === 'slide' && !a.jump) { a.jump = true; c = true; } }); return c ? s : null; } },
    { id: 'tele', label: 'Each side may teleport a pawn once', run(s) { if (!has(s, 'P') || s.abilities.some((a) => a.kind === 'teleport')) return null; s.abilities.push({ id: 'teleport', kind: 'teleport', label: 'Teleport a pawn', pieces: ['P'], uses: 1, target: 'empty' }); return s; } },
    { id: 'undo', label: 'One undo per player', run(s) { if (s.abilities.some((a) => a.kind === 'undo')) return null; s.abilities.push({ id: 'undo', kind: 'undo', label: 'Undo your last move', pieces: [], uses: 1, target: 'empty' }); return s; } },
    { id: 'zombie', label: 'Captured pawns respawn', run(s) { if (!has(s, 'P') || rulesHave(s, 'respawn')) return null; s.rules.push({ type: 'respawn', piece: 'P', delay: 2 }); return s; } },
    { id: 'shape', label: 'Bishops and knights swap shape', run(s) { if (!has(s, 'B') || !has(s, 'N') || rulesHave(s, 'transform_every')) return null; s.rules.push({ type: 'transform_every', every: 5, from: 'B', to: 'N', who: 'both' }, { type: 'transform_every', every: 7, from: 'N', to: 'B', who: 'both' }); return s; } },
    { id: 'hill', label: 'Kings can win by reaching the far rank', run(s) { const k = Object.keys(s.pieces).find((i) => s.pieces[i].royal); if (!k || s.win.some((w) => w.type === 'reach_rank')) return null; s.win.push({ type: 'reach_rank', piece: k }); if (!s.win.some((w) => w.type === 'capture_royal')) s.win.push({ type: 'capture_royal' }); return s; } },
    { id: 'hazard', label: 'Add hazard squares', run(s) { const rows = s.rows.map((r) => r.split('')); const h = rows.length, w = rows[0].length; const ys = [Math.floor(h / 2) - 1, Math.floor(h / 2)]; let c = 0; for (const y of ys) { for (const x of [Math.floor(w / 3), w - 1 - Math.floor(w / 3)]) if (rows[y] && rows[y][x] === '.') { rows[y][x] = '^'; c++; } } if (!c) return null; s.rows = rows.map((r) => r.join('')); return s; } },
    { id: 'portal', label: 'Add a pair of portals', run(s) { const rows = s.rows.map((r) => r.split('')); const h = rows.length, w = rows[0].length; const y1 = Math.floor(h / 2) - 1, y2 = Math.floor(h / 2); const x1 = 0, x2 = w - 1; if (!rows[y1] || !rows[y2] || rows[y1][x1] !== '.' || rows[y2][x2] !== '.') return null; if (s.rows.join('').includes('9')) return null; rows[y1][x1] = '9'; rows[y2][x2] = '9'; s.rows = rows.map((r) => r.join('')); return s; } },
    { id: 'evolve', label: 'Pawns evolve into knights after capturing', run(s) { if (!has(s, 'P') || !has(s, 'N') || rulesHave(s, 'evolve_on_capture')) return null; s.rules.push({ type: 'evolve_on_capture', piece: 'P', to: 'N' }); return s; } },
    { id: 'back', label: 'Pawns capture backwards', run(s) { if (!has(s, 'P') || s.pieces.P.atoms.some((a) => a.d[1] < 0)) return null; s.pieces.P.atoms.push({ k: 'leap', d: [1, -1], sym: 'x', mode: 'capture' }); return s; } },
  ];

  function mutate(spec, id, rnd) {
    rnd = rnd || Math.random;
    const pool = id ? MUTATORS.filter((m) => m.id === id) : MUTATORS.slice().sort(() => rnd() - 0.5);
    for (const m of pool) {
      const out = m.run(clone(spec));
      if (out) { out.description = (out.description ? out.description + ' ' : '') + 'Mod: ' + m.label + '.'; out.description = out.description.slice(0, 240); return { spec: out, label: m.label }; }
    }
    return null;
  }

  return { PRESETS, MUTATORS, classic, mutate, clone };
});
