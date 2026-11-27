/**
 * Rendering checks.
 *
 * Every frame is painted over the live screen, so three things must hold at any
 * terminal size: nothing may overrun the width, the text underneath the band has
 * to survive everywhere a sprite is not painted, and no style from that text may
 * leak into the padding the compositor adds. The last one is not theoretical: a
 * completed todo row is struck through with no closing reset, and the padding used
 * to inherit it and paint a rule across the whole screen.
 */

import { compositeTuiLine, visibleWidth } from "@earendil-works/pi-tui";
import { BAND_HEIGHT, MarioRun, type MarioRunInternals } from "../extensions/mario-companion/run.ts";
import { fakeTui, layoutLines, overlayOptions, stripAnsi } from "./harness.ts";

const WIDTHS = [45, 60, 80, 100, 120, 160, 200, 240];
const ROWS = 40;
const FRAMES = 900;

/** Count characters painted while an attribute the base text opened is still on. */
function attributeLeaks(composited: string, textEnd: number): number {
    let strike = false;
    let underline = false;
    let column = 0;
    let leaks = 0;
    let index = 0;

    while (index < composited.length) {
        const sgr = /^\x1b\[([0-9;]*)m/.exec(composited.slice(index));
        if (sgr) {
            for (const part of sgr[1]!.split(";")) {
                const code = part === "" ? 0 : Number(part);
                if (code === 0) strike = underline = false;
                else if (code === 9) strike = true;
                else if (code === 24) underline = false;
                else if (code === 4) underline = true;
                else if (code === 29) strike = false;
            }
            index += sgr[0].length;
            continue;
        }
        if (composited[index] === "\x1b") {
            const other = /^\x1b[_\]][^\x07]*\x07/.exec(composited.slice(index));
            index += other ? other[0].length : 1;
            continue;
        }
        if ((strike || underline) && column >= textEnd) leaks++;
        column++;
        index++;
    }
    return leaks;
}

for (const width of WIDTHS) {
    const lines = layoutLines(width, ROWS, (row) => `row ${row} transcript text `.padEnd(width, ".").slice(0, width));
    const tui = fakeTui({ width, rows: ROWS, lines });
    const component = new MarioRun(tui, overlayOptions(), () => {});
    const state = component as unknown as MarioRunInternals;

    for (let frame = 0; frame < FRAMES; frame++) {
        state.advance(33);
        const band = component.render(width);

        // The overlay covers the whole screen so fireworks can land anywhere, so it
        // hands back one line per screen row and every one has to fit the width.
        if (band.length !== ROWS) throw new Error(`${width} cols, frame ${frame}: expected ${ROWS} rows, got ${band.length}`);
        for (const [index, line] of band.entries()) {
            const painted = visibleWidth(line);
            if (painted > width) throw new Error(`${width} cols, frame ${frame}: row ${index} is ${painted} wide`);
        }

        // Rows outside Mario's band must come back untouched apart from the style
        // close we add, so the rest of the screen is exactly the live UI. Fireworks
        // are the one thing allowed to draw up there.
        const bandTop = state.bandTop;
        for (let row = 0; row < ROWS; row++) {
            if (state.fireworksPlaying()) break;
            if (row >= bandTop && row < bandTop + BAND_HEIGHT) continue;
            // Trailing spaces are the pad we add ourselves, so compare the text.
            if (stripAnsi(band[row]!).trimEnd() !== stripAnsi(lines[row]!).trimEnd()) {
                throw new Error(`${width} cols, frame ${frame}: row ${row} outside the band was altered`);
            }
        }

        // The band has to leave the captured screen alone, and it has to show the
        // text under everything it is not painting.
        if (tui.currentLayout.lines !== lines) throw new Error(`${width} cols: the layout lines were replaced`);
        if (lines[ROWS - 3] !== "─".repeat(width)) throw new Error(`${width} cols, frame ${frame}: the base screen was mutated`);
        if (!stripAnsi(band.join("\n")).includes("transcript")) {
            throw new Error(`${width} cols, frame ${frame}: nothing of the text underneath survived in the band`);
        }
    }
}

// The style bleed check: rows struck through with no closing reset, exactly like a
// completed todo item, and shorter than the terminal width.
const width = 80;
const struck = "\x1b[9m✓ a completed todo row";
const lines = layoutLines(width, ROWS, () => struck);
const tui = fakeTui({ width, rows: ROWS, lines });
const options = overlayOptions();
const component = new MarioRun(tui, options, () => {});
const state = component as unknown as MarioRunInternals;

let checked = 0;
for (let frame = 0; frame < 400; frame++) {
    state.advance(33);
    const band = component.render(width);
    const bandTop = typeof options.row === "number" ? options.row : 0;

    for (const [index, line] of band.entries()) {
        const base = lines[index] ?? "";
        const composited = compositeTuiLine(base, line, 0, width, width);
        if (visibleWidth(composited) !== width) throw new Error(`frame ${frame}: composited to ${visibleWidth(composited)} columns`);

        const textEnd = Math.min(visibleWidth(base), width);
        const leaks = attributeLeaks(composited, textEnd);
        if (leaks > 0) throw new Error(`frame ${frame}, band row ${index}: ${leaks} padding cells painted with the base style`);
        checked++;
    }
}

console.log(`render ok: ${WIDTHS.length} widths x ${FRAMES} frames within the terminal, text underneath survives, ${checked} struck-through rows leak no style`);
