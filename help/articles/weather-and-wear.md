---
id: weather-and-wear
title: Weather and wear
summary: Which defects come sooner, or grow faster, where your assets went through more of something, from your own inspections and their weather.
area: weather
screens:
  - /dashboard/weather-and-wear
industries: all
edition: enterprise
keywords: degradation, correlation, Spearman, defects and weather, what defects go with, wear, drivers, rho, association
order: 40
---
## What this screen is for
It looks through your own history for links between the weather your {{assets}} went through and the defects found on them: which defect classes appear more often, or grow faster, in periods with more wind, rain, wetness, freeze-thaw and so on. It tells you what to look at, not what caused it.

## What you can do here
- **Read a defect class:** each group is either **New** defects of a class (for one kind of {{asset}}), or a measured defect **getting worse** along tracked defects. Its line says how many periods or steps it is based on.
- **Read a driver:** each line shows the driver, Spearman's ρ (the bar: to the right, more of it goes with more defects), how strong it is (strong from 0.5, moderate from 0.3), **may be chance** when there are too few to be sure, and the outcome where the driver is above its median and where below.
- **See the periods behind a line:** click it to draw a chart of its periods. Hover a point for the {{asset}}, the dates and the values; {{assets}} you can't see are counted but not named.
- **Work it out again:** recalculates now (otherwise it is worked out again after an hour).
- **See groups without enough data:** at the bottom, **N more without enough to say**.

## The first time
On a new platform it says **Not enough yet**: a defect class needs 8 periods (or steps along tracked defects) with weather data to compare. It fills in as you inspect {{assets}} more than once and record findings. Each period is the time between two inspections of an {{asset}}, with weather data for at least half its days.

## Good to know
- **Associations, not causes:** {{assets}} that went through more of one thing often went through more of another, and older {{assets}} can be both more exposed and more worn.
- **Clear or may be chance:** a link is marked clear when it is unlikely by chance alone (about 5 %) for the number of periods. A driver that didn't vary is left out.
- **Growth** uses the same defect followed from one visit to the next (not across a repair), as a change per year.
- You reach this page from Home › Map coloured by **Exposure** (**Weather and wear: what your defects go with**), and from an {{asset}}'s **Conditions**, which shows its own classes with its periods marked.
- On Professional and Community the page says it comes with Enterprise.
- What your history links with the weather also feeds forecast warnings and storm-triggered proposals on Enterprise.

## Related
- [After-event alerts and forecast warnings](help:weather-alerts)
- [Which assets live hardest (exposure)](help:exposure-ranking)
- [An asset's conditions](help:asset-conditions)
