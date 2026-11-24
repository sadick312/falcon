# Wing rules (accessory picked each tick)

Source: `HatSystem.fetchBestAccessory` in `mod-source/src/core/mod/defense/defense-modules/HatSystem.ts`.
Rules are checked top to bottom; the first one that fits wins. A wing you don't own falls back as noted, or to the next rule.
Every row is locked by a test in `mod-source/test/features/hat-contract.test.ts` (and `wings.test.ts` for the Soldier pair),
so changing a rule means changing its test too.

"Hurt" = health below max. "Strike wings" = Blood Wings while hurt (if owned), else Shadow Wings.

| #   | When                                                            | Wings                                        |
| --- | --------------------------------------------------------------- | -------------------------------------------- |
| 1   | The running attack asks for a specific accessory                | That one                                     |
| 2a  | Knockback attack (turret, barbarian)                            | Corrupt X Wings; Angel Wings if CX not owned |
| 2e  | Standing insta kill (Auto Insta, ATOS, Push Insta, Apple Insta) | Strike wings                                 |
| 2d  | Dagger push strike (bull spam, shame strike)                    | Shadow Wings                                 |
| 2   | One Tick (moves into range) or its tap mode                     | Shadow Wings                                 |
| 2b  | Bull Helmet on a bull tick, no attack running                   | Blood Wings (if owned)                       |
| 2c  | EMP Helmet, no attack running                                   | Monkey Tail                                  |
| 3   | Auto-pushing onto a spike, enemy within 125 (not stick)         | Strike wings; Shadow with daggers            |
| 4   | Hurt and our melee hit will land (Blood Wings Optimizations on) | Blood Wings                                  |
| 5   | Enemy within 350, we hold an attack primary:                    |                                              |
| 5a  | – within 200, Anti Bull on, enemy weapon anti-bullable          | Corrupt X Wings                              |
| 5b  | – Soldier Helmet, no attack running, Angel Wings owned          | Angel Wings                                  |
| 5c  | – attack running                                                | Strike wings                                 |
| 5d  | – not attacking, hurt, Angel Wings owned                        | Angel Wings                                  |
| 5e  | – not attacking otherwise                                       | Monkey Tail                                  |
| 6   | Hurt, no enemy within 350 (Angel Wings Regen on)                | Angel Wings                                  |
| 7   | Anything else                                                   | Monkey Tail                                  |
