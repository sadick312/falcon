# Wing rules (accessory picked each tick)

Source: `HatSystem.fetchBestAccessory` in `mod-source/src/core/mod/defense/defense-modules/HatSystem.ts`.
These are the original Falcon rules, as seen in the killing montages (restored 24 Nov 2026 on the user's request).
Rules are checked top to bottom; the first one that fits wins. Locked by `mod-source/test/features/hat-contract.test.ts`
and `wings.test.ts`, so changing a rule means changing its test too.

| #   | When                                                                        | Wings                                                      |
| --- | --------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | The running attack asks for a specific accessory                            | That one                                                   |
| 2   | One Tick step that moves (tick mode)                                        | Shadow Wings                                               |
| 3   | Push strike on an enemy within 125 (not stick; daggers only with bull spam) | Shadow Wings                                               |
| 4   | Blood Wings Optimizations on (off by default), hurt, our swing will hit     | Blood Wings                                                |
| 5   | Enemy within 350 while we hold an attack primary                            | Corrupt X Wings (anti-bull, within 200), else Shadow Wings |
| 6   | Angel Wings Regen on (off by default), hurt, no enemy within 350            | Angel Wings                                                |
| 7   | Anything else                                                               | Monkey Tail                                                |
