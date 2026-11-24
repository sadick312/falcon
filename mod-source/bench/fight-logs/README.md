# Fight logs

Put your `!plog` recordings (`.fpl` files from your Downloads folder) here, then run:

```
npm run fight:report
```

It lists every kill attempt Falcon's current code picks in each recording, with the target's health before and after
(from the real game). `.fpl` files in this folder are ignored by git: they can contain chat.
See `mod-source/bench/fight-report.bench-run.ts` for how to read the report.
