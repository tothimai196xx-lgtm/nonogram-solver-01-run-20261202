// Nonogram solver: exact line propagation (forward/backward DP over block
// placements) to a fixed point, then deterministic depth-first search that
// branches on one cell of the most constrained line. No clock reads, no
// randomness: every work budget is a count of line solves, so two runs write
// identical bytes. Unknown cells fall back to '.' so every instance is
// always answered in the stated format.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Work budgets per puzzle, counted in line-solve calls (deterministic, not
// time). Reset per puzzle so one hard puzzle cannot starve the rest. The
// 60-70 tier gets a small budget: full probing barely moves those puzzles
// (measured on 30 drawn instances), so the time is better kept as margin
// under the 60 s wall than spent on them.
let calls = 0;
let callLimit = 180000;
let probeLimit = 140000;
let curLimit = callLimit;

type Grid = Int8Array; // -1 unknown, 0 empty, 1 filled

// Scratch reused by every line solve (single-threaded, no reentrancy).
const F = new Uint8Array(71 * 36);
const S = new Uint8Array(71 * 36);
const DIFF = new Int16Array(71);
const BAD = new Int16Array(71);
const LINE = new Int8Array(70);
const OUT = new Int8Array(70);

// Solve one line in place in `known` (length n, values -1/0/1) against its
// clue. Returns false when no placement fits the known cells, otherwise
// writes every forced cell into `out` (same layout as `known`, -1 = still
// free) and returns true.
function lineSolve(clue: number[], known: Int8Array, n: number, out: Int8Array): boolean {
  calls++;
  const m = clue.length;
  const w = m + 1;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { F[i * w + j] = 0; S[i * w + j] = 0; }
  // bad[i] = number of cells among known[0..i) that cannot be filled.
  BAD[0] = 0;
  for (let i = 0; i < n; i++) BAD[i + 1] = BAD[i] + (known[i] === 0 ? 1 : 0);
  const segOk = (s: number, len: number): boolean => BAD[s + len] - BAD[s] === 0;
  F[0] = 1;
  for (let i = 1; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (known[i - 1] !== 1 && F[(i - 1) * w + j]) F[i * w + j] = 1;
      if (j > 0) {
        const L = clue[j - 1]!;
        if (i >= L && segOk(i - L, L)) {
          if (i - L === 0) {
            if (j - 1 === 0) F[i * w + j] = 1;
          } else if (known[i - L - 1] !== 1 && F[(i - L - 1) * w + j - 1]) {
            F[i * w + j] = 1;
          }
        }
      }
    }
  }
  if (!F[n * w + m]) return false;
  S[n * w + m] = 1;
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i < n && known[i] !== 1 && S[(i + 1) * w + j]) S[i * w + j] = 1;
      if (j < m) {
        const L = clue[j]!;
        if (i + L <= n && segOk(i, L)) {
          if (i + L === n) {
            if (j + 1 === m) S[i * w + j] = 1;
          } else if (known[i + L] !== 1 && S[(i + L + 1) * w + j + 1]) {
            S[i * w + j] = 1;
          }
        }
      }
    }
  }
  // DIFF marks, for each cell, whether some feasible block covers it.
  for (let p = 0; p <= n; p++) DIFF[p] = 0;
  for (let j = 0; j < m; j++) {
    const L = clue[j]!;
    for (let s = 0; s + L <= n; s++) {
      if (!segOk(s, L)) continue;
      if (s === 0 ? j !== 0 : known[s - 1] === 1 || !F[(s - 1) * w + j]) continue;
      const e = s + L - 1;
      if (e === n - 1 ? j !== m - 1 : known[e + 1] === 1 || !S[(e + 2) * w + j + 1]) continue;
      DIFF[s]++;
      DIFF[s + L]--;
    }
  }
  let cover = 0;
  for (let p = 0; p < n; p++) {
    cover += DIFF[p];
    out[p] = known[p];
    if (known[p] !== -1) continue;
    let emptyOk = false;
    for (let j = 0; j <= m; j++) {
      if (F[p * w + j] && S[(p + 1) * w + j]) { emptyOk = true; break; }
    }
    if (!emptyOk) out[p] = 1;
    else if (cover === 0) out[p] = 0;
  }
  return true;
}

interface Puzzle { W: number; H: number; rows: number[][]; cols: number[][]; }

function parse(text: string): Puzzle {
  const ls = text.trim().split('\n');
  const [W, H] = ls[0]!.split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    W: W!, H: H!,
    rows: ls.slice(1, 1 + H!).map(clue),
    cols: ls.slice(1 + H!, 1 + H! + W!).map(clue),
  };
}

// Propagate one grid to a fixed point, starting from the given dirty lines
// (null = every line, used at the root; a child only needs the row and the
// column of the cell it set, the rest was already at a fixed point).
// Returns [status, unknown]: 1 solved, 0 stuck, -1 dead, -2 budget spent.
function propagate(p: Puzzle, g: Grid, seed: number[] | null, unknown: number): [number, number] {
  const { W, H } = p;
  const q: number[] = [];
  const inQ = new Uint8Array(W + H);
  const push = (id: number) => { if (!inQ[id]) { inQ[id] = 1; q.push(id); } };
  if (seed) { for (const id of seed) push(id); }
  else {
    for (let y = 0; y < H; y++) push(y);
    for (let x = 0; x < W; x++) push(H + x);
  }
  const line = LINE;
  const out = OUT;
  let head = 0;
  while (head < q.length) {
    const id = q[head++]!;
    inQ[id] = 0;
    const isRow = id < H;
    const idx = isRow ? id : id - H;
    const clue = isRow ? p.rows[idx]! : p.cols[idx]!;
    const n = isRow ? W : H;
    let unk = 0;
    for (let k = 0; k < n; k++) {
      line[k] = g[isRow ? idx * W + k : k * W + idx]!;
      if (line[k] === -1) unk++;
    }
    if (unk === 0) continue;
    if (!lineSolve(clue, line, n, out)) return [-1, unknown];
    for (let k = 0; k < n; k++) {
      if (out[k] === -1 || line[k] !== -1) continue;
      const pos = isRow ? idx * W + k : k * W + idx;
      g[pos] = out[k]!;
      unknown--;
      push(isRow ? H + k : k);
    }
    if (calls > curLimit) return [-2, unknown];
  }
  return [unknown === 0 ? 1 : 0, unknown];
}

let nodes = 0;

// Most constrained line (fewest unknown cells) and its unknown cells.
function pickLine(p: Puzzle, g: Grid): { row: number; col: number; cells: number[] } {
  const { W, H } = p;
  let bestLen = 1e9, bestRow = -1, bestCol = -1;
  for (let y = 0; y < H; y++) {
    let u = 0;
    for (let x = 0; x < W; x++) if (g[y * W + x] === -1) u++;
    if (u > 0 && u < bestLen) { bestLen = u; bestRow = y; bestCol = -1; }
  }
  for (let x = 0; x < W; x++) {
    let u = 0;
    for (let y = 0; y < H; y++) if (g[y * W + x] === -1) u++;
    if (u > 0 && u < bestLen) { bestLen = u; bestRow = -1; bestCol = x; }
  }
  const cells: number[] = [];
  if (bestRow >= 0) {
    for (let x = 0; x < W; x++) if (g[bestRow * W + x] === -1) cells.push(bestRow * W + x);
  } else {
    for (let y = 0; y < H; y++) if (g[y * W + bestCol] === -1) cells.push(y * W + bestCol);
  }
  return { row: bestRow, col: bestCol, cells };
}

function search(p: Puzzle, g: Grid, seed: number[] | null, unknown: number): Grid | null {
  const { W, H } = p;
  let cur = g, unk = unknown, sd = seed;
  for (;;) {
    const [st, u2] = propagate(p, cur, sd, unk);
    if (st === 1) return cur;
    if (st !== 0) return null;
    unk = u2;
    if (++nodes > 5000 || calls > callLimit) return null;
    const { cells } = pickLine(p, cur);
    const cell = cells[0]!;
    const cy = Math.floor(cell / W), cx = cell % W;
    for (const v of [1, 0]) {
      const g2 = cur.slice();
      g2[cell] = v;
      const r = search(p, g2, [cy, H + cx], unk - 1);
      if (r) return r;
      if (calls > callLimit) return null;
    }
    return null;
  }
}

// Full probing at the root: try every unknown cell both ways. A trial that
// dies forces the other value (adopting the surviving trial's whole grid);
// cells both surviving trials agree on are forced too. Repeats passes
// until one moves nothing. Returns [status, unknown]: 1 solved, 0 stuck,
// -1 dead, -2 budget spent. The idea is the standard probing step; the
// code below is written for this solver.
function fullProbe(p: Puzzle, g: Grid, unknown: number): [number, number] {
  curLimit = probeLimit;
  try {
  const { W, H } = p;
  let unk = unknown;
  for (;;) {
    let moved = false;
    for (let cell = 0; cell < g.length; cell++) {
      if (g[cell] !== -1) continue;
      if (calls > probeLimit) return [-2, unk];
      const cy = Math.floor(cell / W), cx = cell % W;
      const a = g.slice();
      a[cell] = 1;
      const [sa, ua] = propagate(p, a, [cy, H + cx], unk - 1);
      if (sa === -2) return [-2, unk];
      if (sa === 1) { g.set(a); return [1, 0]; }
      const b = g.slice();
      b[cell] = 0;
      const [sb, ub] = propagate(p, b, [cy, H + cx], unk - 1);
      if (sb === -2) return [-2, unk];
      if (sb === 1) { g.set(b); return [1, 0]; }
      if (sa === -1 && sb === -1) return [-1, unk];
      if (sa === -1) { g.set(b); unk = ub; moved = true; continue; }
      if (sb === -1) { g.set(a); unk = ua; moved = true; continue; }
      // Both trials live: keep what they agree on.
      const dirty: number[] = [];
      const mark = new Uint8Array(W + H);
      const touch = (id: number) => { if (!mark[id]) { mark[id] = 1; dirty.push(id); } };
      let agree = 0;
      for (let i = 0; i < g.length; i++) {
        if (g[i] === -1 && a[i] !== -1 && a[i] === b[i]) {
          g[i] = a[i]!;
          unk--;
          agree++;
          touch(Math.floor(i / W));
          touch(H + (i % W));
        }
      }
      if (agree > 0) {
        moved = true;
        const [sr, ur] = propagate(p, g, dirty, unk);
        unk = ur;
        if (sr === 1) return [1, 0];
        if (sr !== 0) return [sr, unk];
      }
    }
    if (!moved) break;
  }
  return [0, unk];
  } finally { curLimit = callLimit; }
}

function solvePuzzle(p: Puzzle): Grid {
  nodes = 0;
  calls = 0;
  if (p.W * p.H >= 3600) { callLimit = 60000; probeLimit = 45000; }
  else { callLimit = 180000; probeLimit = 140000; }
  curLimit = callLimit;
  const g = new Int8Array(p.W * p.H).fill(-1);
  const [st, unk] = propagate(p, g, null, p.W * p.H);
  if (st === 1) return g;
  if (st === 0) {
    const [ps, pu] = fullProbe(p, g, unk);
    if (ps === 1) return g;
    if (ps === 0 || ps === -2) {
      const done = search(p, g, null, pu);
      if (done) return done;
    }
  }
  return g;
}

for (const id of readdirSync(I).sort()) {
  const p = parse(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const g = solvePuzzle(p);
  const lines: string[] = [];
  for (let y = 0; y < p.H; y++) {
    let s = '';
    for (let x = 0; x < p.W; x++) s += g[y * p.W + x] === 1 ? '#' : '.';
    lines.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
}
