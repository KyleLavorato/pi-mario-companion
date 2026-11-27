/**
 * Timing checks.
 *
 * Two things are easy to break here and hard to notice. The blocks are placed at
 * random, so an unlucky draw could overlap them or push one off the row. And the
 * walk cycle is deliberately paced against his walking speed, so if the pose rate
 * drifts far from the stride the planted foot skates or the whole thing reads as a
 * slideshow.
 */

import { BAND_HEIGHT, MarioRun, planBlocks, type MarioRunInternals } from "../extensions/mario-companion/run.ts";
import { BLOCK_COLORS, cells, countCells, fakeTui, layoutLines, overlayOptions } from "./harness.ts";

const BLOCK_WIDE = 8;
const MIN_GAP = 3;
const DROP_MS = 2000;
const WALK_DELAY_MS = 600;

// Layout: random, in bounds, sorted, and never closer than the minimum gap.
let narrowest = Infinity;
for (let attempt = 0; attempt < 2000; attempt++) {
    const width = 30 + Math.floor(Math.random() * 300);
    const columns = planBlocks(width);
    if (columns.length !== 3) throw new Error(`expected three blocks, got ${columns.length}`);

    for (const column of columns) {
        if (column < 0 || column + BLOCK_WIDE > width) throw new Error(`block at ${column} does not fit in ${width} columns`);
    }
    if ([...columns].sort((a, b) => a - b).join() !== columns.join()) throw new Error(`blocks are not left to right: ${columns.join()}`);
    for (let index = 1; index < columns.length; index++) {
        const gap = columns[index]! - (columns[index - 1]! + BLOCK_WIDE);
        if (gap < MIN_GAP) throw new Error(`blocks overlap: gap of ${gap} at width ${width}`);
        narrowest = Math.min(narrowest, gap);
    }
}

// A row too narrow for the gap still has to keep the blocks inside it.
for (const width of [24, 26, 28, 30]) {
    for (const column of planBlocks(width)) {
        if (column < 0 || column + BLOCK_WIDE > width) throw new Error(`narrow row ${width} put a block at ${column}`);
    }
}

// Schedule: one block, then two, then three, then the walk.
const WIDTH = 200;
const ROWS = 40;
const lines = layoutLines(WIDTH, ROWS);
const options = overlayOptions();
const component = new MarioRun(fakeTui({ width: WIDTH, rows: ROWS, lines }), options, () => {});
const state = component as unknown as MarioRunInternals;

if (BAND_HEIGHT < 10) throw new Error(`band height looks wrong: ${BAND_HEIGHT}`);
if (state.bricks.length !== 3) throw new Error(`expected three blocks, got ${state.bricks.length}`);
for (const [index, brick] of state.bricks.entries()) {
    if (brick.appearsAt !== index * DROP_MS) throw new Error(`block ${index} appears at ${brick.appearsAt}, expected ${index * DROP_MS}`);
}
const walkStartsAt = state.walkStartsAt;
if (walkStartsAt !== 2 * DROP_MS + WALK_DELAY_MS) throw new Error(`the walk starts at ${walkStartsAt}, expected ${2 * DROP_MS + WALK_DELAY_MS}`);

const runTo = (target: number) => {
    while (state.elapsed < target) state.advance(33);
};
const inspect = () => {
    const frame = component.render(WIDTH);
    return {
        blocks: Math.round(countCells(frame, BLOCK_COLORS) / 32),
        mario: countCells(frame, new Set(["255,0,0"])) > 0,
    };
};

const seen: Array<{ at: number; blocks: number; mario: boolean }> = [];
for (const at of [100, 1900, 2100, 3900, 4100, 4500, 4700, 5200]) {
    runTo(at);
    seen.push({ at, ...inspect() });
}

const before = seen.filter((entry) => entry.at < DROP_MS);
const between = seen.filter((entry) => entry.at >= 2100 && entry.at < 2 * DROP_MS);
const after = seen.filter((entry) => entry.at >= 2 * DROP_MS + 100);
if (!before.every((entry) => entry.blocks === 1)) throw new Error(`expected one block before 2s, saw ${before.map((e) => e.blocks).join(",")}`);
if (!between.every((entry) => entry.blocks === 2)) throw new Error(`expected two blocks at 2s, saw ${between.map((e) => e.blocks).join(",")}`);
if (!after.every((entry) => entry.blocks === 3)) throw new Error(`expected three blocks after 4s, saw ${after.map((e) => e.blocks).join(",")}`);
if (seen.filter((entry) => entry.at < walkStartsAt).some((entry) => entry.mario)) throw new Error("Mario appeared before the last block landed");

runTo(walkStartsAt + 600);
if (!inspect().mario) throw new Error("Mario never appeared after the blocks landed");
const movedFrom = state.marioColumn;
runTo(walkStartsAt + 1600);
if (state.marioColumn <= movedFrom) throw new Error("Mario appeared but never moved");

// Cadence: the pose has to change about four times a second, which is what keeps
// the stride from skating without reading as a slideshow.
const poseChanges: number[] = [];
let lastPose = "";
while (state.elapsed < walkStartsAt + 8000) {
    state.advance(33);
    if (state.phase !== "walk") continue;
    const pose = state.walkFrame().pixels.join("|");
    if (pose !== lastPose) {
        poseChanges.push(state.elapsed);
        lastPose = pose;
    }
}
const gaps = poseChanges.slice(1).map((at, index) => at - poseChanges[index]!);
const average = gaps.reduce((total, gap) => total + gap, 0) / gaps.length;
if (average < 150 || average > 400) throw new Error(`the walk pose holds for ${Math.round(average)}ms, which is outside the workable range`);

// The coin has to stay whole for its entire climb. It used to run past the top of
// the band and get clipped, which showed up as a coin with its top cut off.
const COIN_COLORS = new Set(["175,135,0", "255,215,0"]);
let coinRows = 0;
const coinTimer = new MarioRun(fakeTui({ width: WIDTH, rows: ROWS, lines }), overlayOptions(), () => {});
const coinState = coinTimer as unknown as MarioRunInternals;
let sawCoinMidClimb = false;
for (let step = 0; step < 20_000; step++) {
    coinState.advance(33);
    if (!coinState.coin) continue;
    const frame = coinTimer.render(WIDTH);
    const rows = new Set<number>();
    frame.forEach((line, index) => {
        for (const cell of cells(line)) {
            if ((cell.fg !== undefined && COIN_COLORS.has(cell.fg)) || (cell.bg !== undefined && COIN_COLORS.has(cell.bg))) rows.add(index);
        }
    });
    if (rows.size > coinRows) coinRows = rows.size;
    const top = Math.min(...rows);
    if (top === 0) sawCoinMidClimb = true;
    if (rows.size !== 3) throw new Error(`the coin covers ${rows.size} rows at ${coinState.elapsed}ms, so it is being clipped`);
}
if (coinRows !== 3) throw new Error(`the coin never showed its full height, tallest was ${coinRows} rows`);
if (!sawCoinMidClimb) throw new Error("the coin never reached the top of the band, so the climb was cut short");

console.log(
    `timing ok: 2000 layouts with a ${narrowest} column minimum gap, blocks drop in at 0s/2s/4s, ` +
        `Mario sets off at ${(walkStartsAt / 1000).toFixed(1)}s, poses hold ${Math.round(average)}ms`,
);
