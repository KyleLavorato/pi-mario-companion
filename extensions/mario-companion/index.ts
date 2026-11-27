/**
 * Mario run.
 *
 * Every so often, Mario strolls across the terminal along the top edge of the
 * prompt box, jumps to bump a floating brick, collects the coin that pops out,
 * and walks off the far side. He draws in a transparent band over the live UI,
 * so text keeps streaming and the editor keeps working while he is on screen.
 *
 * Commands:
 *   /mario-run        play it now
 *   /mario-run off    stop the random trigger for this session
 *   /mario-run on     turn the random trigger back on
 *
 * The random trigger is armed from session_start, never from the factory, so
 * invocations that never start a session never leave a timer behind.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isViewportTUI, type OverlayOptions, type TUI } from "@earendil-works/pi-tui";
import { BAND_HEIGHT, MIN_WIDTH, MarioRun, type RunOptions } from "./run.ts";

/** Random delay between runs. */
const MIN_DELAY_MS = 5 * 60 * 1000;
const MAX_DELAY_MS = 30 * 60 * 1000;
/** If a dialog was open when the timer fired, come back soon. */
const RETRY_DELAY_MS = 60 * 1000;

/**
 * Read the debug flags off the command line. Any number of them may be given, in
 * any order, so `/mario-run fast 4 fireworks 6` works. Returns a message instead of
 * options when something does not parse.
 */
export function parseOptions(words: readonly string[]): RunOptions | string {
    const options: RunOptions = {};
    for (let index = 0; index < words.length; index += 2) {
        const flag = words[index];
        const value = Number(words[index + 1]);
        if (flag !== "fast" && flag !== "fireworks") {
            return `Mario does not know "${flag}". Try fast <number> or fireworks <1, 3 or 6>.`;
        }
        if (!Number.isFinite(value) || value <= 0) {
            return `${flag} needs a number after it.`;
        }
        if (flag === "fast") {
            options.speed = value;
        } else {
            if (![1, 3, 6].includes(value)) {
                return "fireworks can only be 1, 3 or 6.";
            }
            options.fireworks = value;
        }
    }
    return options;
}

export default function (pi: ExtensionAPI) {
    let armed = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sessionContext: ExtensionContext | undefined;
    let active: MarioRun | undefined;
    /** Captured from the custom UI factory; there is no other way to reach the TUI. */
    let tui: TUI | undefined;

    function clearTimer(): void {
        if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
        }
    }

    function arm(delay: number): void {
        clearTimer();
        if (!armed || sessionContext?.mode !== "tui") {
            return;
        }
        timer = setTimeout(() => {
            timer = undefined;
            void trigger(sessionContext, true).then(
                (ran) => (ran ? schedule() : arm(RETRY_DELAY_MS)),
                () => arm(RETRY_DELAY_MS),
            );
        }, delay);
        timer.unref?.();
    }

    function schedule(): void {
        arm(MIN_DELAY_MS + Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS));
    }

    /** Play the animation. Resolves true when it ran, false when it was skipped. */
    async function trigger(ctx: ExtensionContext | undefined, automatic: boolean, options: RunOptions = {}): Promise<boolean> {
        if (!ctx || ctx.mode !== "tui" || active) {
            return false;
        }
        if (automatic && tui?.hasOverlay()) {
            return false;
        }

        // No maxHeight: the animation hands back one line per screen row so fireworks
        // can land anywhere, and clamping that to the band height made the renderer
        // keep the top rows and throw away everything drawn near the editor.
        const overlayOptions: OverlayOptions = {
            row: 0,
            col: 0,
            width: "100%",
            nonCapturing: true,
            visible: (width, height) => width >= MIN_WIDTH && height > BAND_HEIGHT + 2,
        };

        try {
            let unsupported = false;
            await ctx.ui.custom<void>(
                (activeTui, _theme, _keybindings, done) => {
                    tui = activeTui;
                    // The clean pre-overlay lines only exist on the fullscreen renderer.
                    // Without them there is nothing safe to paint over, so bow out.
                    if (!isViewportTUI(activeTui)) {
                        unsupported = true;
                        setTimeout(() => done(), 0);
                        return { render: () => [], invalidate: () => {} };
                    }
                    const component = new MarioRun(
                        activeTui,
                        overlayOptions,
                        () => {
                            active = undefined;
                            done();
                        },
                        options,
                    );
                    active = component;
                    component.start();
                    return component;
                },
                { overlay: true, overlayOptions },
            );
            if (unsupported && !automatic) {
                ctx.ui.notify('Mario needs the fullscreen TUI (set tuiMode to "fullscreen").', "warning");
            }
        } catch {
            active = undefined;
            return false;
        }
        return true;
    }

    pi.on("session_start", async (_event, ctx) => {
        sessionContext = ctx;
        armed = true;
        schedule();
    });

    pi.on("session_shutdown", async () => {
        clearTimer();
        active?.stop();
        active = undefined;
        sessionContext = undefined;
    });

    pi.registerCommand("mario-run", {
        description: "Mario runs across the prompt box. 'on' and 'off' control the random trigger; 'fast N' and 'fireworks N' are for testing.",
        handler: async (arguments_, ctx) => {
            const words = (arguments_ ?? "")
                .trim()
                .toLowerCase()
                .split(/\s+/)
                .filter(Boolean);

            if (words[0] === "off") {
                armed = false;
                clearTimer();
                ctx.ui.notify("Mario will stay put.", "info");
                return;
            }
            if (words[0] === "on") {
                armed = true;
                sessionContext = ctx;
                schedule();
                ctx.ui.notify("Mario is loose.", "info");
                return;
            }

            const options = parseOptions(words);
            if (typeof options === "string") {
                ctx.ui.notify(options, "warning");
                return;
            }
            if (ctx.mode !== "tui") {
                ctx.ui.notify("Mario needs the interactive UI.", "warning");
                return;
            }
            // Start him and return right away. pi awaits command handlers, so awaiting
            // the animation here would hold the prompt path until Mario leaves the
            // screen and anything typed meanwhile would sit queued behind him.
            void trigger(ctx, false, options).catch((error: unknown) => {
                ctx.ui.notify(`Mario tripped: ${error instanceof Error ? error.message : String(error)}`, "error");
            });
        },
    });
}
