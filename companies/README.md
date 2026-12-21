# companies/ — local only, never committed

This is where the aiCRO pipeline writes **real client engagements**, one
directory per engagement (`companies/<slug>/`). Everything under here except
this file is **gitignored** — client work never enters the open-source repo.

```
companies/
  <slug>/
    brief.json       ← the customer brief: evidence, choice, plan, fixes
    brief.html       ← the same brief as a page to open, print or email
    results.json     ← what happened after two weeks
    open-me.html     ← the longer package, if you made one
    analysis/        ← the five deliverables (book, plan, website, gtm, shared)
    _work/           ← operator-internal scratch (also gitignored everywhere)
```

To see what an engagement looks like, open the committed sample instead:

```
demo/brief/brief.html     # the customer brief (Marigold, a fictional company)
demo/open-me.html         # the longer package for the same company
```

To make a brief, see the [README](../README.md). For the longer package, see
[`process/workflows/RUN.md`](../process/workflows/RUN.md).
The deliverables land here; zip and ship them with `_work/` excluded. Nothing
in this folder (other than this README) is tracked by git — see `.gitignore`.
