/**
 * Half-block sprite art.
 *
 * A terminal cell is about twice as tall as it is wide, so one cell holds two
 * stacked pixels: the upper half block paints the top pixel with the foreground
 * color and the bottom pixel with the background color. Sprites are authored as
 * plain pixel grids, which keeps the art readable, and rendered into runs of
 * cells that the animation stamps onto the captured screen lines.
 *
 * Colors are exact RGB values, converted through pi's own color helpers so a
 * truecolor terminal gets the sampled value and a 256-color one gets the nearest
 * match. The block colors are sampled from the reference art; the Mario colors
 * are the xterm values the sprite has always used, kept so he looks unchanged.
 */

import { backgroundAnsi, foregroundAnsi, getTerminalColorMode, rgbColor, type TerminalColorMode } from "@earendil-works/pi-tui";

export interface Sprite {
    /** Pixel rows. Each character is a palette key, or "." for transparent. */
    readonly pixels: readonly string[];
}

export const RGB: Record<string, readonly [number, number, number]> = {
    R: [255, 0, 0], // mario red, cap and shirt
    S: [255, 215, 175], // skin
    H: [135, 95, 0], // hair, sideburn, mustache
    E: [0, 0, 0], // eye
    O: [0, 135, 255], // overalls blue
    // The classic palette uses a single brown for hair, mustache and shoes. Two
    // shades of brown read as a mistake rather than as shading.
    K: [135, 95, 0], // shoes, same brown as the hair
    D: [175, 135, 0], // coin edge
    Y: [255, 215, 0], // coin face
    F: [254, 167, 77], // question block fill
    B: [231, 94, 37], // question mark
    G: [203, 67, 42], // spent block fill
    N: [0, 0, 0], // corner studs
    // The goal pole and its flag, sampled from the game: a green pole with a
    // lighter ball on top, and a white flag carrying the #B53120 emblem.
    P: [13, 147, 0], // pole shaft
    Q: [126, 200, 80], // the ball at the top of the pole
    W: [255, 255, 255], // flag cloth
    U: [138, 138, 138], // dust
    A: [252, 160, 68], // firework orange
    I: [248, 56, 0], // firework red
};

interface AnsiColor {
    fg: string;
    bg: string;
}

let paletteMode: TerminalColorMode | undefined;
let palette: Record<string, AnsiColor> = {};

/** Palette escapes for the terminal's color depth, rebuilt if that ever changes. */
function colors(): Record<string, AnsiColor> {
    const mode = getTerminalColorMode();
    if (mode === paletteMode) {
        return palette;
    }
    const next: Record<string, AnsiColor> = {};
    for (const [key, [r, g, b]] of Object.entries(RGB)) {
        const color = rgbColor(r, g, b);
        next[key] = { fg: foregroundAnsi(color, mode), bg: backgroundAnsi(color, mode) };
    }
    paletteMode = mode;
    palette = next;
    return palette;
}

/** Upper half block: foreground is the top pixel, background the bottom one. */
const UPPER = "\u2580";
/** Lower half block: foreground is the bottom pixel. */
const LOWER = "\u2584";

const RESET = "\x1b[39;49m";

/** One cell for a pair of pixels, or undefined when both are transparent. */
function cell(top: string | undefined, bottom: string | undefined): string | undefined {
    const topColor = top === undefined ? undefined : colors()[top];
    const bottomColor = bottom === undefined ? undefined : colors()[bottom];
    if (topColor === undefined && bottomColor === undefined) {
        return undefined;
    }
    if (topColor !== undefined && bottomColor !== undefined) {
        return `${topColor.fg}${bottomColor.bg}${UPPER}`;
    }
    if (topColor !== undefined) {
        return `${topColor.fg}\x1b[49m${UPPER}`;
    }
    return `${bottomColor!.fg}\x1b[49m${LOWER}`;
}

/** Width of the sprite in terminal columns (one column per pixel). */
export function columns(sprite: Sprite): number {
    return sprite.pixels.reduce((widest, row) => Math.max(widest, row.length), 0);
}

/** Height of the sprite in terminal rows (two pixels per row). */
export function cellRows(sprite: Sprite): number {
    return Math.ceil(sprite.pixels.length / 2);
}

function pixel(sprite: Sprite, row: number, column: number): string | undefined {
    const value = sprite.pixels[row]?.[column];
    return value === undefined || value === "." ? undefined : value;
}

/**
 * Contiguous runs of opaque cells for one cell row, as `column` offsets from the
 * sprite's left edge. Transparent pixels are left out entirely so the text under
 * them survives untouched. `from`/`to` clip the sprite to a column range, which
 * is how a sprite is cut off cleanly at the screen edge.
 */
export function renderCellRow(
    sprite: Sprite,
    cellRow: number,
    from = 0,
    to = columns(sprite),
): Array<{ column: number; cells: string[] }> {
    const runs: Array<{ column: number; cells: string[] }> = [];
    let current: { column: number; cells: string[] } | undefined;

    for (let column = Math.max(0, from); column < to; column++) {
        const painted = cell(pixel(sprite, cellRow * 2, column), pixel(sprite, cellRow * 2 + 1, column));
        if (painted === undefined) {
            if (current) {
                runs.push(current);
                current = undefined;
            }
            continue;
        }
        if (current) {
            current.cells.push(painted);
        } else {
            current = { column, cells: [painted] };
        }
    }
    if (current) {
        runs.push(current);
    }
    return runs;
}

/** Reset foreground and background after a run of cells. */
export const CELL_RESET = RESET;

/** Small Mario, mid stride: cap, sideburn, mustache, overalls, legs apart. */
/**
 * Small Mario in side profile, facing the way he runs. Ten by fourteen pixels.
 *
 * The face follows the reference. The eye is a one pixel wide, two pixel tall bar
 * set into the middle of the face, and the row across the middle of the nose puts
 * a skin pixel one column further out, so the nose tips past the profile above and
 * below it. The cap brim reaches that same column. Below the eye a single mustache
 * pixel sits diagonally to the right, then the mustache bar, with the jaw left
 * empty where the hair and mustache end so the face narrows into a jaw instead of
 * finishing in a block of brown. The hair copies the reference's bracket shape: a
 * wide band under the brim, then one column bumping out to the left with the ear
 * notched between two hair columns, then hair below the ear.
 *
 * The body is drawn as a chest, a chest with the overall straps, and the hips, so
 * both arms have somewhere to hang from. Earlier there was one row between head
 * and legs and the hand in it floated on its own, which read as an armless sprite.
 *
 * The legs stay vertical and the feet stay under the body. Splaying them outward
 * into a V read as a wide stance rather than a walk, so the stride is carried by
 * the shoes moving a column or two and by the arms swinging, not by the legs
 * angling out to the edges of the sprite.
 */
const MARIO_HEAD = [
    "...RRRR...",
    "..RRRRRRRR",
    "..HHHSSS..",
    ".HSHSSESS.",
    ".HSHSSESSS",
    ".HHSSSSHS.",
    "...SSHHH..",
] as const;

function mario(body: readonly string[], legs: readonly string[], low = false): Sprite {
    const rows = [...MARIO_HEAD, ...body, ...legs];
    // A contact frame sits the whole body one pixel lower, so it starts with a
    // blank row and has one row less of leg. Every frame stays fourteen rows tall,
    // which keeps the feet on the same line.
    return { pixels: low ? ["..........", ...rows] : rows };
}

/**
 * Shoulders with both arms, chest with the overall straps, then hips with a hand
 * at each side. The hands rise in turn across the cycle so the arms swing with
 * the walk rather than hanging dead still.
 */
const ARMS_NEUTRAL = [".RRRRRRRR.", ".RRROORRR.", ".SOOOOOOS."] as const;
/** Back arm swung forward, hand up at the shoulder. */
const ARMS_BACK_UP = [".RRRRRRRR.", ".SRROORRR.", "..OOOOOOS."] as const;
/** Front arm swung forward, hand up at the shoulder. */
const ARMS_FRONT_UP = [".RRRRRRRR.", ".RRROORRS.", ".SOOOOOO.."] as const;

/**
 * Every shoe extends one column to the right of its leg, so both feet point the
 * way he is walking. A shoe that overhangs its leg on the left reads as a foot
 * pointing backwards, and one with nothing above it reads as a detached blob.
 *
 * The classic four frame cycle is contact, passing, contact, passing, and the body
 * rides one pixel higher on the passing frames with the legs extended under it.
 * That bob is what carries the weight transfer; without it the poses read as
 * stills of different stances rather than as one motion. Contact frames therefore
 * start with a blank row and sit a pixel lower, which is why they look shorter.
 *
 * Nothing here reaches outside the body silhouette. A back leg that swings out
 * past the torso is the one frame that looks wrong next to the others.
 */

/** Contact: both feet down, body low, back arm swung forward. */
export const MARIO_WALK_A: Sprite = mario(
    ARMS_BACK_UP,
    [
        "..OO..OO..",
        "..OO..OO..",
        "..KKK.KKK.",
    ],
    true,
);

/** Passing: back foot up and swinging forward, body one pixel higher. */
export const MARIO_WALK_B: Sprite = mario(ARMS_NEUTRAL, [
    "..OO..OO..",
    "..OO..OO..",
    "..KKK.OO..",
    "......KKK.",
]);

/** Contact again, front arm swung forward instead. */
export const MARIO_WALK_C: Sprite = mario(
    ARMS_FRONT_UP,
    [
        "..OO..OO..",
        "..OO..OO..",
        "..KKK.KKK.",
    ],
    true,
);

/** Passing again, this time the front foot is the one off the ground. */
export const MARIO_WALK_D: Sprite = mario(ARMS_NEUTRAL, [
    "..OO..OO..",
    "..OO.OO...",
    "..OO.KKK..",
    "..KKK.....",
]);

/**
 * The walk cycle: contact, back foot up, contact, front foot up. Each leg leaves
 * the ground once per cycle, and the arms swing with it.
 */
export const MARIO_WALK: readonly Sprite[] = [MARIO_WALK_A, MARIO_WALK_B, MARIO_WALK_C, MARIO_WALK_D];

/** Airborne: same body, legs together with a gap between them, feet tucked. */
export const MARIO_JUMP: Sprite = mario(ARMS_NEUTRAL, [
    "..OO..OO..",
    "..OO..OO..",
    "..KKK.KKK.",
    "..........",
]);

/**
 * The goal pole: a green shaft with a ball on top, one pixel wide so it reads as a
 * pole rather than a wall. Sixteen cell rows, so it runs from just under the top of
 * the band down to the row Mario stands on.
 */
export const POLE: Sprite = {
    pixels: ["Q", ...Array.from({ length: 35 }, () => "P")],
};

/**
 * The Mushroom Kingdom flag: a white pennant, pointed at the top-left with the
 * vertical edge against the pole, and the emblem in the same green as the shaft.
 * Six by six pixels, about two thirds of Mario's height, which is what the original
 * sprite is.
 */
export const FLAG: Sprite = {
    pixels: [
        "WWWWWWWW",
        ".WWWPPWW",
        "..WWPPWW",
        "...WWWWW",
        "....WWWW",
        ".....WWW",
        "......WW",
        ".......W",
    ],
};

/**
 * Hanging off the pole: body against it on his right, legs together, and the strip of
 * shirt down his right edge is the arm wrapped round the shaft. He comes down the
 * near side of the pole, hugging it, the way the game does it.
 */
export const MARIO_SLIDE: Sprite = {
    pixels: [
        "...RRRR...",
        "..RRRRRRRR",
        "..HHHSSS..",
        ".HSHSSESS.",
        ".HSHSSESSS",
        ".HHSSSSHSR",
        "...SSHHH.R",
        ".RRRRRRRRR",
        ".RRROORRR.",
        "..OOOOOO..",
        "..OO..OO..",
        "..OO..OO..",
        "..KKK.KKK.",
        "..........",
    ],
};

/**
 * A firework burst in five frames, twelve pixels across, drawn the way the level-end
 * bursts in the game are: a white core ringed in orange and shelled in red. It grows
 * from a speck to a small circle, then a bigger one, then the full burst, and the
 * last frame blows the shell out into a hollow ring with the middle empty.
 */
const FIREWORK_SPECK: Sprite = {
    pixels: [
        "............",
        "............",
        "............",
        "............",
        "............",
        ".....WW.....",
        ".....WW.....",
        "............",
        "............",
        "............",
        "............",
        "............",
    ],
};
const FIREWORK_SMALL: Sprite = {
    pixels: [
        "............",
        "............",
        "............",
        "............",
        "....AAAA....",
        "....AWWA....",
        "....AWWA....",
        "....AAAA....",
        "............",
        "............",
        "............",
        "............",
    ],
};
const FIREWORK_MEDIUM: Sprite = {
    pixels: [
        "............",
        "............",
        "............",
        "....AAAA....",
        "...AWWWWA...",
        "...AWWWWA...",
        "...AWWWWA...",
        "...AWWWWA...",
        "....AAAA....",
        "............",
        "............",
        "............",
    ],
};
const FIREWORK_BURST: Sprite = {
    pixels: [
        "............",
        "....I..I....",
        "...IIIIII...",
        "..IIAAAAII..",
        ".IIAWWWWAII.",
        ".IAWWWWWWAI.",
        ".IAWWWWWWAI.",
        ".IIAWWWWAII.",
        "..IIAAAAII..",
        "...IIIIII...",
        "....I..I....",
        "............",
    ],
};
const FIREWORK_OPEN: Sprite = {
    pixels: [
        "............",
        "...A....A...",
        "..I......I..",
        "............",
        ".A........A.",
        "............",
        "............",
        ".A........A.",
        "............",
        "..I......I..",
        "...A....A...",
        "............",
    ],
};

/** The burst, in order. */
export const FIREWORK: readonly Sprite[] = [FIREWORK_SPECK, FIREWORK_SMALL, FIREWORK_MEDIUM, FIREWORK_BURST, FIREWORK_OPEN];

/** A puff of dust kicked up on landing. */
export const DUST: Sprite = {
    pixels: ["UU", "UU"],
};

/**
 * The coin is a tall oval, four by six pixels, so it reads as a coin rather than
 * a ball. The spin narrows it through three widths; the renderer centers each
 * frame on the same column so it turns in place.
 */
const COIN_WIDE: Sprite = {
    pixels: [
        ".DD.",
        "DYYD",
        "DYYD",
        "DYYD",
        "DYYD",
        ".DD.",
    ],
};

/** Coin turning. */
const COIN_NARROW: Sprite = {
    pixels: [
        ".D.",
        "DYD",
        "DYD",
        "DYD",
        "DYD",
        ".D.",
    ],
};

/** Coin edge on. */
const COIN_EDGE: Sprite = {
    pixels: [
        "D",
        "Y",
        "Y",
        "Y",
        "Y",
        "D",
    ],
};

/** The spin cycle: wide, narrow, edge, narrow. */
export const COIN_SPIN: readonly Sprite[] = [COIN_WIDE, COIN_NARROW, COIN_EDGE, COIN_NARROW];

/**
 * Blocks are eight pixels square. The outline is gone rather than filled in, so
 * the block itself is smaller: fill to the edge, a black stud one pixel in from
 * each corner, and a question mark in the darker orange with a row of fill left
 * under the dot.
 */
const BLOCK_SIZE = 8;
/** Studs sit one pixel in from the edge, so they stay visible against the fill. */
const STUD_INSET = 1;
const QUESTION_MARK_TOP = 1;
const QUESTION_MARK_LEFT = 2;
const QUESTION_MARK = [
    ".NN.",
    "N..N",
    "...N",
    "..N.",
    "....",
    "..N.",
];

function buildBlock(fill: string, mark: string, withQuestionMark: boolean): Sprite {
    const pixels: string[] = [];
    for (let row = 0; row < BLOCK_SIZE; row++) {
        let line = "";
        for (let column = 0; column < BLOCK_SIZE; column++) {
            const stud =
                (row === STUD_INSET || row === BLOCK_SIZE - 1 - STUD_INSET) &&
                (column === STUD_INSET || column === BLOCK_SIZE - 1 - STUD_INSET);
            const glyph = withQuestionMark
                ? QUESTION_MARK[row - QUESTION_MARK_TOP]?.[column - QUESTION_MARK_LEFT]
                : undefined;
            line += stud ? "N" : glyph === "N" ? mark : fill;
        }
        pixels.push(line);
    }
    return { pixels };
}

/** The classic question block: orange fill, darker orange mark, black studs. */
export const BRICK = buildBlock("F", "B", true);

/**
 * What a block becomes once it has been hit: the same box and studs in a darker
 * red, with no mark.
 */
export const BRICK_USED = buildBlock("G", "B", false);
