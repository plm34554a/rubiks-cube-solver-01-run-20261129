// Two-phase Rubik's Cube solver, written from scratch in this session.
//
// Herbert Kociemba's two-phase algorithm, implemented here in my own code:
// phase 1 searches (iterative deepening, pruned by orientation/slice tables)
// for a move sequence that brings the cube into the subgroup G1 where all
// corners and edges are oriented and the four middle-slice edges sit in the
// slice; phase 2 finishes inside G1 using only quarter turns of U/D and
// half turns of R/F/L/B, pruned by permutation tables. The search counts
// nodes, never the clock, so two runs on the same set write identical bytes.
//
// Usage: node main.ts  (reads $MAKEFUN_INPUT_DIR or /input, writes
// $MAKEFUN_OUTPUT_DIR or /output, one solution.txt per instance id.)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cube model
//
// Facelet string: Kociemba order, faces U R F D L B, nine facelets each.
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges UR UF UL UB DR DF
// DL DB FR FL BL BR (0..11). A cubie state is cp/co (8 corners) + ep/eo
// (12 edges); applying a face turn sends the cubie at slot m.cp[i] to slot
// i, adding m.co[i] / m.eo[i] to its orientation.

const FACES = 'URFDLB';

// The six clockwise quarter turns, as cubie permutations + orientation deltas.
const BASIC: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Facelet indices (0-based) of each corner / edge slot, in the order the
// piece's own colours list them. Corner slot i's primary facelet is the one
// carrying U or D on the solved cube; edge slot i's first facelet likewise.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Apply one clockwise quarter turn of face f (0..5) to the cubie state.
function applyQuarter(c: Cubie, f: number): void {
  const b = BASIC[f];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[b.cp[i]]; co[i] = (c.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[b.ep[i]]; eo[i] = (c.eo[b.ep[i]] + b.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

// Apply move m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter).
function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyQuarter(c, f);
}

// Parse a 54-letter facelet string into cubie form, or null if invalid.
function parseFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// The inverse cube: solving it and inverting the move sequence solves the
// original. Its search tree differs from the forward one, so the shorter of
// the two answers wins.
function invertCubie(c: Cubie): Cubie {
  const inv = solvedCubie();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

// Invert a move sequence: reverse the order, invert each move.
function invertMoves(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    const p = m % 3;
    out[i] = (m / 3 | 0) * 3 + (p === 1 ? 1 : 2 - p);
  }
  return out;
}

// ------------------------------------------------------------------ combinatorics
//
// A subset coordinate for the pieces lo..hi (k of them) among n slots:
//   coord = combinationIndex * k! + permutationIndex
// combinationIndex ranks the sorted slot positions (combinadic), and
// permutationIndex is the Lehmer code of the pieces in slot order.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function combIndex(pos: number[]): number {
  let idx = 0;
  for (let i = 0; i < pos.length; i++) idx += cnk(pos[i], i + 1);
  return idx;
}

function combPositions(idx: number, k: number, n: number): number[] {
  const pos = new Array<number>(k);
  for (let i = k - 1; i >= 0; i--) {
    let q = n - 1;
    while (cnk(q, i + 1) > idx) q--;
    pos[i] = q;
    idx -= cnk(q, i + 1);
  }
  return pos;
}

function permIndex(digits: number[]): number {
  const k = digits.length;
  const used = new Array<boolean>(k).fill(false);
  let idx = 0;
  for (let i = 0; i < k; i++) {
    let smaller = 0;
    for (let v = 0; v < digits[i]; v++) if (!used[v]) smaller++;
    idx = idx * (k - i) + smaller;
    used[digits[i]] = true;
  }
  return idx;
}

function permDigits(idx: number, k: number): number[] {
  const avail: number[] = [];
  for (let v = 0; v < k; v++) avail.push(v);
  const out = new Array<number>(k);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    out[i] = avail.splice(d, 1)[0];
  }
  return out;
}

// Coordinate of the pieces lo..hi in `perm` (n slots), everything else ignored.
function subsetGet(perm: number[], n: number, lo: number, hi: number): number {
  const k = hi - lo + 1;
  const pos: number[] = [];
  const pieces: number[] = [];
  for (let s = 0; s < n; s++) {
    const p = perm[s];
    if (p >= lo && p <= hi) { pos.push(s); pieces.push(p - lo); }
  }
  return combIndex(pos) * FACT[k] + permIndex(pieces);
}

// Write a subset coordinate into `perm`: the subset pieces go to the chosen
// slots (in permutation order); the remaining pieces fill the other slots in
// increasing order, so the result is a genuine permutation.
function subsetSet(perm: number[], n: number, lo: number, hi: number, idx: number): void {
  const k = hi - lo + 1;
  const a = (idx / FACT[k]) | 0;
  const b = idx % FACT[k];
  const pos = combPositions(a, k, n);
  const digs = permDigits(b, k);
  const inPos = new Set<number>(pos);
  const comp: number[] = [];
  for (let p = 0; p < n; p++) if (p < lo || p > hi) comp.push(p);
  let ci = 0;
  for (let s = 0; s < n; s++) {
    if (inPos.has(s)) {
      let pi = 0;
      while (pos[pi] !== s) pi++;
      perm[s] = lo + digs[pi];
    } else {
      perm[s] = comp[ci++];
    }
  }
}

// ------------------------------------------------------------------ coordinates
//
// twist: corner orientations of corners 0..6, base 3 (2187).
// flip:  edge orientations of edges 0..10, base 2 (2048).
// sliceComb: which 4 of the 12 edge slots hold the slice edges FR FL BL BR (495).
// slicePerm: permutation of the slice edges inside the slice slots (24).
// urfToDlf: corners 0..5 among the 8 corner slots (20160).
// urToDf:   edges 0..5 among the 12 edge slots (20160).

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_SPERM = 24;
const N_SLICE_FULL = 11880;
const N_URF = 20160;
const N_URDF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;

function twistGet(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function twistSet(c: Cubie, v: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const o = v % 3;
    v = (v / 3) | 0;
    c.co[i] = o;
    parity += o;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function flipGet(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function flipSet(c: Cubie, v: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const o = v % 2;
    v = (v / 2) | 0;
    c.eo[i] = o;
    parity += o;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
}
function sliceCombGet(c: Cubie): number {
  return (subsetGet(c.ep, 12, 8, 11) / 24) | 0;
}
function sliceCombSet(c: Cubie, v: number): void {
  subsetSet(c.ep, 12, 8, 11, v * 24);
}
// Combined slice coordinate: sliceComb * 24 + slicePerm (11880). Its move
// table is defined for all 18 moves, so phase 1 can carry it and hand the
// exact slice permutation to phase 2.
function sliceFullGet(c: Cubie): number {
  return subsetGet(c.ep, 12, 8, 11);
}
function sliceFullSet(c: Cubie, v: number): void {
  subsetSet(c.ep, 12, 8, 11, v);
}
function slicePermGet(c: Cubie): number {
  return permIndex([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
}
function slicePermSet(c: Cubie, v: number): void {
  const d = permDigits(v, 4);
  for (let i = 0; i < 12; i++) c.ep[i] = i;
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + d[i];
}
function urfGet(c: Cubie): number {
  return subsetGet(c.cp, 8, 0, 5);
}
function urfSet(c: Cubie, v: number): void {
  subsetSet(c.cp, 8, 0, 5, v);
}
// URtoDF: edges 0..5 among the eight U/D slots (0..7), 20160. This is only
// meaningful once the slice edges sit in the slice (phase 2), because only
// then are pieces 0..5 exactly the ones in slots 0..7; under phase-2 moves
// they stay there, so its move table is built for those moves alone.
function urdfGet(c: Cubie): number {
  const pos: number[] = [];
  const pieces: number[] = [];
  for (let s = 0; s < 8; s++) {
    const p = c.ep[s];
    if (p <= 5) { pos.push(s); pieces.push(p); }
  }
  return combIndex(pos) * FACT[6] + permIndex(pieces);
}
function urdfSet(c: Cubie, v: number): void {
  const a = (v / FACT[6]) | 0;
  const b = v % FACT[6];
  const pos = combPositions(a, 6, 8);
  const digs = permDigits(b, 6);
  const inPos = new Set<number>(pos);
  let ci = 0;
  for (let s = 0; s < 8; s++) {
    if (inPos.has(s)) {
      let pi = 0;
      while (pos[pi] !== s) pi++;
      c.ep[s] = digs[pi];
    } else {
      c.ep[s] = 6 + ci++;
    }
  }
  for (let s = 8; s < 12; s++) c.ep[s] = s;
}
// URtoUL / UBtoDF: edges 0..2 and 3..5 among all 12 edge slots (1320 each).
// These stay meaningful under every move, so phase 1 tracks them and the
// phase-2 URtoDF coordinate is merged from them at the G1 state.
function urtoulGet(c: Cubie): number {
  return subsetGet(c.ep, 12, 0, 2);
}
function urtoulSet(c: Cubie, v: number): void {
  subsetSet(c.ep, 12, 0, 2, v);
}
function ubtodfGet(c: Cubie): number {
  return subsetGet(c.ep, 12, 3, 5);
}
function ubtodfSet(c: Cubie, v: number): void {
  subsetSet(c.ep, 12, 3, 5, v);
}
// Merge the two half coordinates into URtoDF at a G1 state, where pieces
// 0..5 sit in slots 0..7 and the two position sets are disjoint.
function mergeUrdf(urtoul: number, ubtodf: number): number {
  const posA = combPositions((urtoul / 6) | 0, 3, 12);
  const digA = permDigits(urtoul % 6, 3);
  const posB = combPositions((ubtodf / 6) | 0, 3, 12);
  const digB = permDigits(ubtodf % 6, 3);
  const posAll: number[] = [];
  const pieces: number[] = [];
  let i = 0;
  let j = 0;
  while (i < 3 || j < 3) {
    if (j === 3 || (i < 3 && posA[i] < posB[j])) { posAll.push(posA[i]); pieces.push(digA[i]); i++; }
    else { posAll.push(posB[j]); pieces.push(3 + digB[j]); j++; }
  }
  return combIndex(posAll) * FACT[6] + permIndex(pieces);
}
function cornerParity(c: Cubie): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ move tables
//
// Each table maps (coordinate, move) -> new coordinate, built once by
// setting the coordinate into a solved cube, turning it, and reading the
// coordinate back. Moves are numbered face*3 + power (0 quarter, 1 half,
// 2 counter-quarter); phase 2 uses only U U2 U' R2 F2 D D2 D' L2 B2.

const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (6 = start): never the same
// face twice running, and opposite faces only in the order U D, R L, F B,
// which keeps commuting pairs from being searched twice.
function allowedMoves(last: number, moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last < 7; last++) {
  NEXT1.push(allowedMoves(last, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]));
  NEXT2.push(allowedMoves(last, MOVES2));
}

// Parity change of the corner permutation under each move (0 even, 1 odd).
const MOVE_PARITY: number[] = [];
for (let m = 0; m < 18; m++) {
  const c = solvedCubie();
  applyMove(c, m);
  MOVE_PARITY.push(cornerParity(c));
}

function buildMoveTable(
  size: number,
  set: (c: Cubie, v: number) => void,
  get: (c: Cubie) => number,
  moves: number[],
): Int32Array {
  const table = new Int32Array(size * 18);
  const c = solvedCubie();
  for (let i = 0; i < size; i++) {
    for (const m of moves) {
      // Reset to solved, set the coordinate, turn, read back.
      const fresh = solvedCubie();
      set(fresh, i);
      applyMove(fresh, m);
      table[i * 18 + m] = get(fresh);
    }
  }
  return table;
}

type Tables = {
  twist: Int32Array;
  flip: Int32Array;
  sliceComb: Int32Array;
  sliceFull: Int32Array;
  slicePerm: Int32Array;
  urf: Int32Array;
  urdf: Int32Array;
  urtoul: Int32Array;
  ubtodf: Int32Array;
  // Pruning tables: -1 unknown during build, then 0..max depth.
  pruneTwist: Int8Array;
  pruneFlip: Int8Array;
  pruneUrf: Int8Array;
  pruneUrdf: Int8Array;
};

// Breadth-first distances from `start` under `moves`; next(i, m) is the successor.
function buildPrune(size: number, start: number, moves: number[], next: (i: number, m: number) => number): Int8Array {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (dist[j] === -1) {
        dist[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return dist;
}

function buildTables(): Tables {
  const twist = buildMoveTable(N_TWIST, twistSet, twistGet, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  const flip = buildMoveTable(N_FLIP, flipSet, flipGet, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  const sliceComb = buildMoveTable(N_SLICE, sliceCombSet, sliceCombGet, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  const sliceFull = buildMoveTable(N_SLICE_FULL, sliceFullSet, sliceFullGet, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  const slicePerm = buildMoveTable(N_SPERM, slicePermSet, slicePermGet, MOVES2);
  const urf = buildMoveTable(N_URF, urfSet, urfGet, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  // URtoDF is only defined inside G1, so its move table covers phase-2 moves.
  const urdf = buildMoveTable(N_URDF, urdfSet, urdfGet, MOVES2);
  const urtoul = buildMoveTable(N_URTOUL, urtoulSet, urtoulGet, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  const ubtodf = buildMoveTable(N_UBTODF, ubtodfSet, ubtodfGet, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);

  // Phase-1 pruning: (twist, slice) and (flip, slice), index = coord*495 + slice.
  // The solved state's slice combination is 494 (slots {8,9,10,11} are the
  // last combination in combinadic order), so the BFS starts there, not at 0.
  const pruneTwist = buildPrune(N_TWIST * N_SLICE, N_SLICE - 1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (i, m) => {
    const slice = i % N_SLICE;
    const tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + sliceComb[slice * 18 + m];
  });
  const pruneFlip = buildPrune(N_FLIP * N_SLICE, N_SLICE - 1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (i, m) => {
    const slice = i % N_SLICE;
    const fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + sliceComb[slice * 18 + m];
  });
  // Phase-2 pruning: (urf, slicePerm, parity) and (urdf, slicePerm, parity),
  // index = ((coord*24 + sperm) * 2 + parity).
  const pruneUrf = buildPrune(N_URF * N_SPERM * 2, 0, MOVES2, (i, m) => {
    const parity = i % 2;
    const sperm = ((i / 2) | 0) % N_SPERM;
    const cu = ((i / 2 / N_SPERM) | 0);
    return (urf[cu * 18 + m] * N_SPERM + slicePerm[sperm * 18 + m]) * 2 + (parity ^ MOVE_PARITY[m]);
  });
  const pruneUrdf = buildPrune(N_URDF * N_SPERM * 2, 0, MOVES2, (i, m) => {
    const parity = i % 2;
    const sperm = ((i / 2) | 0) % N_SPERM;
    const cu = ((i / 2 / N_SPERM) | 0);
    return (urdf[cu * 18 + m] * N_SPERM + slicePerm[sperm * 18 + m]) * 2 + (parity ^ MOVE_PARITY[m]);
  });
  return { twist, flip, sliceComb, sliceFull, slicePerm, urf, urdf, urtoul, ubtodf, pruneTwist, pruneFlip, pruneUrf, pruneUrdf };
}

// ------------------------------------------------------------------ the search
//
// Iterative deepening on phase-1 depth; every phase-1 solution found is
// finished by a phase-2 search, and the shortest total found within the
// node budget wins. The budget is a fixed node count per cube, so the
// result depends only on the cube, never on timing or the machine.

const NODES_PER_CUBE = 25000000;
const NODES_PER_CUBE_INVERSE = 25000000;
// Extra budget for the single worst cube of the set (longest solution found
// in the first pass, or none found at all): a fresh search at this budget
// from scratch, which reaches the depths the first pass could not.
const NODES_WORST_CUBE = 60000000;

function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

function solveCube(cube: Cubie, T: Tables, nodeBudget: number): number[] | null {
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const slice0 = sliceFullGet(cube);
  const urf0 = urfGet(cube);
  const urtoul0 = urtoulGet(cube);
  const ubtodf0 = ubtodfGet(cube);
  const parity0 = cornerParity(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = 23; // only solutions of at most 22 moves count as better
  let spent = 0;
  let stop = false;

  // dist1 takes the combined slice coordinate; the pruning tables are
  // indexed by its combination part (slice / 24).
  const dist1 = (flip: number, twist: number, sliceFull: number): number => {
    const slice = (sliceFull / N_SPERM) | 0;
    const a = T.pruneFlip[flip * N_SLICE + slice];
    const b = T.pruneTwist[twist * N_SLICE + slice];
    return a > b ? a : b;
  };
  const dist2 = (urdf: number, urf: number, sperm: number, parity: number): number => {
    const a = T.pruneUrdf[(urdf * N_SPERM + sperm) * 2 + parity];
    const b = T.pruneUrf[(urf * N_SPERM + sperm) * 2 + parity];
    return a > b ? a : b;
  };

  function phase2(depth: number, togo: number, urdf: number, urf: number, sperm: number, parity: number, last: number): boolean {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return urdf === 0 && urf === 0 && sperm === 0 && parity === 0;
    if (dist2(urdf, urf, sperm, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.urdf[urdf * 18 + m], T.urf[urf * 18 + m], T.slicePerm[sperm * 18 + m], parity ^ MOVE_PARITY[m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    // Replay the phase-1 path through the tables to reach the G1 state.
    // The combined slice coordinate carries the slice permutation, so no
    // cube replay is needed: sperm is its remainder mod 24.
    let urf = urf0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    let sliceFull = slice0;
    let parity = parity0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urf = T.urf[urf * 18 + m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
      sliceFull = T.sliceFull[sliceFull * 18 + m];
      parity = parity ^ MOVE_PARITY[m];
    }
    const urdf = mergeUrdf(urtoul, ubtodf);
    const sperm = sliceFull % N_SPERM;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urdf, urf, sperm, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urdf, urf, sperm, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.sliceFull[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ------------------------------------------------------------------ driver

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const T = buildTables();

// First pass: every cube forward and inverse, keeping the shorter answer.
const ids = readdirSync(I).sort();
const cubes = new Map<string, { text: string; cube: Cubie }>();
const answers = new Map<string, number[] | null>();
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = parseFacelets(text);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  cubes.set(id, { text, cube });
  let moves = solveCube(cube, T, NODES_PER_CUBE);
  // Second view of the same cube: solve the inverse and invert the answer.
  const invMoves = solveCube(invertCubie(cube), T, NODES_PER_CUBE_INVERSE);
  if (invMoves !== null) {
    const back = invertMoves(invMoves);
    if (moves === null || back.length < moves.length) moves = back;
  }
  answers.set(id, moves);
}

// Second pass: the single worst cube (longest answer, or none) gets one more
// search at a much larger budget. Bounded to one cube, so the extra time is
// bounded too, whatever the set looks like.
let worstId: string | null = null;
let worstLen = 21; // only a cube still at 21 moves or worse (or unsolved) qualifies
for (const id of ids) {
  const m = answers.get(id);
  const len = m === null || m === undefined ? Infinity : m.length;
  if (len >= worstLen) {
    if (len > worstLen || worstId === null) { worstId = id; worstLen = len; }
  }
}
if (worstId !== null) {
  const entry = cubes.get(worstId);
  if (entry !== undefined) {
    const more = solveCube(entry.cube, T, NODES_WORST_CUBE);
    const cur = answers.get(worstId);
    if (more !== null && (cur === null || cur === undefined || more.length < cur.length)) answers.set(worstId, more);
  }
}

for (const id of ids) {
  const entry = cubes.get(id);
  if (entry === undefined) throw new Error(`${id}: missing cube`);
  let moves = answers.get(id);
  if (moves === null || moves === undefined) {
    // Last resort: a very large first-solution search. A 16-18 move
    // scramble always has a two-phase solution well under 22 moves.
    moves = solveCube(entry.cube, T, 150000000);
  }
  if (moves === null || moves === undefined) throw new Error(`${id}: no solution found`);
  // Safety net: replay the answer on the cube; only write it if it solves.
  const check = parseFacelets(entry.text);
  if (check !== null) for (const m of moves) applyMove(check, m);
  if (check === null || !isSolved(check)) throw new Error(`${id}: solution does not solve the cube`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
