# Live re-test 2026-11-18 run 2
Sandbox Frankfurt, one Playwright tab, guest `livetest`, dev bundle (HEAD 155ef2d), polearm 5 + musket 15, sandbox bot (`\b`).
Settings: f/g/h/j ran with leftovers from run 1 in localStorage (defence system + threat detection, musketInsta anyRanged) plus
manualOverrideIndicator on. i ran with dynamicOneTick + anyMelee on, musketInsta and defence off.

| # | Scenario | Verdict | Evidence |
|---|---|---|---|
| f | Weapon packets per tick | PASS | 10 weapon packets in 108 ticks (two Bull Spam holds, insta, auto heal), 0 ticks with more than 1, maxPerTick 1. Callers: manageHitAction 10, main 2, checkReload 1, heal (place) 2. `f-bullspam.jpg`. `switchStats.duplicatesSuppressed` is NOT exposed by `__falconDebug` (keys: weapon, serverWeapon, actionWeapon, lastSwitchReason, lastSwitchTick, manualOverride, loopSuppressed, droppedActions, blockedSwitches, lastBlockedReason, priorityInversions, lastTickMs, setSkin, setTail), so not read. Damage was not taken deliberately; heal packets came from the heal caller, no re-select duplicate seen. |
| g | Bull Spam during manual override | PASS | Press 2: weapon 15, override active. Hold Space: weapon 5 (reason bull), override still active (weapon 15). Release: back to 15 after ~1.5 s (reason manual), override active. `g-after-release.jpg` |
| h | MANUAL label | PASS | `h-manual-on.jpg` shows MANUAL at top; after key 1 (override inactive) `h-manual-off.jpg` has no label |
| i | Any Melee Primary | no errors PASS (15 s, 0 console errors); behavior BLOCKED (passive bot) | `i-anymelee.jpg` |
| j | Smoke | PASS | menu opens (Escape) `j-menu.jpg`; 30 s walking, 0 console errors, max tick 3.1 ms; Turret Gear top rotates between frames (`j-turret-0.jpg` vs `j-turret-2.jpg`), Megalodon drawn (`j-megalodon.jpg`) |

Console errors: none from Falcon. The Playwright log has 2 harness errors ("dialog.accept: Cannot accept dialog which is already handled") from the join snippet, not Falcon.
Prod rebuild: `npm run inject:build`, `grep -c __falconDebug` = 0.
