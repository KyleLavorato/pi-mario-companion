/**
 * Timing checks.
 *
 * Two things are easy to break here and hard to notice. The blocks are placed at
 * random, so an unlucky draw could overlap them or push one off the row. And the
 * walk cycle is deliberately paced against his walking speed, so if the pose rate
 * drifts far from the stride the planted foot skates or the whole thing reads as a
 * slideshow.
 */

import { BAND_HEIGHT, FIREWORK_SKY, FLAG_TOP_ROW, MIN_WIDTH, MarioRun, POLE_TOP_ROW, planBlocks, poleColumnFor, type MarioRunInternals } from "../extensions/mario-companion/run.ts";
import { BLOCK_COLORS, cells, countCells, fakeTui, layoutLines, overlayOptions } from "./harness.ts";

const BLOCK_WIDE = 8;
const MIN_GAP = 3;
const DROP_MS = 2000;
const WALK_DELAY_MS = 600;

// Layout: random, in bounds, sorted, and never closer than the minimum gap.
let narrowest = Infinity;
for (let attempt = 0; attempt < 2000; attempt++) {
    const width = MIN_WIDTH + Math.floor(Math.random() * 300);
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

// The blocks have to stop short of the pole at every width the animation runs at,
// not just the one the schedule is measured on.
for (let width = MIN_WIDTH; width < 260; width++) {
    const poleColumn = poleColumnFor(width);
    for (const column of planBlocks(width)) {
        if (column + BLOCK_WIDE > poleColumn) throw new Error(`at ${width} columns a block at ${column} reaches the pole at ${poleColumn}`);
    }
}

// A row too narrow for the gap still has to keep the blocks inside it, even though
// the animation refuses to run that small.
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

if (state.poleShownAt >= 0) throw new Error("the pole was up before any block was hit");
if (state.poleColumn < 0 || state.poleColumn >= WIDTH) throw new Error(`the pole stands at ${state.poleColumn}, outside the row`);
for (const brick of state.bricks) {
    if (brick.column + BLOCK_WIDE > state.poleColumn) throw new Error(`block at ${brick.column} runs into the pole at ${state.poleColumn}`);
}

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
let sawCoinAtTop = false;
const coinTimer = new MarioRun(fakeTui({ width: WIDTH, rows: ROWS, lines }), overlayOptions(), () => {});
const coinState = coinTimer as unknown as MarioRunInternals;
for (let step = 0; step < 20_000; step++) {
    coinState.advance(33);
    if (!coinState.coin) continue;
    const rows = new Set<number>();
    for (const [index, line] of coinTimer.render(WIDTH).entries()) {
        for (const cell of cells(line)) {
            const painted = (cell.fg !== undefined && COIN_COLORS.has(cell.fg)) || (cell.bg !== undefined && COIN_COLORS.has(cell.bg));
            if (painted) rows.add(index);
        }
    }
    coinRows = Math.max(coinRows, rows.size);
    // The overlay covers the whole screen now, so the top of the band is the row
    // Mario's band starts on rather than row zero of the frame.
    if (Math.min(...rows) - coinState.bandTop === 0) sawCoinAtTop = true;
    if (rows.size !== 3) throw new Error(`the coin covers ${rows.size} rows at ${coinState.elapsed}ms, so it is being clipped`);
}
if (coinRows !== 3) throw new Error(`the coin never showed its full height, tallest was ${coinRows} rows`);
if (!sawCoinAtTop) throw new Error("the coin never reached the top of the band, so the climb was cut short");

// The finish: the pole arrives once every block is hit, he grabs it, slides, and
// the dust shows up when he lands.
let sawPole = false;
let sawSlide = false;
let sawDust = false;
let ended = false;
let guard = 0;
const internals = component as unknown as MarioRunInternals & { dustAt?: number };
while (guard++ < 40_000 && !ended) {
    state.advance(33);
    if (state.poleShownAt >= 0) sawPole = true;
    if (state.phase === "slide") sawSlide = true;
    if (sawSlide && state.phase === "walk" && (internals as { dustAt: number }).dustAt >= 0) sawDust = true;
    if (sawSlide && state.phase === "walk" && state.marioColumn > WIDTH) ended = true;
}
if (!sawPole) throw new Error("the pole never appeared");
if (!sawSlide) throw new Error("Mario never grabbed the pole");
if (!sawDust) throw new Error("landing the slide kicked up no dust");
if (!ended) throw new Error("the run never finished after the slide");
if (state.poleShownAt > 0 && state.bricks.some((brick) => !brick.hit)) throw new Error("the pole appeared before every block was hit");

// The flag hangs off the shaft, and the shaft has to reach above it. It used to
// stop level with the pennant, which left the flag floating off the end.
if (POLE_TOP_ROW > FLAG_TOP_ROW) {
    throw new Error(`the pole starts at row ${POLE_TOP_ROW} and the flag at row ${FLAG_TOP_ROW}, so the flag overhangs the top`);
}

// The finish itself: he jumps up onto the shaft over a beat rather than snapping
// to the top, he hangs off its right hand side, and the flag is on the left.
{
    const runner = new MarioRun(fakeTui({ width: WIDTH, rows: ROWS, lines }), overlayOptions(), () => {});
    const internals = runner as unknown as MarioRunInternals;
    let grabbedAt = -1;
    let slidAt = -1;
    let flagAtStart = -1;
    let steps = 0;
    while (steps++ < 30_000) {
        internals.advance(33);
        if (internals.phase === "grab" && grabbedAt < 0) {
            grabbedAt = internals.elapsed;
            // He takes off a few columns back from the pole, not right against it.
            if (internals.marioColumn > internals.poleColumn - 12) {
                throw new Error(`the leap should start well short of the pole: Mario at ${internals.marioColumn}, pole at ${internals.poleColumn}`);
            }
        }
        if (internals.phase === "slide" && slidAt < 0) {
            slidAt = internals.elapsed;
            flagAtStart = internals.flagRow();
            // ...and hugs the near side of the shaft on the way down.
            if (internals.marioColumn >= internals.poleColumn) {
                throw new Error(`he should hang off the near side of the pole: Mario at ${internals.marioColumn}, pole at ${internals.poleColumn}`);
            }
        }
        // Once he is back on the ground the ride is over.
        if (slidAt >= 0 && internals.phase === "walk") break;
    }
    if (grabbedAt < 0 || slidAt < 0) throw new Error("he never got onto the pole");

    // The flag comes down with him, and stays down once he has landed.
    let flagLanded = -1;
    let ticks = 0;
    while (ticks++ < 4000 && flagLanded < 0) {
        internals.advance(33);
        if (internals.phase === "walk") flagLanded = internals.flagRow();
    }
    if (flagLanded < 0) throw new Error("he never landed off the pole");
    if (flagLanded <= flagAtStart) throw new Error(`the flag started at row ${flagAtStart} and finished at ${flagLanded}, so it did not come down with him`);
    for (let i = 0; i < 20; i++) internals.advance(33);
    if (internals.flagRow() !== flagLanded) throw new Error("the flag drifted back up after he landed");
    const jump = slidAt - grabbedAt;
    if (jump < 500) throw new Error(`the jump onto the pole takes ${Math.round(jump)}ms, which is too quick to read`);
    if (jump > 1500) throw new Error(`the jump onto the pole takes ${Math.round(jump)}ms, which is sluggish`);
}

// Fireworks: forced counts are honoured and land inside the screen, and left alone
// it is one run in three with one, three or six bursts.
const seenCounts = new Map<number, number>();
for (let run = 0; run < 150; run++) {
    const runner = new MarioRun(fakeTui({ width: WIDTH, rows: ROWS, lines }), overlayOptions(), () => {}, { speed: 20 });
    const internals = runner as unknown as MarioRunInternals;
    // They are only set off once he has walked off the screen.
    let steps = 0;
    while (steps++ < 6000 && internals.fireworks.length === 0 && internals.marioColumn <= WIDTH + 20) internals.advance(33);
    const count = internals.fireworks.length;
    if (count > 0 && internals.marioColumn <= WIDTH) {
        throw new Error(`fireworks were set off at column ${Math.round(internals.marioColumn)}, before he left the screen`);
    }
    if (![0, 1, 3, 6].includes(count)) throw new Error(`a run set off ${count} fireworks, which is not one of 0, 1, 3 or 6`);
    seenCounts.set(count, (seenCounts.get(count) ?? 0) + 1);
}
if (!seenCounts.has(0)) throw new Error("every run got fireworks, the chance is not being applied");
if ([...seenCounts.keys()].every((count) => count === 0)) throw new Error("no run ever got fireworks");

for (const forced of [1, 3, 6]) {
    const runner = new MarioRun(fakeTui({ width: WIDTH, rows: ROWS, lines }), overlayOptions(), () => {}, { speed: 20, fireworks: forced });
    const internals = runner as unknown as MarioRunInternals;
    let steps = 0;
    while (steps++ < 6000 && internals.fireworks.length === 0 && internals.marioColumn <= WIDTH + 20) internals.advance(33);
    if (internals.fireworks.length !== forced) throw new Error(`asked for ${forced} fireworks, got ${internals.fireworks.length}`);
    // Bursts stay in the sky, clear of the bottom third where Mario and the blocks are.
    const skyline = Math.floor((ROWS * FIREWORK_SKY) / 3);
    for (const burst of internals.fireworks) {
        if (burst.row < 0 || burst.row >= skyline) throw new Error(`a firework sits at row ${burst.row}, below the skyline at ${skyline}`);
        if (burst.column < 0 || burst.column >= WIDTH) throw new Error(`a firework sits at column ${burst.column}, outside the row`);
    }
}

// The fast flag has to actually shorten the run. It scales how much animation
// happens per tick, so the measure is ticks rather than the animation's own clock.
{
    const ticksToFinish = (speed: number) => {
        const runner = new MarioRun(fakeTui({ width: WIDTH, rows: ROWS, lines }), overlayOptions(), () => {}, { speed });
        const internals = runner as unknown as MarioRunInternals;
        let ticks = 0;
        while (ticks < 60_000 && internals.marioColumn < WIDTH) {
            internals.advance(33);
            ticks++;
        }
        return ticks;
    };
    const normal = ticksToFinish(1);
    const fast = ticksToFinish(4);
    if (fast >= normal) throw new Error(`fast 4 took ${fast} ticks, no quicker than ${normal}`);
    if (fast > normal / 2) throw new Error(`fast 4 took ${fast} ticks against ${normal}, which is not four times quicker either`);
}

console.log(
    `timing ok: 2000 layouts with a ${narrowest} column minimum gap, blocks drop in at 0s/2s/4s, ` +
        `Mario sets off at ${(walkStartsAt / 1000).toFixed(1)}s, poses hold ${Math.round(average)}ms, ` +
        `the pole turns up at ${(state.poleShownAt / 1000).toFixed(1)}s and he rides it down`,
);
