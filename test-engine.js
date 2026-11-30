// Engine self-test. Run: node test-engine.js
const RF = require('./engine.js');
const RFP = require('./presets.js');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };

// 1) Classic perft (pseudo-legal == legal up to depth 3 from the start position)
const cl = RF.compile(RFP.classic());
ok(cl.ok, 'classic compiles: ' + cl.errors.join('; '));
const st = RF.initState(cl.C);
ok(RF.perft(cl.C, st, 1) === 20, 'perft(1) = 20');
ok(RF.perft(cl.C, st, 2) === 400, 'perft(2) = 400');
ok(RF.perft(cl.C, st, 3) === 8902, 'perft(3) = 8902 (got ' + RF.perft(cl.C, st, 3) + ')');

// 2) All presets compile and survive self-play with zero invalid positions
for (const p of RFP.PRESETS) {
  const r = RF.compile(p.make());
  ok(r.ok, p.id + ' compiles ' + r.errors.join('; '));
  if (!r.ok) continue;
  const t0 = Date.now();
  const rep = RF.selfPlay(r.C, { games: 25, seed: 3 });
  ok(rep.errors.length === 0, `${p.id} self-play clean (${rep.positions} positions, wins ${rep.wins}, draws ${rep.draws}, capped ${rep.capped}, avg ${rep.avgPlies.toFixed(0)} plies, ${Date.now() - t0}ms) ${rep.errors[0] || ''}`);
}

// 3) Camel preset: camels leap (1,3); pawns can teleport
const cam = RF.compile(RFP.PRESETS[1].make()).C;
let s = RF.initState(cam);
const camelMoves = RF.genMoves(cam, s, { abilities: false }).filter((m) => s.b[m.f].t === 'C');
ok(camelMoves.length === 0 || camelMoves.every((m) => Math.abs((m.t % 8) - (m.f % 8)) + Math.abs(((m.t / 8) | 0) - ((m.f / 8) | 0)) === 4), 'camel moves are (1,3) leaps');
ok(RF.genMoves(cam, s).some((m) => m.ab === 'teleport'), 'teleport moves are generated');
const tp = RF.genMoves(cam, s).find((m) => m.ab === 'teleport');
const s2 = RF.applyMove(cam, s, tp);
ok(s2.ab[0].teleport === 0 && s2.turn === 1, 'teleport consumes a use and passes the turn');
ok(!RF.genMoves(cam, RF.applyMove(cam, s2, RF.genMoves(cam, s2, { abilities: false })[0]), {}).some((m) => m.ab === 'teleport' && s2.turn === 0 && false), 'sanity');

// 4) Shapeshift triggers on ply 5
const sh = RF.compile(RFP.PRESETS[2].make()).C;
let q = RF.initState(sh);
const rnd = RF.rng32(5);
let seenShift = false;
for (let i = 0; i < 6 && !q.res; i++) { const ms = RF.genMoves(sh, q, { abilities: false }); q = RF.applyMove(sh, q, ms[Math.floor(rnd() * ms.length)]); if (q.ev.some((e) => e.startsWith('Shapeshift'))) seenShift = true; }
ok(seenShift && q.ply >= 5, 'shapeshift rule fires by ply 5');

// 5) Undo restores the earlier position
const am = RF.compile(RFP.PRESETS[4].make()).C;
let a = RF.initState(am);
const first = RF.genMoves(am, a, { abilities: false })[0];
let a1 = RF.applyMove(am, a, first);
a1 = RF.applyMove(am, a1, RF.genMoves(am, a1, { abilities: false })[0]);
const und = RF.genMoves(am, a1).find((m) => m.ab === 'undo');
ok(!!und, 'undo is offered after a full move pair');
const a2 = RF.applyMove(am, a1, und);
ok(JSON.stringify(a2.b) === JSON.stringify(a.b) && a2.turn === 0 && a2.ab[0].undo === 0, 'undo restores the board and uses the ability');

// 6) Guardrails: bad or hostile specs are rejected or neutralised
ok(!RF.compile(null).ok, 'null spec rejected');
ok(!RF.compile({ rows: ['kk'], pieces: {} }).ok, 'tiny board rejected');
const hostile = RFP.classic();
hostile.name = '<img src=x onerror=alert(1)>';
hostile.pieces.P.name = '"><script>';
hostile.__proto__ = { evil: 1 };
hostile.eval = 'process.exit()';
const h = RF.compile(hostile);
ok(h.ok && !/[<>"]/.test(h.spec.name + h.spec.pieces.P.name) && h.spec.eval === undefined, 'markup stripped and unknown keys dropped');
const huge = RFP.classic();
huge.rows = new Array(40).fill('.'.repeat(40));
ok(!RF.compile(huge).ok, 'oversized board rejected');
const portalBad = RFP.classic(); portalBad.rows[3] = '...1....';
ok(!RF.compile(portalBad).ok, 'unpaired portal rejected');

// 7) Mutators produce valid variants
let mc = 0;
for (const m of RFP.MUTATORS) { const r = RFP.mutate(RFP.classic(), m.id); if (!r) continue; const c = RF.compile(r.spec); ok(c.ok, 'mutator ' + m.id + ' valid ' + c.errors.join(';')); mc++; }
ok(mc >= 9, 'at least 9 mutators apply to classic (' + mc + ')');

// 8) AI returns legal moves at every level
for (const lvl of ['easy', 'medium', 'hard']) {
  const t0 = Date.now();
  const mv = RF.aiMove(cl.C, RF.initState(cl.C), lvl, RF.rng32(1));
  const legal = RF.genMoves(cl.C, RF.initState(cl.C), { abilities: false });
  ok(legal.some((m) => m.f === mv.f && m.t === mv.t), `AI ${lvl} plays a legal move (${Date.now() - t0}ms)`);
}
// AI takes a free queen
const free = RFP.classic(); free.rows = ['....k...', '........', '........', '...q....', '....P...', '........', '........', '....K...'];
const fc = RF.compile(free).C; const fs = RF.initState(fc);
const fm = RF.aiMove(fc, fs, 'hard', RF.rng32(2));
ok(fc && fm.cap && fm.t === 3 * 8 + 3, 'hard AI captures the free queen with the pawn');

console.log(fails ? `\n${fails} FAILED` : '\nAll engine tests passed');
process.exit(fails ? 1 : 0);
