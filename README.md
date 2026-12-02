# Nonogram solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/tothimai196xx-lgtm/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/tothimai196xx-lgtm/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver for make.fun's "Build the best nonogram solver,
2 December 2026" bounty ($150 in USDC). One program, `main.ts`, answers
all 10 instances of a set in a single run.

## Results

| set | i001–i004 | i005 | i006 | i007–i010 | score | time |
|-----|-----------|------|------|-----------|-------|------|
| practice | solved | solved | solved | unsolved | **600,000** | ~11 s |
| unseen A (kit generator, fresh seed) | solved | solved | solved | unsolved | **600,000** | ~10 s |
| unseen B (kit generator, fresh seed) | solved | solved | solved | unsolved | **600,000** | ~13 s |

The house baseline, line-guess 1.0.0, scores 200,000 on the practice set
(it solves i001 and i003). Every instance is always answered in the
stated format; an unsolved instance falls back to its partial grid.

## How it works

1. **Exact line solving.** Each row and column is solved with a
   forward/backward dynamic program over its block placements: a cell is
   forced filled only when every placement covers it, and forced empty
   only when no placement covers it. Lines are re-solved from a dirty
   queue until a fixed point, so a deduction in one line wakes only the
   lines that cross it.
2. **Full probing.** Every unknown cell is tried both ways. A value
   whose trial contradicts is ruled out (adopting the surviving trial's
   whole grid); cells both surviving trials agree on are forced. Passes
   repeat until one moves nothing. This is what cracks the mid-size
   puzzles: on practice i005 it takes the grid from 1,874 unknown cells
   down to 26.
3. **Depth-first search.** The remaining grid is searched by branching
   on the first unknown cell of the most constrained line, filled first
   (the planted density is above 1/2). A child only re-propagates the
   row and column of the cell it set, since the rest was already at a
   fixed point.

The 60–70 tier is left mostly unsolved on purpose: on 30 drawn
instances full probing barely moves those puzzles (a whole pass frees
about one cell in a thousand), so they get a small work budget and the
time is kept as margin under the 60 s wall instead.

Determinism: every budget is a count of line solves, never the wall
clock; no randomness, no clock reads. Two runs write byte-identical
outputs.

## Run it

```sh
node main.ts
```

It reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one `#`/`.`
line per row. Node 22, no dependencies.
