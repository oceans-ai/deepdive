# deepdive help: how articles are written

The help centre (`/help`, open before sign-in for public articles) and the context help ("?" › Help on this screen) are
built from the Markdown articles in `help/articles/`. `python3 dev/help/build.py` checks them and writes the search index
the app reads (`frontend/src/assets/help/index.json`); `--check` fails when the index is out of date or a screen of the
app has no article (`dev/help/screens.txt` lists them).

## One article

```markdown
---
id: thickness                      # unique, lower case, a-z 0-9 and -; the file is help/articles/<id>.md
title: Thickness (UT readings)      # quote it if it has a colon: "Review: findings"
summary: CMLs, UT readings, corrosion rates, remaining life and the next measurement.
area: inspections                  # one of the areas below
screens:                           # the app's screens it explains (context help); a tab as #key
  - /dashboard/assets/:assetId/thickness
  - /dashboard/projects/:projectId/thickness
industries: process, offshore      # all (default), or any of: wind, solar, offshore, process, generic
edition: community                 # community (default), professional, enterprise: the least that has it
keywords: UT, TML, wall thickness, corrosion rate, remaining life, tmin
public: false                      # true: readable before sign-in (Getting started, Install)
order: 40                          # place within its area (lower first)
---
```

Areas: `getting-started`, `install`, `home`, `assets`, `inspections`, `review`, `assess`, `reports`, `weather`,
`sensors`, `ai`, `admin`, `operator`, `integrations`, `account`, `reference`.

## The body of a screen's article

Use these headings, in this order, leaving out those that don't apply:

```markdown
## What this screen is for
One or two sentences.

## What you can do here
- **Add a reading by hand:** Add a reading › the CML, its points, nominal and tmin › Save the reading.
- {needs: edit} **Import readings:** …
- {needs: settings} **Change the rules:** …

## The first time
What it looks like on a new platform (empty) and the first step.

## For your industry
:::industry process
Oil & gas and process: …
:::
:::industry offshore
Offshore: …
:::

## Good to know
Limits, what it doesn't do, where the numbers come from.

## Related
- [Importing UT readings](help:thickness-import)
```

## Extensions

- `{needs: edit | settings | standards | operator}` at the start of a list item: an action only some people have
  (edit: owners, admins, engineers; settings: owners and admins; standards: those who keep the organisation's
  standards; operator: the installation's operators). Context help greys it for others, with who can do it.
- `:::industry <keys>` … `:::` a block for those industries; `:::edition professional` … `:::` (or enterprise) a block
  for those editions (labelled). Blocks can't be nested.
- `{{asset}}`, `{{assets}}`, `{{site}}`, `{{sites}}`, `{{client}}`, `{{clients}}`: the organisation's own words
  ("turbine", "wind farms") in the app; "asset", "sites" … elsewhere. Capitalised forms: `{{Asset}}`, `{{Assets}}` …
- `[text](help:<id>)` links to another article; `[text](help:<id>#<heading-slug>)` to a heading in it.
- Plain Markdown otherwise: `##`/`###` headings, paragraphs, lists (one level of nesting), **bold**, _italic_,
  `code`, fenced code blocks, tables, `> ` notes, links. No raw HTML (it is shown as text).

## Style

- Written for someone on a **new, empty platform**: no demo data, no sample standards. Say what they see the first
  time and the first step. Never refer to made-up demo assets or organisations.
- Plain words, short sentences, the user's point of view ("you"). Name things exactly as the screen does (button
  labels in **bold**, paths with ›). One task per list item, starting with what it achieves.
- Say who can do what ({needs: …}) and which edition has it (`edition`, or an `:::edition` block).
- Industry-specific steps, terms and limits go in `:::industry` blocks; what's common stays outside.
- Be exact: only what the code does today. If something is planned, leave it out.
- The brand is lower case: deepdive.

## Keeping help current (standing rule)

Help is part of every change, not a later task:

- **Every release** (a production version, a new version package) and **every functional or technical change that
  changes what users see or do** updates the articles in the same change: new and changed screens, buttons, fields,
  tabs, steps, limits, editions, roles and industry differences. A change that removes something removes it from help.
- A new screen or tab is added to `dev/help/screens.txt` with its article: `python3 dev/help/build.py --check` fails
  until every screen has one, and `dev/smoke/help_smoke.py` runs with the other checks.
- Run `python3 dev/help/build.py` and commit `frontend/src/assets/help/index.json` with the articles.
- Before a release: read the release's changes against help (the commits since the last release), and fix what no
  longer matches.
