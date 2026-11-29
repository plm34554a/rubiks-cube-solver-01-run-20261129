# Rubik's Cube Solver — Kociemba Two-Phase, from Scratch

A solver for the make.fun competition `rubiks-cube-solver-01-run-20261129`:
one run of `node main.ts` solves a set of 10 scrambled 3×3×3 cubes
(`/input/<id>/cube.txt`, Kociemba facelet strings) and writes
`/output/<id>/solution.txt` for each — short solutions in the half-turn
metric, found with Herbert Kociemba's two-phase algorithm, implemented
here from scratch in TypeScript (Node 22, standard library only).

## How it works

- **Cubie model.** The facelet string is parsed into corner/edge
  permutation + orientation (`cp/co/ep/eo`). The six face turns are
  tables; every other move is built from them.
- **Coordinates.** Twist (3⁷), flip (2¹¹), slice combination (495) and
  the combined slice coordinate (11,880), corner subset URF–DLF
  (20,160), edge subsets UR–UL / UB–DF (1,320 each), and the phase-2
  edge coordinate UR–DF (20,160) — each with a move table built at
  runtime by setting the coordinate into a solved cube, turning it, and
  reading it back.
- **Pruning tables.** Breadth-first distances for (twist, slice),
  (flip, slice), (URF–DLF, slice-perm, parity) and (UR–DF, slice-perm,
  parity), built at startup with a queue BFS.
- **Search.** Phase 1 by iterative deepening into the subgroup G1
  (oriented, slice edges in the slice); every phase-1 solution is
  finished by a phase-2 search inside G1. The search keeps the
  shortest total found within a fixed **node budget** per cube — it
  never reads the clock, so two runs write byte-identical output.
- **Two views.** Each cube is also solved from its inverse (solve the
  inverse cube, invert the move sequence) and the shorter answer wins;
  the single worst cube of the set gets one more search at a much
  larger budget.

## Results (practice set)

Practice score **689,828** (baseline make.fun two-phase 1.0.0:
564,967), all 10 instances answered. Solution lengths on the practice
set: 16, 18, 18, 20, 19, 19, 20, 19, 20, 20 moves (mean 18.9).
One run takes ~27 s on this machine, inside the 60 s wall for the set.

## Run it

```
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

(with the kit's practice set in `practice/input`). In the grader the
program runs as `node /bot/main.ts`, reading `/input` and writing
`/output`.

## License

MIT — see `LICENSE`.
