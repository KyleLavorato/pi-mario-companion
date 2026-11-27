/**
 * Sprite checks.
 *
 * The pixel grids are hand drawn and every detail in them has been wrong at some
 * point: a two pixel eye, the ear notched into the hair, the mustache pixel that
 * sits diagonally under the eye, arms that actually end in hands, overall straps
 * that stay put while he walks, and legs that keep a gap instead of fusing into
 * one block. Those are structural, so they can be checked from the grids.
 */

import { MARIO_JUMP, MARIO_WALK, RGB, BRICK, BRICK_USED, COIN_SPIN, columns, cellRows } from "../extensions/mario-companion/sprites.ts";

const names: Record<string, { pixels: readonly string[] }> = {
    "walk A": MARIO_WALK[0]!,
    "walk B": MARIO_WALK[1]!,
    "walk C": MARIO_WALK[2]!,
    "walk D": MARIO_WALK[3]!,
    jump: MARIO_JUMP,
    block: BRICK,
    "spent block": BRICK_USED,
    coin: COIN_SPIN[0]!,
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
        `${shoeCount} shoes reach past their legs and both sides lift | straps pinned | one brown | nothing floats`,
);
