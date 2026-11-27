/**
 * Extension checks.
 *
 * Covers the wiring rather than the drawing: the command and session handlers are
 * registered, `/mario-run` returns without holding the prompt path open, an
 * already running Mario is not stacked, the random timer arms, re-arms and stops on
 * shutdown, and the overlay probe patch keeps other extensions drawing while still
 * reporting a real modal.
 */

import type { Component, OverlayOptions } from "@earendil-works/pi-tui";
import marioExtension, { parseOptions } from "../extensions/mario-companion/index.ts";
import type { MarioRunInternals } from "../extensions/mario-companion/run.ts";
import { layoutLines } from "./harness.ts";

const WIDTH = 200;
const ROWS = 40;
const MIN_DELAY = 5 * 60_000;
const MAX_DELAY = 30 * 60_000;
const RETRY_DELAY = 60_000;

// --- fake timers, so the random schedule can be inspected without waiting -------
interface PendingTimer {
    delay: number;
    run(): void;
}
const pending: PendingTimer[] = [];
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

(globalThis as Record<string, unknown>).setTimeout = (callback: () => void, delay: number) => {
    const timer: PendingTimer = {
        delay,
        run: () => {
            const index = pending.indexOf(timer);
            if (index !== -1) pending.splice(index, 1);
            callback();
        },
    };
    pending.push(timer);
    return { unref: () => {}, timer } as unknown as ReturnType<typeof setTimeout>;
};
(globalThis as Record<string, unknown>).clearTimeout = (handle: { timer?: PendingTimer }) => {
    const index = handle?.timer ? pending.indexOf(handle.timer) : -1;
    if (index !== -1) pending.splice(index, 1);
};

const settle = () => new Promise((resolve) => realSetTimeout(resolve, 30));

// --- fake pi and pi context -----------------------------------------------------
const handlers = new Map<string, (...args: never[]) => unknown>();
const commands = new Map<string, { description: string; handler: (args: string, ctx: never) => Promise<void> }>();
marioExtension({
    on: (event: string, handler: (...args: never[]) => unknown) => handlers.set(event, handler),
    registerCommand: (name: string, definition: never) => commands.set(name, definition),
} as never);

for (const event of ["session_start", "session_shutdown"]) {
    if (!handlers.has(event)) throw new Error(`the extension does not handle ${event}`);
}
// The debug flags: any number of them, in any order, and anything wrong comes back
// as a message rather than a broken run.
{
    const cases: Array<[string[], unknown]> = [
        [[], {}],
        [["fast", "3"], { speed: 3 }],
        [["fireworks", "6"], { fireworks: 6 }],
        [["fast", "2", "fireworks", "3"], { speed: 2, fireworks: 3 }],
        [["fireworks", "1"], { fireworks: 1 }],
    ];
    for (const [words, expected] of cases) {
        const parsed = parseOptions(words);
        if (typeof parsed === "string") throw new Error(`parseOptions(${words.join(" ")}) failed: ${parsed}`);
        if (JSON.stringify(parsed) !== JSON.stringify(expected)) {
            throw new Error(`parseOptions(${words.join(" ")}) gave ${JSON.stringify(parsed)}, expected ${JSON.stringify(expected)}`);
        }
    }
    const rejected: string[][] = [["fast"], ["fast", "nope"], ["fast", "0"], ["fireworks", "2"], ["fireworks", "5"], ["bogus", "1"]];
    for (const words of rejected) {
        if (typeof parseOptions(words) !== "string") throw new Error(`parseOptions(${words.join(" ")}) should have been rejected`);
    }
}

const command = commands.get("mario-run");
if (!command) throw new Error("the mario-run command is not registered");
if (!command.description) throw new Error("the command has no description");

interface FakeTui {
    currentLayout: { lines: string[] };
    terminal: { columns: number; rows: number };
    overlayStack: Array<{ component: unknown; hidden: boolean }>;
    isOverlayVisible(entry: { hidden: boolean }): boolean;
    hasOverlay(): boolean;
    requestRender(): void;
    [key: symbol]: unknown;
}

/** There is only ever one renderer, so the checks share one too. */
function makeTui(visible = true): FakeTui {
    return {
        currentLayout: { lines: layoutLines(WIDTH, ROWS) },
        terminal: { columns: WIDTH, rows: ROWS },
        overlayStack: [],
        isOverlayVisible: (entry) => !entry.hidden,
        hasOverlay() {
            return this.overlayStack.some((entry) => !entry.hidden);
        },
        requestRender: () => {},
        [Symbol.for("@earendil-works/pi-tui/viewport")]: visible,
    };
}

interface RunState {
    overlayOptions: OverlayOptions[];
    notes: string[];
    components: MarioRunInternals[];
    finished: number;
    complete?: () => void;
}

function makeContext(tui: FakeTui, mode = "tui") {
    const state: RunState = { overlayOptions: [], notes: [], components: [], finished: 0 };
    const ctx = {
        mode,
        ui: {
            notify: (message: string) => state.notes.push(message),
            custom: (factory: (tui: FakeTui, theme: unknown, keys: unknown, done: () => void) => Component, options: never) => {
                const resolved = options as unknown as { overlay?: boolean; overlayOptions?: OverlayOptions };
                if (resolved.overlay !== true) throw new Error("the animation has to be an overlay");
                if (resolved.overlayOptions?.nonCapturing !== true) throw new Error("the overlay must not capture the keyboard");
                if (resolved.overlayOptions?.width !== "100%") throw new Error("the band has to span the terminal width");
                state.overlayOptions.push(resolved.overlayOptions);

                const component = factory(tui, {}, {}, () => {
                    state.finished++;
                    state.complete?.();
                }) as unknown as MarioRunInternals;
                state.components.push(component);
                return new Promise((resolve) => {
                    state.complete = () => resolve(undefined);
                });
            },
        },
    };
    return { ctx: ctx as never, state };
}

/** Step the newest run to the end the way time would, so its cleanup fires. */
function finishNewest(state: RunState): void {
    const component = state.components[state.components.length - 1];
    if (!component) throw new Error("there is no run to finish");
    let steps = 0;
    while (state.finished === 0 && steps++ < 40_000) component.advance(33);
    if (state.finished === 0) throw new Error("the run never finished");
}

const tui = makeTui();
let session = makeContext(tui);

/** Read through a call so TypeScript does not narrow a length across mutations. */
const count = (list: readonly unknown[]) => list.length;

// --- the command must not hold the prompt path open -----------------------------
{
    const { ctx, state } = session;
    await handlers.get("session_start")!(undefined as never, ctx);

    const started = Date.now();
    await Promise.race([
        command.handler("", ctx),
        new Promise((_, reject) => realSetTimeout(() => reject(new Error("the command handler blocked on the animation")), 250)),
    ]);
    if (Date.now() - started > 200) throw new Error("the command handler waited for the animation");
    if (state.overlayOptions.length !== 1) throw new Error(`expected one overlay, got ${state.overlayOptions.length}`);

    // The overlay hands back one line per screen row, so any maxHeight below that
    // makes the renderer keep the top rows and drop everything drawn near the
    // editor. That is exactly how the finish silently stopped showing up.
    const rendered = (state.components[0] as unknown as { render(width: number): string[] }).render(WIDTH);
    const maxHeight = state.overlayOptions[0]!.maxHeight;
    if (typeof maxHeight === "number" && maxHeight < rendered.length) {
        throw new Error(`the overlay clamps to ${maxHeight} rows but the animation draws ${rendered.length}, so the rest is dropped`);
    }
    if (rendered.length === 0) throw new Error("the animation handed back no rows at all");

    // A second run while one is on screen is skipped rather than stacked.
    await command.handler("", ctx);
    if (state.overlayOptions.length !== 1) throw new Error("a run started while one was already on screen");

    // Nobody pressed anything and the process is not the extension's to keep alive,
    // so make sure the run itself cleans up.
    finishNewest(state);

    // A run is allowed again once the last one ended.
    await command.handler("", ctx);
    if (count(state.overlayOptions) !== 2) throw new Error("a run could not start after the previous one finished");
    finishNewest(state);
}

// --- the overlay probe patch ----------------------------------------------------
{
    const { state } = session;
    await command.handler("", session.ctx);
    const component = state.components[state.components.length - 1]!;

    const own = { component, hidden: false };
    tui.overlayStack.push(own);
    if (tui.hasOverlay()) throw new Error("the band itself counts as an overlay");
    const foreign = { component: { render: () => [] }, hidden: false };
    tui.overlayStack.push(foreign);
    if (!tui.hasOverlay()) throw new Error("a real modal stopped counting while the band was up");
    tui.overlayStack.splice(tui.overlayStack.indexOf(foreign), 1);
    own.hidden = true;
    if (tui.hasOverlay()) throw new Error("a hidden overlay still counts");

    tui.overlayStack.length = 0;
    tui.overlayStack.push(foreign);
    (component as unknown as { stop(): void }).stop();
    if (!tui.hasOverlay()) throw new Error("stop() did not restore the original hasOverlay");
    tui.overlayStack.length = 0;
    finishNewest(state);
}

// --- the random timer -----------------------------------------------------------
{
    pending.length = 0;
    await handlers.get("session_shutdown")!(undefined as never, session.ctx);
    session = makeContext(tui);
    const { ctx, state } = session;
    await handlers.get("session_start")!(undefined as never, ctx);

    if (pending.length !== 1) throw new Error(`expected one armed timer, got ${pending.length}`);
    const first = pending[0]!;
    if (first.delay < MIN_DELAY || first.delay > MAX_DELAY) throw new Error(`the first run is armed ${first.delay}ms out, outside 5 to 30 minutes`);

    first.run();
    await settle();
    if (state.overlayOptions.length !== 1) throw new Error("the timer did not start a run");
    if (count(pending) !== 0) throw new Error("a new timer was armed before the run ended");

    finishNewest(state);
    await settle();
    const next = pending[0];
    if (count(pending) !== 1 || !next) throw new Error(`expected the timer to re-arm after the run, got ${count(pending)}`);
    if (next.delay < MIN_DELAY) throw new Error("the run re-armed sooner than the minimum delay");
}

// --- a modal opened by someone else keeps the timer waiting ---------------------
{
    pending.length = 0;
    await handlers.get("session_shutdown")!(undefined as never, session.ctx);
    session = makeContext(tui);
    const { ctx, state } = session;
    await handlers.get("session_start")!(undefined as never, ctx);

    tui.overlayStack.push({ component: { render: () => [] }, hidden: false });
    pending[0]!.run();
    await settle();

    if (state.overlayOptions.length !== 0) throw new Error("a run started on top of an open modal");
    if (pending.length !== 1) throw new Error(`expected a retry timer, got ${pending.length}`);
    if (pending[0]!.delay !== RETRY_DELAY) throw new Error(`expected a 60s retry, got ${pending[0]!.delay}ms`);
    tui.overlayStack.length = 0;
}

// --- turning it off and back on -------------------------------------------------
{
    await command.handler("off", session.ctx);
    if (count(pending) !== 0) throw new Error(`"off" left ${count(pending)} timers armed`);
    await command.handler("on", session.ctx);
    if (count(pending) !== 1) throw new Error(`"on" armed ${count(pending)} timers instead of one`);
    if (!session.state.notes.length) throw new Error("toggling the trigger said nothing");
    await handlers.get("session_shutdown")!(undefined as never, session.ctx);
    if (count(pending) !== 0) throw new Error(`shutdown left ${count(pending)} timers armed`);
}

// --- regular mode cannot draw over the live screen ------------------------------
// Real timers from here: the bail-out defers its own completion with a zero delay
// timeout, and the session timer it arms is unref'd so it cannot hold the process.
globalThis.setTimeout = realSetTimeout;
globalThis.clearTimeout = realClearTimeout;
pending.length = 0;
{
    const plain = makeTui(false);
    const { ctx, state } = makeContext(plain);
    await handlers.get("session_start")!(undefined as never, ctx);
    await command.handler("", ctx);
    await settle();

    if (state.overlayOptions.length !== 1) throw new Error("the placeholder overlay was never shown");
    if (state.finished !== 1) throw new Error("the placeholder overlay did not close itself");
    if (!state.notes.some((note) => note.includes("fullscreen"))) throw new Error("nothing warned that this needs the fullscreen UI");
    await handlers.get("session_shutdown")!(undefined as never, ctx);
}

console.log(
    "extension ok: command registered and non-blocking, no stacking, timer arms and re-arms, a modal defers it, " +
        "the probe patch is restored, regular mode bails",
);
