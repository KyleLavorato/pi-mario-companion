/**
 * The animation itself: Mario walks the width of the terminal along the top edge
 * of the prompt box, jumps to bump the floating bricks, collects a coin out of
 * each one, and walks off the far side.
 *
 * The overlay is a horizontal band a few rows tall rather than a full screen, so
 * the transcript above it keeps streaming. Each frame reads the layout lines the
 * renderer produced for this frame (before overlays are composited onto them) and
 * repaints that band with the sprites stamped on top. That is what makes the
 * background look transparent: the band shows the live UI underneath it, not a
 * snapshot, so text scrolling past and keys typed into the editor stay visible.
 */

import {
    CURSOR_MARKER,
    compositeTuiLine,
    stripTerminalSequences,
    visibleWidth,
    type Component,
    type OverlayOptions,
    type TUI,
} from "@earendil-works/pi-tui";
import {
    BRICK,
    BRICK_USED,
    CELL_RESET,
    COIN_SPIN,
    DUST,
    FLAG,
    FIREWORK,
    MARIO_JUMP,
    MARIO_SLIDE,
    MARIO_WALK,
    MARIO_WALK_A,
    POLE,
    type Sprite,
    cellRows,
    columns,
    renderCellRow,
} from "./sprites.ts";

const MARIO_TALL = cellRows(MARIO_WALK_A);
const MARIO_WIDE = columns(MARIO_WALK_A);
const BRICK_TALL = cellRows(BRICK);
const BRICK_WIDE = columns(BRICK);
const COIN_TALL = cellRows(COIN_SPIN[0]!);

/** Rows between Mario's head and the underside of the blocks. */
const GAP_ROWS = 2;
/**
 * Rows of clear space above the blocks. The block bounces up a row at the moment
 * it is hit, which is also the moment the coin appears, so the coin needs enough
 * headroom to start on the lifted block's top edge and climb from there. It has to
 * be able to climb its full two rows and still fit: too little headroom and the
 * coin gets clipped by the top of the band on the way up.
 */
const COIN_HEADROOM = 5;
/** Row index of the row Mario's feet stand on, counted from the top of the band. */
const FEET_ROW = MARIO_TALL - 1 + GAP_ROWS + BRICK_TALL + COIN_HEADROOM;
export const BAND_HEIGHT = FEET_ROW + 1;
const MARIO_TOP_ROW = FEET_ROW - MARIO_TALL + 1;
const BRICK_TOP_ROW = MARIO_TOP_ROW - GAP_ROWS - BRICK_TALL;

const POLE_TALL = cellRows(POLE);
const POLE_WIDE = columns(POLE);
const FLAG_WIDE = columns(FLAG);
const FLAG_TALL = cellRows(FLAG);
/** The pole runs from this row down to the ground. */
export const POLE_TOP_ROW = FEET_ROW - POLE_TALL + 1;
/**
 * Columns kept clear on the right so a block never lands on the pole, and so there
 * is room for the pole and for Mario hanging off its right hand side.
 */
/** Columns left free at the right edge, past the pole. */
const POLE_MARGIN = 3;
/**
 * How high he grabs it, in rows above the ground. High enough that his cap passes
 * the flag on the way up, so he goes down the near side of the shaft past it.
 */
const GRAB_ROWS = 9;
/** Columns short of the pole that he takes off from, so the leap has an arc to it. */
const JUMP_RUN_UP = 4;
/**
 * Columns kept clear on the right: the pole, the margin past it, and the lane Mario
 * takes off from and stands in, so a block never ends up under any of it.
 */
const POLE_RESERVE = POLE_MARGIN + POLE_WIDE + MARIO_WIDE + JUMP_RUN_UP - BRICK_WIDE;
/** How long the jump up to the pole takes, and then the slide back down. */
const GRAB_MS = 800;
const SLIDE_MS = 1400;
/** The flag hangs here, just under the ball, and comes down to there. */
export const FLAG_TOP_ROW = 1;
const FLAG_BOTTOM_ROW = FEET_ROW - FLAG_TALL;
/** How long a landing puff lasts. */
const DUST_MS = 160;
/** Chance of fireworks at all once he has the flag, and the sizes they come in. */
const FIREWORK_CHANCE = 1 / 3;
const FIREWORK_COUNTS = [1, 3, 6];
/** How long one burst lasts, and how long the gaps between them. */
const FIREWORK_MS = 1300;
const FIREWORK_FRAME_MS = FIREWORK_MS / FIREWORK.length;
const FIREWORK_STAGGER_MS = 1500;
/** A beat after he leaves the screen before the first one goes up. */
const FIREWORK_DELAY_MS = 400;
/** Bursts stay in the top this-many-thirds of the screen. */
export const FIREWORK_SKY = 2;

/**
 * Close the two attributes that visibly bleed across blank cells: strikethrough
 * and underline. Colors are deliberately left alone, so a line with a background
 * (a user message band, a highlighted row) still fills the band's width. Without
 * this, a struck-through todo row painted a rule all the way across the screen and
 * looked like lines being dragged out of the todo list.
 */
const STYLE_CLOSE = "\x1b[29m\x1b[24m";

/** Frame pacing: 30fps, which is enough to look smooth and cheap enough to repaint a band. */
const TICK_MS = 33;
/**
 * How long each walk pose holds. Tying this to the column advance meant one pose
 * per 320ms, which reads as a slideshow; four poses at 240ms each is a steady
 * walk. Slower than this and the feet skate, faster and the stride cannot keep up
 * with the ground, so it sits just under the stride distance.
 */
const WALK_FRAME_MS = 240;
/** Stately stroll: the run takes about a minute on a normal width terminal. */
const COLUMNS_PER_SECOND = 3.125;
/** He keeps drifting forward while airborne, but slower. */
const JUMP_DRIFT = 0.45;
const JUMP_MS = 900;
/** He reaches the block at the top of the arc, so that is when it gets hit. */
const HIT_MS = JUMP_MS / 2;
/** Rows he rises at the top of the arc. Equal to the gap, so his cap just meets
 * the underside of the block instead of overlapping it. */
const JUMP_ROWS = GAP_ROWS;
const BUMP_MS = 260;
const COIN_RISE_MS = 800;
const COIN_SPIN_MS = 90;
/** Where the bricks float, as a fraction of the terminal width. */
const BRICK_POSITIONS = [0.28, 0.56, 0.84];

/** How many blocks float along the run. */
const BLOCK_COUNT = 3;
/** Smallest clear gap between two blocks, in columns. */
const BLOCK_MIN_GAP = 3;
/** Where the pole stands for a given terminal width. */
export function poleColumnFor(width: number): number {
    return Math.max(1, width - POLE_MARGIN - POLE_WIDE);
}

/**
 * Below this the blocks, the gaps between them and the pole cannot all fit on the
 * row, so the animation does not run at all rather than overlap itself.
 */
export const MIN_WIDTH = BLOCK_COUNT * BRICK_WIDE + (BLOCK_COUNT - 1) * BLOCK_MIN_GAP + POLE_RESERVE + 2;

/** How long after the previous one each block drops in. */
const BLOCK_INTERVAL_MS = 2000;
/** A beat after the last block lands before Mario sets off. */
const WALK_DELAY_MS = 600;

/**
 * Spread the blocks across the row at random, never closer than the minimum gap.
 *
 * Each block gets its own slice of the row and lands anywhere inside it, then a
 * pass pushes any that ended up too close apart. Picking fully random positions
 * and retrying would let two blocks bunch up with a huge empty stretch beside
 * them, which looks broken even though nothing overlaps.
 */
export function planBlocks(width: number, count = BLOCK_COUNT): number[] {
    const usable = Math.max(0, width - BRICK_WIDE - POLE_RESERVE);
    const band = usable / count;
    const columns: number[] = [];

    for (let index = 0; index < count; index++) {
        const start = index * band;
        // Stop short enough that the next block cannot start inside the gap.
        const end = Math.max(start, (index + 1) * band - BLOCK_MIN_GAP - BRICK_WIDE);
        columns.push(Math.round(start + Math.random() * (end - start)));
    }

    for (let index = 1; index < columns.length; index++) {
        columns[index] = Math.max(columns[index]!, columns[index - 1]! + BRICK_WIDE + BLOCK_MIN_GAP);
    }
    const overflow = (columns[columns.length - 1] ?? 0) - usable;
    if (overflow > 0) {
        for (let index = 0; index < columns.length; index++) {
            columns[index] = Math.max(0, columns[index]! - overflow);
        }
    }
    return columns;
}

interface Brick {
    column: number;
    /** Elapsed time at which this block drops in. */
    appearsAt: number;
    /** True once Mario has hit it, which switches it to the spent block. */
    hit: boolean;
    /** Elapsed time of the last bump, or -1 when it is sitting still. */
    bumpedAt: number;
}

/** Debug overrides for one run. */
export interface RunOptions {
    /** Multiplier on the animation speed. */
    speed?: number;
    /** Force a firework count instead of leaving it to the one in three chance. */
    fireworks?: number;
}

interface Firework {
    /** Absolute screen row and column of the burst. */
    row: number;
    column: number;
    startedAt: number;
}

interface Coin {
    /** Column the coin spins around, so each spin frame stays centered. */
    centerColumn: number;
    startedAt: number;
}

/** Layout lines are only exposed on the fullscreen renderer's internal state. */
interface ScreenInternals {
    currentLayout?: { lines?: string[] };
}

/**
 * The lines the renderer laid out for the current frame, before overlays were
 * composited onto them. One frame stale, because the renderer records the layout
 * after compositing, and clean either way: it never contains our own sprites.
 *
 * Deliberately not falling back to the previous rendered screen, which does
 * contain them and would smear a trail behind Mario.
 */
function captureLayoutLines(tui: TUI): string[] {
    const internals = tui as unknown as ScreenInternals;
    const layout = internals.currentLayout?.lines;
    return Array.isArray(layout) ? layout : [];
}

/**
 * Row Mario stands on. The top edge of the prompt box is the nicest ground line:
 * the cursor marker puts us inside the box, and the box rule above it is where
 * he runs. Falls back to just above the cursor, then to the bottom of the screen.
 */
function findGroundRow(lines: readonly string[]): number {
    let cursorRow = -1;
    for (let row = lines.length - 1; row >= 0; row--) {
        if ((lines[row] ?? "").includes(CURSOR_MARKER)) {
            cursorRow = row;
            break;
        }
    }

    const start = cursorRow >= 0 ? cursorRow - 1 : lines.length - 1;
    for (let row = start; row >= Math.max(0, start - 12); row--) {
        const plain = stripTerminalSequences(lines[row] ?? "").trim();
        if (plain.length >= 8 && /^\u2500+$/u.test(plain)) {
            return row;
        }
    }
    if (cursorRow >= 0) {
        return Math.max(0, cursorRow - 1);
    }
    return Math.max(0, lines.length - 5);
}

/**
 * Test seam: the state the checks drive directly. The animation normally runs off
 * its own interval, so the checks step it by hand instead of waiting in real time.
 */
export interface MarioRunInternals {
    advance(delta: number): void;
    elapsed: number;
    phase: "walk" | "jump" | "grab" | "slide";
    bandTop: number;
    flagRow(): number;
    fireworks: ReadonlyArray<{ row: number; column: number; startedAt: number }>;
    fireworksPlaying(): boolean;
    marioColumn: number;
    walkStartsAt: number;
    bricks: ReadonlyArray<{ column: number; appearsAt: number; hit: boolean }>;
    coin: { centerColumn: number; startedAt: number } | undefined;
    poleColumn: number;
    poleShownAt: number;
    lift(): number;
    walkFrame(): { pixels: readonly string[] };
}

export class MarioRun implements Component {
    private readonly tui: TUI;
    private readonly overlayOptions: OverlayOptions;
    private readonly finish: () => void;
    /** Terminal width from the last render, so a resize mid-run still ends the walk. */
    private width: number;

    private timer: ReturnType<typeof setInterval> | undefined;
    private elapsed = 0;
    private lastTick = 0;
    private done = false;

    private marioColumn = -MARIO_WIDE;
    private phase: "walk" | "jump" | "grab" | "slide" = "walk";
    private jumpElapsed = 0;
    private hit = false;
    private jumpingBrick = -1;
    private bricks: Brick[];
    private coin: Coin | undefined;
    private bandTop = 0;
    /** When the last block lands, after which Mario starts walking. */
    private readonly walkStartsAt: number;
    /** Where the goal pole stands, and when it appeared, or -1 while it is hidden. */
    private poleColumn: number;
    private poleShownAt = -1;
    /** Elapsed time within the slide down the pole. */
    private slideElapsed = 0;
    /** How far down the pole the flag has slid. */
    private flagRowValue = FLAG_TOP_ROW;
    /** He only rides the pole once; after landing he walks past it. */
    private slid = false;
    /** Landing puff: when it started and where it sits, or -1 when there is none. */
    private dustAt = -1;
    private dustColumn = 0;
    /** Bursts set off once he has walked off. */
    private fireworks: Firework[] = [];
    /** Whether this run's firework count has been decided yet. */
    private fireworksResolved = false;
    /** Terminal height from the last render, so bursts land inside the screen. */
    private screenHeight: number;
    private readonly options: RunOptions;
    /** Undo for the patched hasOverlay probe. */
    private restoreOverlayProbe: (() => void) | undefined;
    /** Last clean layout, held for the odd frame where the renderer has none. */
    private lastLayout: string[] = [];

    constructor(tui: TUI, overlayOptions: OverlayOptions, finish: () => void, options: RunOptions = {}) {
        this.tui = tui;
        this.overlayOptions = overlayOptions;
        this.finish = finish;
        this.options = options;
        this.width = Math.max(1, tui.terminal.columns);
        this.screenHeight = Math.max(BAND_HEIGHT, tui.terminal.rows);
        this.bricks = planBlocks(this.width).map((column, index) => ({
            column,
            appearsAt: index * BLOCK_INTERVAL_MS,
            hit: false,
            bumpedAt: -1,
        }));
        this.walkStartsAt = (this.bricks.length - 1) * BLOCK_INTERVAL_MS + WALK_DELAY_MS;
        // He hugs the near side of the pole, so the only thing that has to fit to the
        // right of it is the margin at the edge.
        this.poleColumn = poleColumnFor(this.width);
    }

    /** Start the clock. Call once, after the overlay is on screen. */
    start(): void {
        this.lastTick = Date.now();
        this.silenceOverlayProbes();
        this.timer = setInterval(() => this.tick(), TICK_MS);
    }

    /**
     * Some extensions stand down entirely while `tui.hasOverlay()` reports an
     * overlay, on the assumption that a modal owns the screen and anything of
     * theirs underneath it would be clipped. A band above the editor is not that,
     * so for the length of a run this ignores its own overlay entry and the rest of
     * the UI keeps drawing underneath Mario. A real modal still counts.
     */
    private silenceOverlayProbes(): void {
        const tui = this.tui as unknown as {
            hasOverlay?: () => boolean;
            overlayStack?: Array<{ component: unknown }>;
            isOverlayVisible?: (entry: unknown) => boolean;
        };
        const stack = tui.overlayStack;
        const isVisible = tui.isOverlayVisible;
        if (!Array.isArray(stack) || typeof tui.hasOverlay !== "function" || typeof isVisible !== "function") {
            return;
        }
        const original = tui.hasOverlay;
        tui.hasOverlay = () => stack.some((entry) => entry.component !== this && isVisible.call(tui, entry));
        this.restoreOverlayProbe = () => {
            tui.hasOverlay = original;
        };
    }

    /** Stop the clock without completing the overlay, for shutdown. */
    stop(): void {
        if (this.timer !== undefined) {
            clearInterval(this.timer);
            this.timer = undefined;
        }
        this.restoreOverlayProbe?.();
        this.restoreOverlayProbe = undefined;
        this.done = true;
    }

    private tick(): void {
        const now = Date.now();
        const delta = Math.min(200, now - this.lastTick);
        this.lastTick = now;
        this.advance(delta);
        if (this.done) {
            return;
        }
        this.tui.requestRender();
    }

    private advance(deltaMs: number): void {
        const delta = deltaMs * (this.options.speed ?? 1);
        this.elapsed += delta;
        // Nothing moves until the blocks have finished dropping in; Mario is still
        // off screen to the left and the blocks are still appearing.
        if (this.elapsed < this.walkStartsAt) {
            return;
        }
        const step = (COLUMNS_PER_SECOND * delta) / 1000;

        // The pole turns up once the last block has been hit, so the finish is
        // waiting for him when he gets there.
        if (this.poleShownAt < 0 && this.bricks.every((brick) => brick.hit)) {
            this.poleShownAt = this.elapsed;
        }

        if (this.phase === "grab") {
            // He takes off a few columns back and arcs across onto the near side of the
            // shaft. Vertical eases out so he settles at the top, horizontal is steady
            // so it reads as a leap rather than a hop.
            this.slideElapsed += delta;
            const progress = Math.min(1, this.slideElapsed / GRAB_MS);
            this.marioColumn = this.poleColumn - MARIO_WIDE - JUMP_RUN_UP + JUMP_RUN_UP * progress;
            if (this.slideElapsed >= GRAB_MS) {
                this.phase = "slide";
                this.slideElapsed = 0;
                this.marioColumn = this.poleColumn - MARIO_WIDE;
            }
        } else if (this.phase === "slide") {
            this.slideElapsed += delta;
            // The flag comes down with him, all the way to the bottom of the shaft.
            const progress = Math.min(1, this.slideElapsed / SLIDE_MS);
            this.flagRowValue = Math.round(FLAG_TOP_ROW + (FLAG_BOTTOM_ROW - FLAG_TOP_ROW) * progress);
            if (this.slideElapsed >= SLIDE_MS) {
                this.phase = "walk";
                this.slid = true;
                this.kickUpDust();
            }
        } else if (this.phase === "walk") {
            this.marioColumn += step;
            const next = this.nextBrick();
            if (next !== -1 && this.marioColumn + MARIO_WIDE / 2 >= this.bricks[next]!.column + BRICK_WIDE / 2) {
                this.phase = "jump";
                this.jumpElapsed = 0;
                this.hit = false;
                this.jumpingBrick = next;
            } else if (!this.slid && this.poleShownAt >= 0 && this.marioColumn >= this.poleColumn - MARIO_WIDE - JUMP_RUN_UP) {
                // Far enough back to have a run at it. He leaps up and hugs the near
                // side of the shaft on the way down.
                this.phase = "grab";
                this.slideElapsed = 0;
                this.marioColumn = this.poleColumn - MARIO_WIDE - JUMP_RUN_UP;
            }
        } else {
            this.jumpElapsed += delta;
            this.marioColumn += step * JUMP_DRIFT;
            const brick = this.bricks[this.jumpingBrick];
            if (!this.hit && this.jumpElapsed >= HIT_MS && brick) {
                this.hit = true;
                brick.hit = true;
                brick.bumpedAt = this.elapsed;
                this.coin = { centerColumn: brick.column + Math.floor(BRICK_WIDE / 2), startedAt: this.elapsed };
            }
            if (this.jumpElapsed >= JUMP_MS) {
                this.phase = "walk";
                this.jumpingBrick = -1;
                this.kickUpDust();
            }
        }

        if (this.coin && this.elapsed - this.coin.startedAt > COIN_RISE_MS) {
            this.coin = undefined;
        }
        if (this.marioColumn > this.width + MARIO_WIDE) {
            // Off the screen: only now does the finale start, and the run waits for
            // the last burst before it clears.
            this.startFireworks();
            if (!this.fireworksPlaying()) {
                this.finishOnce();
            }
        }
    }

    /**
     * Set off the fireworks, if this run gets any. One run in three does, and then
     * it is one, three or six bursts, each at its own spot on the screen. A debug
     * count skips the chance. This is called once he has walked off, so the finale
     * plays to an empty stage rather than over the top of him leaving.
     */
    private startFireworks(): void {
        if (this.fireworksResolved) {
            return;
        }
        this.fireworksResolved = true;
        const forced = this.options.fireworks;
        const count = forced !== undefined ? forced : Math.random() < FIREWORK_CHANCE ? FIREWORK_COUNTS[Math.floor(Math.random() * FIREWORK_COUNTS.length)]! : 0;
        const widest = Math.max(...FIREWORK.map(columns));
        const tallest = Math.max(...FIREWORK.map(cellRows));
        // Down to two thirds of the screen at most, so they burst in the sky rather
        // than over the blocks and the editor.
        const skyline = Math.floor((this.screenHeight * FIREWORK_SKY) / 3) - tallest;
        const first = this.elapsed + FIREWORK_DELAY_MS;
        for (let index = 0; index < count; index++) {
            this.fireworks.push({
                row: 1 + Math.floor(Math.random() * Math.max(1, skyline)),
                column: Math.floor(Math.random() * Math.max(1, this.width - widest)),
                startedAt: first + index * FIREWORK_STAGGER_MS,
            });
        }
    }

    /** True while a burst is going or still to come, so the run waits for the lot. */
    private fireworksPlaying(): boolean {
        return this.fireworks.some((firework) => this.elapsed < firework.startedAt + FIREWORK_MS);
    }

    /** Leave a puff of dust at his feet for a moment. */
    private kickUpDust(): void {
        this.dustAt = this.elapsed;
        this.dustColumn = Math.round(this.marioColumn);
    }

    /** Index of the next brick he has not jumped at yet. */
    private nextBrick(): number {
        return this.bricks.findIndex((brick) => !brick.hit);
    }

    private finishOnce(): void {
        if (this.done) {
            return;
        }
        this.done = true;
        this.stop();
        this.finish();
    }

    /** How far above the ground he is: the jump arc, or the slide down the pole. */
    /** Where the flag sits. It stays there once it has come down. */
    flagRow(): number {
        return this.flagRowValue;
    }

    private lift(): number {
        if (this.phase === "jump") {
            const progress = Math.min(1, this.jumpElapsed / JUMP_MS);
            return Math.round(JUMP_ROWS * Math.sin(Math.PI * progress));
        }
        if (this.phase === "grab") {
            // Ease out: quick off the ground, settling as he reaches the top.
            const progress = Math.min(1, this.slideElapsed / GRAB_MS);
            return Math.round(GRAB_ROWS * Math.sin((Math.PI / 2) * progress));
        }
        if (this.phase === "slide") {
            const progress = Math.min(1, this.slideElapsed / SLIDE_MS);
            return Math.max(0, Math.round(GRAB_ROWS * (1 - progress)));
        }
        return 0;
    }

    private walkFrame(): Sprite {
        if (this.phase === "grab" || this.phase === "slide") {
            return MARIO_SLIDE;
        }
        if (this.phase === "jump") {
            return MARIO_JUMP;
        }
        const index = Math.floor(this.elapsed / WALK_FRAME_MS) % MARIO_WALK.length;
        return MARIO_WALK[index]!;
    }

    render(width: number): string[] {
        const captured = captureLayoutLines(this.tui);
        const lines = captured.length > 0 ? captured : this.lastLayout;
        this.lastLayout = lines;
        if (lines.length === 0) {
            return [];
        }
        this.width = Math.max(1, width);
        const height = Math.max(lines.length, this.tui.terminal.rows, BAND_HEIGHT);
        this.screenHeight = height;
        const ground = findGroundRow(lines);
        // Mario's band, clamped so it always fits on screen.
        const bandTop = Math.max(0, Math.min(ground - FEET_ROW, height - BAND_HEIGHT));
        this.bandTop = bandTop;
        // The overlay covers the whole screen so fireworks can land anywhere on it,
        // and the band is just where Mario walks. Every row is passed through, so
        // outside the band it is the live UI, untouched.
        this.overlayOptions.row = 0;

        const frame: string[] = [];
        for (let row = 0; row < height; row++) {
            // Close strike and underline at the end of the captured text, then pad the
            // row out to the full width ourselves. Everything the compositor would add
            // after that point (the gap before a sprite, the width padding) otherwise
            // inherits the attribute: a struck-through todo row painted a rule right
            // across the screen, which looked like lines dragged out of the todo list.
            const baseLine = lines[row] ?? "";
            const pad = Math.max(0, width - visibleWidth(baseLine));
            frame.push(baseLine + STYLE_CLOSE + " ".repeat(pad));
        }

        /** Paint one cell row of a sprite at an absolute screen row. */
        const paint = (sprite: Sprite, cellRow: number, screenRow: number, column: number): void => {
            if (screenRow < 0 || screenRow >= height) {
                return;
            }
            const from = Math.max(0, -column);
            const to = Math.min(columns(sprite), width - column);
            if (to <= from) {
                return;
            }
            let line = frame[screenRow]!;
            for (const run of renderCellRow(sprite, cellRow, from, to)) {
                const start = column + run.column;
                const text = run.cells.join("") + CELL_RESET;
                line = compositeTuiLine(line, text, start, run.cells.length, width);
            }
            frame[screenRow] = line;
        };
        /** Paint at a row counted from the top of Mario's band. */
        const paintBand = (sprite: Sprite, cellRow: number, bandRow: number, column: number): void => {
            paint(sprite, cellRow, bandTop + bandRow, column);
        };

        for (const brick of this.bricks) {
            // Blocks drop in one at a time, left to right.
            if (this.elapsed < brick.appearsAt) {
                continue;
            }
            const bumped = brick.bumpedAt >= 0 && this.elapsed - brick.bumpedAt < BUMP_MS;
            const sprite = brick.hit ? BRICK_USED : BRICK;
            for (let row = 0; row < BRICK_TALL; row++) {
                paintBand(sprite, row, BRICK_TOP_ROW - (bumped ? 1 : 0) + row, brick.column);
            }
        }

        // The goal pole, with its flag coming down the left of the shaft. Drawn over
        // the blocks so the flag is never hidden by one while it descends.
        if (this.poleShownAt >= 0) {
            for (let row = 0; row < POLE_TALL; row++) {
                paintBand(POLE, row, POLE_TOP_ROW + row, this.poleColumn);
            }
            for (let row = 0; row < FLAG_TALL; row++) {
                paintBand(FLAG, row, this.flagRow() + row, this.poleColumn - FLAG_WIDE);
            }
        }

        if (this.coin) {
            const progress = Math.min(1, (this.elapsed - this.coin.startedAt) / COIN_RISE_MS);
            // The block is a row higher while it bounces, so the coin starts with its
            // bottom edge on that lifted top and climbs away from it. The climb is
            // capped so the whole coin stays inside the band; letting it run past the
            // top row clipped the top third off the coin for the last part of the rise.
            const climb = Math.max(0, BRICK_TOP_ROW - COIN_TALL);
            const rise = Math.min(climb, Math.round(progress * 2));
            const spin = Math.floor((this.elapsed - this.coin.startedAt) / COIN_SPIN_MS) % COIN_SPIN.length;
            const sprite = COIN_SPIN[spin]!;
            const left = this.coin.centerColumn - Math.floor(columns(sprite) / 2);
            for (let row = 0; row < COIN_TALL; row++) {
                paintBand(sprite, row, BRICK_TOP_ROW - COIN_TALL - rise + row, left);
            }
        }

        // Landing puff, kicked out to either side of his feet. Drawn before him so
        // it sits behind his shoes rather than stamping over them.
        if (this.dustAt >= 0 && this.elapsed - this.dustAt < DUST_MS) {
            paintBand(DUST, 0, FEET_ROW, this.dustColumn);
            paintBand(DUST, 0, FEET_ROW, this.dustColumn + MARIO_WIDE - columns(DUST));
        }

        // He only appears once the last block has landed.
        if (this.elapsed >= this.walkStartsAt) {
            const sprite = this.walkFrame();
            const top = MARIO_TOP_ROW - this.lift();
            for (let row = 0; row < MARIO_TALL; row++) {
                paintBand(sprite, row, top + row, Math.round(this.marioColumn));
            }
        }

        // Fireworks go off wherever they landed, anywhere on the screen.
        for (const firework of this.fireworks) {
            const age = this.elapsed - firework.startedAt;
            if (age < 0 || age >= FIREWORK_MS) {
                continue;
            }
            const index = Math.min(FIREWORK.length - 1, Math.floor(age / FIREWORK_FRAME_MS));
            const sprite = FIREWORK[index]!;
            for (let row = 0; row < cellRows(sprite); row++) {
                paint(sprite, row, firework.row + row, firework.column);
            }
        }

        // Close strike and underline on every row, so the width padding the
        // renderer adds after our line stays blank.
        return frame.map((line) => line + STYLE_CLOSE);
    }

    invalidate(): void {
        // Nothing cached: every frame reads the live layout lines.
    }

    dispose(): void {
        this.stop();
    }
}
