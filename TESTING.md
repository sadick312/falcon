# TESTING

No automated tests. Run this checklist after each change.

## Before the sandbox
- [ ] `npm run mod:build` prints "Built source files and bundled code."
- [ ] `npx tsc --noEmit -p mod-source` shows no errors.

## In the sandbox (sandbox.moomodding.io, load with Quick Inject)
Keep the console open (F12). Watch for red errors and `[Falcon] tick step "..." threw`.

- [ ] Load: client starts, menu opens, no console errors.
- [ ] Placer: auto place spikes/traps near an enemy.
- [ ] Preplacer: preplacement fires when an object is about to break.
- [ ] Replacer: broken object gets replaced.
- [ ] AutoHealer: heals after taking damage.
- [ ] HatSystem: hats/accessories switch as expected.
- [ ] Settings: change a setting, reload page, setting is kept.
- [ ] Long session: play 15+ minutes, no slowdown or memory growth (Task Manager / DevTools Memory).
- [ ] Death and respawn: die, respawn, modules still work.
- [ ] Disconnect: lose connection / rejoin, client still works.

## Notes
- Write down ping when testing tick/packet timing changes. Try low and high ping.
- To reproduce a bug: record with PacketRecorder, replay with PacketReplayer.
