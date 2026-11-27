/**
 * Sprite checks.
 *
 * The pixel grids are hand drawn and every detail in them has been wrong at some
 * point: a two pixel eye, the ear notched into the hair, the mustache pixel that
 * sits diagonally under the eye, arms that actually end in hands, overall straps
 * that stay put while he walks, and legs that keep a gap instead of fusing into
 * one block. Those are structural, so they can be checked from the grids.
 */

import {
    FIREWORK,
    MARIO_JUMP,
    MARIO_SLIDE,
    MARIO_WALK,
    RGB,
    BRICK,
    BRICK_USED,
    COIN_SPIN,
    DUST,
    FLAG,
    POLE,
    columns,
    cellRows,
} from "../extensions/mario-companion/sprites.ts";

const names: Record<string, { pixels: readonly string[] }> = {
    "walk A": MARIO_WALK[0]!,
    "walk B": MARIO_WALK[1]!,
    "walk C": MARIO_WALK[2]!,
    "walk D": MARIO_WALK[3]!,
    jump: MARIO_JUMP,
    block: BRICK,
    "spent block": BRICK_USED,
    coin: COIN_SPIN[0]!,
    flag: FLAG,
    slide: MARIO_SLIDE,
    dust: DUST,
    spark: FIREWORK[0]!,
    burst: FIREWORK[2]!,
};

for (const [name, sprite] of Object.entries(names)) {
    const width = columns(sprite);
    for (const row of sprite.pixels) {
        if (row.length !== width) throw new Error(`${name}: ragged row ${JSON.stringify(row)}`);
    }
    if (sprite.pixels.length % 2 !== 0) throw new Error(`${name}: odd pixel height, ${sprite.pixels.length}`);
}

const heights = new Set([...MARIO_WALK, MARIO_JUMP].map(cellRows));
if (heights.size !== 1) throw new Error("every Mario frame has to be the same height");

const frame = MARIO_WALK[0]!;
const rows = frame.pixels;
const width = rows[0]!.length;

// The head starts one row down in the contact frames, which carry the bob row.
const headStart = rows.findIndex((row) => row.includes("R"));
const head = rows.slice(headStart, headStart + 7);

// The eye is a one by two bar.
const eyeRows = head.map((row, index) => (row.includes("E") ? index : -1)).filter((index) => index >= 0);
if (eyeRows.length !== 2) throw new Error(`the eye should be two pixels tall, got ${eyeRows.length}`);
const eyeColumn = head[eyeRows[0]!]!.indexOf("E");
if (head[eyeRows[1]!]!.indexOf("E") !== eyeColumn) throw new Error("the eye pixels are not stacked in one column");

// The ear is two skin pixels notched into the hair, with hair on all other sides.
const EAR_COLUMN = 2;
const earRows = head.map((row, index) => (row[EAR_COLUMN] === "S" ? index : -1)).filter((index) => index >= 0);
const ear = earRows.filter((row, index) => index === 0 || row === earRows[index - 1]! + 1);
if (ear.length !== 2) throw new Error(`the ear should be two pixels tall, got rows ${earRows.join(",")}`);
if (head[ear[0]! - 1]?.[EAR_COLUMN] !== "H") throw new Error("the ear needs hair above it");
if (head[ear[1]! + 1]?.[EAR_COLUMN] !== "H") throw new Error("the ear needs hair below it");
for (const row of ear) {
    if (head[row]![EAR_COLUMN - 1] !== "H") throw new Error(`no hair to the left of the ear at row ${row}`);
}

// One mustache pixel diagonally under the eye, one column to its right.
if (head[eyeRows[1]! + 1]![eyeColumn + 1] !== "H") {
    throw new Error(`expected a mustache pixel at column ${eyeColumn + 1} of row ${eyeRows[1]! + 1}`);
}

// The jaw row leaves no pixel where the hair and mustache end.
const jaw = head[eyeRows[1]! + 2]!;
if (jaw[2] !== ".") throw new Error(`the jaw should be empty at the back, row is ${JSON.stringify(jaw)}`);
if (jaw[width - 1] !== ".") throw new Error(`the jaw should be empty at the front, row is ${JSON.stringify(jaw)}`);

// The middle nose row tips out a column past the rows above and below, and the cap
// brim reaches that same column.
const noseRow = head[eyeRows[1]!]!;
if (noseRow[width - 1] !== "S") throw new Error("the nose tip is missing on the middle nose row");
if (head[eyeRows[1]! - 1]![width - 1] !== ".") throw new Error("only the middle nose row should tip out");
if (head[1]![width - 1] !== "R") throw new Error("the cap brim does not reach the nose tip column");

// Each arm is a shirt pixel with a skin hand under it.
const hands = [1, 8].filter((column) => rows.some((row, index) => row[column] === "R" && rows[index + 1]?.[column] === "S"));
if (hands.length !== 2) throw new Error(`expected an arm with a hand on each side, found ${hands.join(",")}`);

// The overall straps are the blue on the red chest, pinned to the middle two
// columns so they do not slide sideways with the walk.
for (const [index, walk] of MARIO_WALK.entries()) {
    const straps = walk.pixels.find((row) => row.includes("R") && row.includes("O"));
    if (!straps) throw new Error(`walk frame ${index} has no overall straps`);
    const columns0405 = [...straps].map((cell, column) => (cell === "O" ? column : -1)).filter((column) => column >= 0);
    if (columns0405.join(",") !== "4,5") throw new Error(`frame ${index} straps are at ${columns0405.join(",")}, not 4,5`);
}

// Hair, mustache and shoes share one brown. Two shades read as a mistake.
if (RGB.H!.join(",") !== RGB.K!.join(",")) throw new Error(`hair and shoes use different browns: ${RGB.H} and ${RGB.K}`);

// No leg row may be one wide block: a foot is at most three columns and a leg two,
// so a lone run of five is the legs fused together.
for (const [name, sprite] of Object.entries({ "walk A": MARIO_WALK[0]!, "walk B": MARIO_WALK[1]!, "walk C": MARIO_WALK[2]!, "walk D": MARIO_WALK[3]!, jump: MARIO_JUMP })) {
    const hips = Math.max(...sprite.pixels.map((row, index) => (row.includes("S") ? index : -1)));
    for (let row = hips + 1; row < sprite.pixels.length; row++) {
        const line = sprite.pixels[row]!;
        const groups: number[] = [];
        let run = 0;
        for (const cell of line) {
            if (/[OK]/.test(cell)) run++;
            else if (run > 0) {
                groups.push(run);
                run = 0;
            }
        }
        if (run > 0) groups.push(run);
        if (groups.length === 1 && groups[0]! >= 5) {
            throw new Error(`${name}: leg row ${row} is one solid block, ${JSON.stringify(line)}`);
        }
    }
}

// The pole reaches from the ground up past his cap, with the ball on top.
if (POLE.pixels.length % 2 !== 0) throw new Error("the pole has to be an even number of pixels tall");
if (columns(POLE) !== 1) throw new Error(`the pole should be one column wide, got ${columns(POLE)}`);
if (POLE.pixels[0] !== "Q") throw new Error("the pole needs a ball on top");
if (!POLE.pixels.slice(1).every((pixel) => pixel === "P")) throw new Error("the pole shaft should be one colour");

// The flag hangs at the top of the shaft, and the shaft has to reach above it or
// the pennant floats off the end.
const FLAG_TOP_ROW = 1;
if (cellRows(POLE) <= FLAG_TOP_ROW + cellRows(FLAG) - 1) {
    throw new Error(`the pole is ${cellRows(POLE)} rows tall and the flag would reach row ${FLAG_TOP_ROW + cellRows(FLAG) - 1}, so it overhangs the top`);
}
const FRAME = columns(FIREWORK[0]!);
if (FIREWORK.length < 4) throw new Error("a firework needs at least four frames to read as a burst");

/**
 * How far a sprite reaches across its grid, from its outermost painted pixel to the
 * opposite one. A ring paints few cells but reaches a long way, which is the point.
 */
function paintedExtent(sprite: { pixels: readonly string[] }): { width: number; height: number } {
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const [row, line] of sprite.pixels.entries()) {
        for (const [column, cell] of [...line].entries()) {
            if (cell === ".") continue;
            left = Math.min(left, column);
            right = Math.max(right, column);
            top = Math.min(top, row);
            bottom = Math.max(bottom, row);
        }
    }
    if (right < left) return { width: 0, height: 0 };
    return { width: right - left + 1, height: bottom - top + 1 };
}

const opening = paintedExtent(FIREWORK[0]!);
if (opening.width > 6 || opening.height > 6) {
    throw new Error(`the first frame is ${opening.width}x${opening.height}, which is a whole burst rather than its opening`);
}
const widest = Math.max(...FIREWORK.map((frame) => paintedExtent(frame).width));
if (widest < 10) throw new Error(`the burst should be at least ten pixels across, widest frame is ${widest}`);

// The burst has to grow: every frame reaches at least as far as the one before it.
for (let index = 1; index < FIREWORK.length; index++) {
    const previous = paintedExtent(FIREWORK[index - 1]!);
    const current = paintedExtent(FIREWORK[index]!);
    if (current.width < previous.width || current.height < previous.height) {
        throw new Error(`firework frame ${index} is ${current.width}x${current.height} after ${previous.width}x${previous.height}, so it shrinks instead of expanding`);
    }
}

// The last frame must not be a square. Its painted columns and rows have to differ,
// or it is just a box outline with the middle missing.
const closing = paintedExtent(FIREWORK[FIREWORK.length - 1]!);
if (closing.width >= FRAME && closing.height >= FRAME) {
    throw new Error("the last firework frame fills its grid, so it reads as a square; it should be a ring");
}

// The flag is a pennant: white cloth with the emblem in it, the point at the
// top-left, the vertical edge against the pole, tapering row by row.
const flagRows = FLAG.pixels;
if (!flagRows.join("").includes("W") || !flagRows.join("").includes("P")) throw new Error("the flag needs both cloth and emblem");
if (RGB.W!.join(",") !== "255,255,255") throw new Error("the flag cloth should be white");
if (RGB.P!.join(",") !== "13,147,0") throw new Error(`the flag emblem should be the pole green, got ${RGB.P}`);
if (flagRows[0]!.length !== columns(FLAG) || !flagRows[0]!.startsWith("W")) throw new Error("the flag's top edge should be its full width, starting at the point");
if (!flagRows[flagRows.length - 1]!.endsWith("W")) throw new Error("the flag should come to a point at the pole");
// The cone only ever loses columns from the left, one at a time, and never gains
// them back. The emblem has to sit inside it with cloth on both sides, which is
// what moving it off the taper edge was for.
let previousFirst = 0;
for (const [row, line] of flagRows.entries()) {
    if (!line.endsWith("W")) throw new Error(`flag row ${row} does not reach the pole`);
    const firstCloth = line.search(/[WP]/);
    if (firstCloth < previousFirst) throw new Error(`flag row ${row} starts at ${firstCloth}, wider than the row above`);
    if (firstCloth > previousFirst + 1) throw new Error(`flag row ${row} starts at ${firstCloth}, a step of more than one from ${previousFirst}`);
    previousFirst = firstCloth;
    const emblem = line.indexOf("P");
    if (emblem === -1) continue;
    if (emblem === 0) throw new Error(`the emblem on flag row ${row} has no cloth beside it, so it hangs off the taper`);
    if (line[emblem - 1] !== "W" || line[line.lastIndexOf("P") + 1] !== "W") {
        throw new Error(`the emblem on flag row ${row} does not have cloth either side of it`);
    }
}
const flagRatio = flagRows.length / MARIO_WALK[0]!.pixels.length;
if (flagRatio < 0.3 || flagRatio > 0.6) throw new Error(`the flag is ${(flagRatio * 100).toFixed(0)}% of Mario's height, the game has about 56%`);

// The slide pose keeps his arm on the leading edge, which is the side the pole is
// on, and his feet together.
const slideRows = MARIO_SLIDE.pixels;
// He comes down the near side of the pole, so the shaft is on his right and his
// right arm is the one wrapped round it.
const leadingColumn = MARIO_SLIDE.pixels[0]!.length - 1;
const armRows = slideRows.map((row, index) => (row[leadingColumn] === "R" ? index : -1)).filter((index) => index >= 0);
let longestArm = 0;
let runLength = 0;
for (const [index, row] of armRows.entries()) {
    runLength = index > 0 && row === armRows[index - 1]! + 1 ? runLength + 1 : 1;
    longestArm = Math.max(longestArm, runLength);
}
if (longestArm < 2) throw new Error(`the slide pose needs an arm down its leading edge, found rows ${armRows.join(",")}`);

/** Every painted pixel has to be reachable from the head, four-connected. */
function floatingPixels(grid: readonly string[]): number {
    const height = grid.length;
    const painted = columns({ pixels: grid });
    const seen = new Set<string>();
    const queue: Array<[number, number]> = [];
    const solid = (row: number, column: number) => {
        const cell = grid[row]?.[column];
        return cell !== undefined && cell !== ".";
    };

    for (let row = 0; row < 10; row++) {
        for (let column = 0; column < painted; column++) {
            if (solid(row, column)) {
                queue.push([row, column]);
                seen.add(`${row},${column}`);
            }
        }
    }
    while (queue.length > 0) {
        const [row, column] = queue.pop()!;
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
            const r = row + dr;
            const c = column + dc;
            if (!solid(r, c) || seen.has(`${r},${c}`)) continue;
            seen.add(`${r},${c}`);
            queue.push([r, c]);
        }
    }

    let floating = 0;
    for (let row = 0; row < height; row++) {
        for (let column = 0; column < painted; column++) {
            if (solid(row, column) && !seen.has(`${row},${column}`)) floating++;
        }
    }
    return floating;
}

/** Contiguous runs of a character in one row. */
function runs(grid: readonly string[], row: number, character: string): Array<[number, number]> {
    const found: Array<[number, number]> = [];
    const line = grid[row] ?? "";
    let start = -1;
    for (let column = 0; column <= line.length; column++) {
        const hit = line[column] === character;
        if (hit && start === -1) start = column;
        if (!hit && start !== -1) {
            found.push([start, column - 1]);
            start = -1;
        }
    }
    return found;
}

// Feet rules: every shoe reaches past its own leg so the toe points forward, no
// shoe is detached from the leg above it, and each side leaves the ground once
// per cycle or that leg looks frozen.
const GROUND_ROW = 13;
const lift = { back: new Set<number>(), front: new Set<number>() };
let shoeCount = 0;

for (const [index, sprite] of MARIO_WALK.entries()) {
    const grid = [...sprite.pixels];
    const floating = floatingPixels(grid);
    if (floating > 0) throw new Error(`walk frame ${index}: ${floating} pixels are not attached to the body`);

    for (let row = 1; row < grid.length; row++) {
        for (const [start, end] of runs(grid, row, "K")) {
            let legRow = -1;
            for (let above = row - 1; above >= 0; above--) {
                if (runs(grid, above, "O").length > 0) {
                    legRow = above;
                    break;
                }
            }
            if (legRow === -1) throw new Error(`walk frame ${index}: a shoe at row ${row} has no leg above it`);
            const legs = runs(grid, legRow, "O");
            const overlap = (leg: [number, number]) => Math.min(leg[1], end) - Math.max(leg[0], start);
            const leg = legs.reduce<[number, number] | undefined>((best, run) => (best === undefined || overlap(run) > overlap(best) ? run : best), undefined);
            if (!leg || overlap(leg) < 0) throw new Error(`walk frame ${index}: shoe at row ${row} columns ${start}-${end} has no leg over it`);
            if (end <= leg[1]) {
                throw new Error(
                    `walk frame ${index}: shoe at row ${row} columns ${start}-${end} does not reach past its leg (${leg[0]}-${leg[1]}), so it points backwards`,
                );
            }
            if (start < leg[0] - 1) {
                throw new Error(`walk frame ${index}: shoe at row ${row} starts at ${start}, more than one column behind its leg at ${leg[0]}`);
            }
            (start <= 3 ? lift.back : lift.front).add(row);
            shoeCount++;
        }
    }
}

for (const side of ["back", "front"] as const) {
    const rowsSeen = lift[side];
    if (rowsSeen.size === 0) throw new Error(`the ${side} foot never appears`);
    if (Math.min(...rowsSeen) >= GROUND_ROW) throw new Error(`the ${side} foot never leaves the ground, so that leg looks frozen`);
}

if (floatingPixels(MARIO_JUMP.pixels) > 0) throw new Error("the jump frame has pixels that are not attached to the body");

console.log(
    `${width}x${frame.pixels.length}px frames | eye two tall | ear notched in the hair | nose tip at column ${width - 1} | ` +
        `${shoeCount} shoes reach past their legs and both sides lift | straps pinned | one brown | nothing floats | ` +
        `pole, triangle flag, slide pose and fireworks ok`,
);
