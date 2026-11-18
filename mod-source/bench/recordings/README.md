# Recordings

Packet Recorder logs (`.fpl`) that the replay test (`mod-source/test/replay.test.ts`) and the benchmarks play back
through the real client. Each one has fingerprints in `mod-source/test/fixtures/replay-fingerprints.json`; a change
to them is a gameplay change and must be explained in the commit (see `FALCON_STATE.md`).

| File                       | Source                                                                                                                                                                                        | Ticks | What it covers                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------- |
| `sample-base.fpl`          | Sample game                                                                                                                                                                                   | 540   | Spike damage, Auto Heal                                         |
| `sample-busy.fpl`          | Sample game                                                                                                                                                                                   | 1081  | Busy fight, healing, soldier + heal                             |
| `sample-synthetic.fpl`     | Made by `make-sample-recording.mjs`                                                                                                                                                           | 135   | Determinism check                                               |
| `real-2p-defence-run3.fpl` | Real two-player test, 18 Nov 2026 run 3, sandbox s1 (`scripts/live/results/2026-11-18-run3`), recording `m_log_2026-11-18_15-54-51`, Falcon build v4-rc1 with Advanced Defence settings | 134   | Real server traffic; Falcon sends 135 packets; no heal or spike |
| `real-2p-attack-run3.fpl`  | Same run, recording `s4-m_log_2026-11-18_16-01-04` (scenario 4)                                                                                                                              | 137   | Real server traffic; Falcon sends 5 packets; no heal or spike   |

The two `real-2p-*` files were made from the originals with `node scripts/anonymize-recording.mjs <in> <out>`: every
player name, clan name and chat message is replaced (`player5`, `clan1`, `chat`) and the script refuses to write if
any original name is left. The originals stay outside the repo (`C:\Users\sarip\falcon-new\live-recordings-run3`).
They are short (about 15 s each) and hold little combat; a longer recorded fight is still wanted.
