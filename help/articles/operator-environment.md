---
id: operator-environment
title: Environmental data for the installation
summary: Where the installation's weather, air and sea data comes from, how often and how far back, and how sensor readings are kept.
area: operator
screens:
  - /operator#environment
industries: all
keywords: operator, weather, environmental data, Open-Meteo, subscription key, self-hosted, GDACS, disasters, licensed provider, Meteomatics, Visual Crossing, sensor readings, TimescaleDB, archive, retention
public: false
order: 50
---
## What this screen is for
The **Environmental data** tab decides where the weather, air quality and sea conditions at every placed {{asset}} come from, hourly, for every organisation here: for {{asset}} timelines, inspections and learning why {{assets}} degrade. It also shows how sensor readings are kept.

## What you can do here
- {needs: operator} **Choose the source:**
  - **Off:** no environmental data is fetched.
  - **Open-Meteo, free (evaluation only):** for evaluating deepdive and non-commercial use only; not for use by a business, not even internally. Choosing it asks you to tick that you use it non-commercially.
  - **Open-Meteo, subscription:** for business use, with your **Open-Meteo subscription key**.
  - **Your own Open-Meteo server:** for business use without a fee; give **Your Open-Meteo server**'s address.
- {needs: operator} **Set how much is fetched:** **At most every** (hours), **New assets go back** (days of history), **Keep hourly values** (years; daily summaries are kept for good). **Save**.
- {needs: operator} **Try it:** **Test a fetch**; **Fetch now** runs a fetch at once; **Read disaster alerts now** reads GDACS's disaster reports near {{assets}} (otherwise read nightly).
- {needs: operator} **See what is held:** weather cells, days, size, the oldest and newest day, and the last run.
- {needs: operator} **Archive sensor readings now:** **Sensor readings** › **Archive now**.

:::edition professional
- {needs: operator} **Use a licensed weather provider for everyone:** **A licensed weather provider** › **Add your provider**: Open-Meteo (your own subscription or server), Meteomatics, Visual Crossing, or another provider with a JSON API. Its data is used for every organisation's {{assets}} before Open-Meteo; what it doesn't give (air quality, the sea …) still comes from Open-Meteo. **Test**, **Fetch now**, **Switch off** / **Switch on**, **Remove, with its data**.
:::

## The first time
The source is **Off**: no weather is fetched until you choose one. When you choose one, new {{assets}} go back 730 days and hourly values are kept 2 years unless you change it.

## Sensor readings
**Sensor readings** says how long raw readings are kept, how many there are, the hourly summaries, and the archive in the file store (every complete day is archived, so older raw readings are read back from there). It advises when the TimescaleDB extension for the database would pay off (readings compressed about 8 times and kept two years); licensing it is your choice.

## Good to know
- Community organisations get their data once a day; Professional and Enterprise organisations can choose every 1, 3 or 6 hours (in Admin › Organisation › Environmental data), never more often than **At most every** here.
- An organisation's own licensed provider, or its sensors, come before the installation's sources for its own {{assets}}.
- The data's credit is shown at the foot of the card, as its licence asks.

## Related
- [Running the installation](help:operator-installation)
- [Editions](help:editions)
