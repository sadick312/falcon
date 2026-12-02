# Live test checklist (master round, 1 Dec 2026)

Things only a real game can show. Unit tests, replays and benchmarks already pass for all of them (see
`FALCON_STATE.md`, "Master round"). Tick each one when it was tried in a real fight, and note what happened.

## How to turn on a hidden option

The new options are off by default and hidden in the menu, like the other expert toggles. To turn one on:

1. Menu > Configs: export your current config (a `.json` file).
2. Open the file in a text editor, find the option's id (below) and set it to `true`, or add `"<id>": true`.
3. Menu > Configs: import the file. A hidden option that is on (not at its default) shows in the menu, so you can
   turn it off there again.

## Checks

| #   | Option (id)                                                | Phase | How to test                                                       | Expected                                                            |
| --- | ---------------------------------------------------------- | ----- | ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | Auto Place + Replacements (on by default)                  | 1     | Let an enemy break two of your spikes in the same tick.           | Both are refilled.                                                  |
| 2   | Hotkeys H / F / V (on by default)                          | 1     | Hold a placement key near an enemy.                               | No kick for too many packets.                                       |
| 3   | Aim At Next Position (`placeAtNextPosition`)               | 1     | Auto Place on, trap an enemy that is walking.                     | Traps land at least as often as with it off.                        |
| 4   | Insta Shot Lead (`instaShotLead`)                          | 2     | Musket Insta on, fight an enemy walking sideways.                 | More musket hits than with it off.                                  |
| 5   | No New Combos In Emergency (`defenceBlockCombos`)          | 3     | Advanced Defence on, drop to low health near an enemy.            | No bull / insta hat swap starts until the defence leaves EMERGENCY. |
| 6   | Pattern Recognition Timer In Ticks (`patternRecTickTimer`) | 3     | Let an enemy spike-tick you, wait about 5 s, then again.          | Same defence as with it off (differs only under lag).               |
| 7   | Packet Rate Guard (`packetRateGuard`)                      | 5     | A busy fight with many placements.                                | No kick for too many packets; aim still follows; walking unchanged. |
| 8   | Drop On Backlog (`dropOnBacklog`)                          | 5     | Play on a slow connection (far server, weak Wi-Fi).               | No growing delay; aim catches up.                                   |
| 9   | Lag Blocks Combos (`lagBlocksCombos`)                      | 5     | Join a far server (ping 250+).                                    | No insta starts while the ping is 250 or more.                      |
| 10  | Start-up settings (L-01, always on)                        | 6     | Advanced Defence on, Auto Save Configs off, reload the page.      | Advanced Defence is still on from the first tick.                   |
| 11  | Blocked storage (L-03, always on)                          | 6     | Block site data for the game's site in the browser, then load it. | Falcon starts with default settings instead of stopping.            |
