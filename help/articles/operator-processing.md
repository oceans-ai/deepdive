---
id: operator-processing
title: Background processing
summary: What heavy work is running and waiting across the installation, and how much may run at once.
area: operator
screens:
  - /operator#processing
industries: all
keywords: operator, processing, queue, work queue, jobs, runners, limits, pause, cancel, move to front, 3D builds, photogrammetry, AI, heavy, medium, light
public: false
order: 30
---
## What this screen is for
The **Processing** tab shows the installation's background work (preparing data sets, temperatures and scans, reading drawings, 3D models, reports, AI) across every organisation, and sets how much of it runs at once. It refreshes every ten seconds.

## What you can do here
- {needs: operator} **See the machines:** the heading shows how many runners there are, with their cores and memory, or **No runner is running: work waits in the queue**.
- {needs: operator} **See the load by class:** **light** (quick record jobs, thumbnails, emails), **medium** (temperatures, scans, preparing and placing data sets, reading drawings) and **heavy** (placing a whole asset, tiling 3D models): how many run against the limit, and how many wait.
- {needs: operator} **Pause or resume a pool:** **Pools** lists each kind of work; **Pause** stops new work of that kind starting, **Resume** lets it go on.
- {needs: operator} **Handle one piece of work:** **Running and waiting** lists each with its kind, organisation, class and state. **Move to front** runs a waiting one next (marked **first**); **Cancel** stops it.
- {needs: operator} **See each organisation's share:** **By organisation**: medium and heavy running, and waiting.
- {needs: operator} **Set the limits:** **Limits**: how many of each class run **On the platform**, **For one person** and **For one organisation**, and **Waiting work one person may have**. **Use suggested** takes the values suggested for these machines; **Back to defaults**; then **Save limits**.

## The first time
Nothing is running or waiting. Check that a runner is shown: without the jobs worker, uploads are never prepared and emails never sent.

## Good to know
- You see the kind of each piece of work and its organisation, never its title or who queued it.
- Work over a limit waits its turn; people with work waiting take turns.
- The installation check warns when the limits are higher than the machines suggest.

## Related
- [Running the installation](help:operator-installation)
