/**
 * Shared scaffolding for the check scripts.
 *
 * The animation reads the layout lines the renderer produced for the frame, so the
 * checks stand a fake renderer in front of it: a screen of `─` rules with the input
 * cursor sitting under one of them, which is what the real prompt box looks like
 * from the animation's point of view.
 */

import { CURSOR_MARKER, type OverlayOptions, type TUI } from "@earendil-works/pi-tui";

export interface Cell {
    fg: string | undefined;
    bg: string | undefined;
    char: string;
}

/** Build a fake screen: two rules with the input cursor between them. */
export function layoutLines(width: number, rows: number, filler: (row: number) => string = () => ""): string[] {
    const lines: string[] = [];
    for (let row = 0; row < rows; row++) {
        if (row === rows - 3) lines.push("─".repeat(width));
        else if (row === rows - 2) lines.push(`${CURSOR_MARKER}> `);
        else lines.push(filler(row));
    }
    return lines;
}

export interface FakeTui extends TUI {
    currentLayout: { lines: string[] };
}

/** A stand-in for the fullscreen renderer, with just what the animation touches. */
export function fakeTui(options: { width: number; rows: number; lines?: string[]; visible?: boolean }): FakeTui {
    const lines = options.lines ?? layoutLines(options.width, options.rows);
    const tui = {
        currentLayout: { lines },
        previousScreen: lines,
        overlayStack: [] as Array<{ component: unknown; hidden: boolean }>,
        terminal: { columns: options.width, rows: options.rows },
        requestRender: () => {},
        isOverlayVisible: (entry: { hidden?: boolean }) => !entry.hidden,
        hasOverlay(this: { overlayStack: Array<{ hidden: boolean }> }) {
            return this.overlayStack.some((entry) => !entry.hidden);
        },
        [Symbol.for("@earendil-works/pi-tui/viewport")]: options.visible ?? true,
    };
    return tui as unknown as FakeTui;
}

/** The overlay options the extension hands to `ui.custom`, mirroring index.ts. */
export function overlayOptions(): OverlayOptions {
    return { row: 0, col: 0, width: "100%", nonCapturing: true };
}

/** Split one rendered line into cells, tracking foreground and background. */
export function cells(line: string): Cell[] {
    const parsed: Cell[] = [];
    let fg: string | undefined;
    let bg: string | undefined;
    let index = 0;

    while (index < line.length) {
        if (line[index] === "\x1b") {
            const rest = line.slice(index);
            const foreground = /^\x1b\[38;2;(\d+;\d+;\d+)m/.exec(rest);
            if (foreground) {
                fg = foreground[1]!.replaceAll(";", ",");
                index += foreground[0].length;
                continue;
            }
            const background = /^\x1b\[48;2;(\d+;\d+;\d+)m/.exec(rest);
            if (background) {
                bg = background[1]!.replaceAll(";", ",");
                index += background[0].length;
                continue;
            }
            const sgr = /^\x1b\[([0-9;]+)m/.exec(rest);
            if (sgr) {
                for (const part of sgr[1]!.split(";")) {
                    const code = Number(part);
                    if (code === 0 || code === 39) fg = undefined;
                    if (code === 0 || code === 49) bg = undefined;
                }
                index += sgr[0].length;
                continue;
            }
            // OSC 8 hyperlinks and the APC markers pi uses for its own cursor.
            const other = /^\x1b\][^\x07]*\x07/.exec(rest) ?? /^\x1b_[^\x07]*\x07/.exec(rest);
            index += other ? other[0].length : 1;
            continue;
        }
        parsed.push({ fg, bg, char: line[index]! });
        index++;
    }
    return parsed;
}

const LETTERS: Record<string, string> = {
    "255,0,0": "R", // cap and shirt
    "255,215,175": "S", // skin
    "135,95,0": "H", // hair, mustache, shoes
    "0,0,0": "#", // eye and block studs
    "0,135,255": "O", // overalls
    "175,135,0": "D", // coin edge
    "255,215,0": "Y", // coin face
    "254,167,77": "f", // question block fill
    "231,94,37": "b", // question mark
    "203,67,42": "g", // spent block fill
    "13,147,0": "p", // pole shaft
    "126,200,80": "o", // the ball on top of the pole
    "255,255,255": "W", // flag cloth
    "181,49,32": "m", // flag emblem
    "138,138,138": "u", // dust
    "252,160,68": "a", // firework orange
    "248,56,0": "i", // firework red
};

/** Render a frame back to pixel art, two lines per cell row. */
export function art(frame: readonly string[]): string[] {
    const lines: string[] = [];
    for (const line of frame) {
        const top: string[] = [];
        const bottom: string[] = [];
        for (const cell of cells(line)) {
            const foreground = cell.fg === undefined ? " " : (LETTERS[cell.fg] ?? "?");
            const background = cell.bg === undefined ? " " : (LETTERS[cell.bg] ?? "?");
            if (cell.char === "\u2580") {
                top.push(foreground);
                bottom.push(background);
            } else if (cell.char === "\u2584") {
                top.push(" ");
                bottom.push(foreground);
            } else {
                top.push(" ");
                bottom.push(" ");
            }
        }
        lines.push(top.join("").replace(/\s+$/, ""), bottom.join("").replace(/\s+$/, ""));
    }
    return lines;
}

/** Count cells painted in one of the given colours. */
export function countCells(frame: readonly string[], colors: ReadonlySet<string>): number {
    let total = 0;
    for (const line of frame) {
        for (const cell of cells(line)) {
            if ((cell.fg !== undefined && colors.has(cell.fg)) || (cell.bg !== undefined && colors.has(cell.bg))) total++;
        }
    }
    return total;
}

export const BLOCK_COLORS = new Set(["254,167,77", "231,94,37", "203,67,42", "0,0,0"]);
export const MARIO_COLORS = new Set(["255,0,0"]);

/** Small helper for readable failures. */
export function fail(message: string): never {
    throw new Error(message);
}

/** Drop every escape sequence, leaving the visible text. */
export function stripAnsi(line: string): string {
    return line
        .replace(/\x1b\[[0-9;]*m/g, "")
        .replace(/\x1b\][^\x07]*\x07/g, "")
        .replace(/\x1b_[^\x07]*\x07/g, "");
}
