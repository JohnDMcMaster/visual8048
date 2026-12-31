# Visual 8048

A web app in the style of visual6502: play the light-cycle game in the ROM of the Intel 8048H and watch the chip's 19,420 transistors run it. The layout is release k456, traced from the mask plot.

    ./serve.sh          then open http://localhost:8048

It needs a browser with WebGL 2. Nothing is loaded from the internet.

| Key | |
|---|---|
| W A S D (or arrows, while the computer plays 2) | steer player 1 |
| arrows or I J K L (computer switched off) | steer player 2 |
| 1 to 9 | start a round, 1 is fastest |
| R | scores back to 0 |
| drag, scroll, click on the chip | move, zoom, follow a wire |

## Two ways to run

- **Play.** The game runs in real time (as at 9600 baud) on an instruction-level model. Again and again its exact state goes into the transistors, which run the ROM on from there for at least 16 machine cycles. The 512 RAM cells are written directly; P2, PSW, A and PC are loaded through the pins by a short program on the bus with EA high, then EA goes low.
- **Transistors only.** Nothing but the pins is driven and the terminal shows only what is decoded from P2.7. About 200 machine cycles per second: one character in about 1.5 s, one move in several minutes. "Power off and on" starts from random charge and a real reset.

In both modes address, instruction, accumulator, flags and port latches are compared with the model in every cycle. The page shows the count.

## Limits

Two logic levels, no real timing or voltages. The computer opponent and the trail colours are not in the ROM. The ROM contents include four inferred bits (see `archive/v22/rom/RESULT.md` in the plot project). Labels with a question mark are inferred; the others were confirmed by matching. The stack pointer is not shown because no single wire matched it.

## On a web server

Static files, no server code. A copy or clone of this folder in the web folder is fine on Apache: `.htaccess` serves only what the page needs, hides `.git`, sources and tests, and sets the security headers. Apache must be allowed to read it (`AllowOverride FileInfo` or `All`; the headers need `mod_headers`). Check: `https://YOUR.SITE/visual8048/.git/config` must say 404. If it does not, or for another server, `./deploy.sh DEST` copies only the page's own files.

## Files

- `engine/engine.c`: switch-level simulator, built to WebAssembly by `engine/build.sh`. Same algorithm as `archive/v22/swsim/strict/sim.cpp` in the plot project
- `js/`: `cpu.js` instruction model, `chip.js` transistors and comparison, `game.js` terminal, keys, serial line, `worker.js`, `view.js` drawing, `app.js` page
- `tools/`: `findnets.py` finds which wire holds which register bit (result: `nets.json`), `export.py` writes `data/` from the layout, `verify_engine.py` compares the engine with the original simulator on every node. These, and `tests/core.test.mjs`, need the plot project, by default in `~/buffer/ic/intel_8048_plot` (or set `PLOT8048`); the app and the other tests do not

## Tests

    (cd tools; python3 verify_engine.py 80 1) # every node, every half clock, against the original simulator
    node tests/core.test.mjs                # instruction model against sim48.py
    node tests/load.test.mjs 0 110 50       # game states loaded into the transistors
    node tests/boot.test.mjs 1              # cold starts
    node tests/game.test.mjs                # a whole round, and characters read from P2.7
