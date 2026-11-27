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
    MARIO_JUMP,
    MARIO_WALK,
    MARIO_WALK_A,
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
    const usable = Math.max(0, width - BRICK_WIDE);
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
    phase: "walk" | "jump";
    marioColumn: number;
    walkStartsAt: number;
    bricks: ReadonlyArray<{ column: number; appearsAt: number; hit: boolean }>;
    coin: { centerColumn: number; startedAt: number } | undefined;
    jumpLift(): number;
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
    private phase: "walk" | "jump" = "walk";
    private jumpElapsed = 0;
    private hit = false;
    private jumpingBrick = -1;
    private bricks: Brick[];
    private coin: Coin | undefined;
    private bandTop = 0;
    /** When the last block lands, after which Mario starts walking. */
    private readonly walkStartsAt: number;
    /** Undo for the patched hasOverlay probe. */
    private restoreOverlayProbe: (() => void) | undefined;
    /** Last clean layout, held for the odd frame where the renderer has none. */
    private lastLayout: string[] = [];

    constructor(tui: TUI, overlayOptions: OverlayOptions, finish: () => void) {
        this.tui = tui;
        this.overlayOptions = overlayOptions;
        this.finish = finish;
        this.width = Math.max(1, tui.terminal.columns);
        this.bricks = planBlocks(this.width).map((column, index) => ({
            column,
            appearsAt: index * BLOCK_INTERVAL_MS,
            hit: false,
            bumpedAt: -1,
        }));
        this.walkStartsAt = (this.bricks.length - 1) * BLOCK_INTERVAL_MS + WALK_DELAY_MS;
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

    private advance(delta: number): void {
        this.elapsed += delta;
        // Nothing moves until the blocks have finished dropping in; Mario is still
        // off screen to the left and the blocks are still appearing.
        if (this.elapsed < this.walkStartsAt) {
            return;
        }
        const step = (COLUMNS_PER_SECOND * delta) / 1000;

        if (this.phase === "walk") {
            this.marioColumn += step;
            const next = this.nextBrick();
            if (next !== -1 && this.marioColumn + MARIO_WIDE / 2 >= this.bricks[next]!.column + BRICK_WIDE / 2) {
                this.phase = "jump";
                this.jumpElapsed = 0;
                this.hit = false;
                this.jumpingBrick = next;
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
            }
        }

        if (this.coin && this.elapsed - this.coin.startedAt > COIN_RISE_MS) {
            this.coin = undefined;
        }
        if (this.marioColumn > this.width + MARIO_WIDE) {
            this.finishOnce();
        }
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

    private jumpLift(): number {
        if (this.phase !== "jump") {
            return 0;
        }
        const progress = Math.min(1, this.jumpElapsed / JUMP_MS);
        return Math.round(JUMP_ROWS * Math.sin(Math.PI * progress));
    }

    private walkFrame(): Sprite {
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
            return new Array<string>(BAND_HEIGHT).fill("");
        }
        this.width = Math.max(1, width);
        const height = Math.max(lines.length, this.tui.terminal.rows, BAND_HEIGHT);
        const ground = findGroundRow(lines);
        const bandTop = Math.max(0, Math.min(ground - FEET_ROW, height - BAND_HEIGHT));
        this.bandTop = bandTop;
        // The renderer reads these options again after this render returns, so the
        // band follows the prompt box if the editor grows or the transcript scrolls.
        this.overlayOptions.row = bandTop;

        const frame: string[] = [];
        for (let row = 0; row < BAND_HEIGHT; row++) {
            // Close strike and underline at the end of the captured text, then pad the
            // row out to the full width ourselves. Everything the compositor would add
            // after that point (the gap before a sprite, the width padding) otherwise
            // inherits the attribute: a struck-through todo row painted a rule right
            // across the screen, which looked like lines dragged out of the todo list.
            const baseLine = lines[bandTop + row] ?? "";
            const pad = Math.max(0, width - visibleWidth(baseLine));
            frame.push(baseLine + STYLE_CLOSE + " ".repeat(pad));
        }

        const paint = (sprite: Sprite, cellRow: number, bandRow: number, column: number): void => {
            if (bandRow < 0 || bandRow >= BAND_HEIGHT) {
                return;
            }
            const from = Math.max(0, -column);
            const to = Math.min(columns(sprite), width - column);
            if (to <= from) {
                return;
            }
            let line = frame[bandRow]!;
            for (const run of renderCellRow(sprite, cellRow, from, to)) {
                const start = column + run.column;
                const text = run.cells.join("") + CELL_RESET;
                line = compositeTuiLine(line, text, start, run.cells.length, width);
            }
            frame[bandRow] = line;
        };

        for (const brick of this.bricks) {
            // Blocks drop in one at a time, left to right.
            if (this.elapsed < brick.appearsAt) {
                continue;
            }
            const bumped = brick.bumpedAt >= 0 && this.elapsed - brick.bumpedAt < BUMP_MS;
            const sprite = brick.hit ? BRICK_USED : BRICK;
            for (let row = 0; row < BRICK_TALL; row++) {
                paint(sprite, row, BRICK_TOP_ROW - (bumped ? 1 : 0) + row, brick.column);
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
                paint(sprite, row, BRICK_TOP_ROW - COIN_TALL - rise + row, left);
            }
        }

        // He only appears once the last block has landed.
        if (this.elapsed >= this.walkStartsAt) {
            const sprite = this.walkFrame();
            const top = MARIO_TOP_ROW - this.jumpLift();
            for (let row = 0; row < MARIO_TALL; row++) {
                paint(sprite, row, top + row, Math.round(this.marioColumn));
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
