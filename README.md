# Pi Mario Companion

A pixel-art Mario who strolls across the Pi prompt box every so often, bumps a few blocks for coins, and walks off again.

![The four walk poses, the jump, a question block and a coin](docs/mario.png)

## Install

```bash
pi install npm:pi-mario-companion
```

Restart Pi or run `/reload`. Every 5 to 30 minutes Mario drops three question blocks along the top edge of your prompt box, walks across, jumps at each one for a coin, and finishes by riding a flagpole down to the ground.

```bash
/mario-run          # play it now
/mario-run off      # stop the random trigger for this session
/mario-run on       # turn the random trigger back on
```

For testing, the command takes debug flags. You can pass any number of them, in any order:

| Flag | What it does |
|---|---|
| `fast N` | Run the whole animation N times quicker. `/mario-run fast 10` gets you to the ending in a few seconds. |
| `fireworks N` | Force N fireworks at the end instead of leaving it to chance. N has to be 1, 3 or 6. |

```bash
/mario-run fast 5
/mario-run fireworks 6
/mario-run fast 4 fireworks 6
```

## What you get

- **He walks in.** The blocks drop in one at a time, two seconds apart, at random spots along the row with a gap between them. Mario sets off once the last one lands.
- **Each block is worth a coin.** He jumps as he reaches it, the block bounces and turns into a spent block, and a coin spins up out of the top and away. Landing kicks up a puff of dust.
- **He walks properly.** Four poses on a loop: contact, passing, contact, passing. Each leg leaves the ground once a cycle, the arms swing, and his body rides a pixel higher on the passing frames so the walk has some weight to it.
- **It ends at a flagpole.** Hitting the last block raises the goal pole near the right edge. He takes a run at it from a few columns out, leaps up onto the near side of the shaft and hugs it down, with the flag coming down alongside him, then hops off and walks out.
- **Sometimes there are fireworks.** One run in three ends with one, three or six bursts, and they only start once he has walked off the screen, so the finale plays to an empty stage. Each is drawn the way the level-end bursts in the game are, a white core ringed in orange and shelled in red, opening from a speck into a small circle and thrown wider with every frame until it is a hollow ring. They only go off in the top two thirds of the screen, so the sky gets them and the blocks and the editor do not. The run waits for the last burst before it clears.
- **The whole thing takes about a minute**, longer on a wide terminal, then everything is back to normal.

## How it draws over the live UI

An overlay in Pi is not transparent: the compositor replaces every cell inside the overlay rectangle. What makes this look transparent is that the band is only seventeen rows tall, and every frame it reads the lines the renderer just laid out for the screen and repaints them with the sprites stamped on top. Text under Mario is covered, the way a sprite covers anything behind it, and everything else in the band is the live UI rather than a snapshot. Streaming output keeps streaming, what you type keeps appearing, and the cursor keeps blinking.

The band is anchored to the row above the input cursor, so it follows your prompt box as the editor grows or the transcript scrolls. The overlay never takes the keyboard, and `/mario-run` returns immediately, so you can keep typing and sending prompts right through a run.

## Sprites

Everything is hand drawn as pixel grids in `extensions/mario-companion/sprites.ts` and rendered with half blocks, two pixels per terminal cell, in exact RGB that falls back to the nearest 256 colour index. Mario is 10 by 14 pixels, the blocks are 8 by 8, the coin is a 4 by 6 oval, the pole is a single green column with a ball on top, and the flag is a white pennant with the emblem in the pole's green, about two thirds of his height the way the original is.

The pixel grids are covered by `scripts/check-sprites.ts`, which enforces the rules that are easy to break by eye: a two pixel eye, the ear notched into the hair, the mustache pixel that sits diagonally under the eye, a nose that tips past the profile, arms that end in hands, overall straps that never slide, one brown shared by the hair and shoes, legs with a gap between them, and toes that point the way he walks.

## Development

```bash
npm install
npm test
npm run typecheck
```

`npm test` runs four checks:

| Check | What it covers |
|---|---|
| `check-sprites.ts` | The pixel grids and the rules above, plus the pole, the flag and the slide pose |
| `check-render.ts` | Frames at eight terminal widths, text surviving under the band, and no style leaking into the padding the compositor adds |
| `check-timing.ts` | 2000 random block layouts, the drop-in schedule, the pace of the walk cycle, the finish at the pole, and the firework counts and placement |
| `check-extension.ts` | The command and session wiring, the random timer, and that a run never holds the prompt path open |

## Known issues

- Needs the fullscreen TUI, which is Pi's default. In regular mode `/mario-run` says so and does nothing.
- Two internals are used that are not public API: the fullscreen renderer's pre-overlay layout lines, and a patched `hasOverlay` probe so other extensions keep drawing while the band is up. Both fail soft. If a Pi release renames them the animation stops drawing, or other extensions stand down while it plays, but nothing breaks.
- The animation needs about 40 columns: three blocks, the gaps between them, and the lane Mario runs and jumps in. Narrower than that and it does not run at all.
- Poses hold for 240ms, four a second. That is slower than a 16 bit game because Mario walks slowly here, and the pace is deliberately kept near his stride distance: hold the poses longer and it reads as a slideshow, run them faster and the planted foot skates.

## Publishing

```bash
npm login
npm whoami
npm run typecheck
npm test
npm pack --dry-run
npm publish
```

## License

MIT
