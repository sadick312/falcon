# Falcon engineering log

## Audit and priorities

Base `a5ffc69` on main. Node 24.22.3, npm 11.19.1 on Windows, locked install. All four TypeScript projects, injection bundle, extension, deployment packaging and tests/verify.mjs passed. Bundle 603,871 bytes, 179,605 gzip. Existing tests include copies of algorithms, so use real modules for new regression tests.

The launcher loads HTML, CSS and JS from the loopback backend. Loader binds controls, starts rendering and opens ServerBrowser. Socket decodes MessagePack, translates visible entities and batches state before player updates. SocketListener feeds the world, recorder and ModManager. Combat, placement, defence, movement and manual input share a rolling PacketTracker budget. Replay feeds recorded events back through FakeSocket. See FEATURE_INVENTORY.md for the module map and FALCON_STATE.md for prior fixes. Recheck old audit issues against current code.

1. Prevent old sessions and delayed tasks from changing a new world. Check scheduler order, close races, death, replay and budget boundaries.
2. Match the sandbox native upgrade eligibility and preserve manual selection at ages 8 and 9. Protect priority equips under delayed echoes. Compare alternation with the faster constant tail before release.
3. Measure simulated collision work with unchanged and changing worlds. Verify every cache invalidation with differential tests. Measure budget lookup under sustained traffic.
4. Produce self-contained Quick Inject and userscript outputs. Preserve the launcher and classic UI. Check actual sandbox initialization, upgrade packets and movement where possible. Keep tests isolated from ranked games.
5. Run the complete release checks and record limitations, reproducible benchmarks and manual checks here.

