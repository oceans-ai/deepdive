---
id: asset-sensors
title: Sensors on an asset or a tag
summary: Add an asset's own sensors, on it or one of its tags, send their readings by API or CSV, and read them on the Overview, at tags and in Review.
area: sensors
industries: all
keywords: sensor, readings, anemometer, rain gauge, pyranometer, vibration, strain, corrosion probe, CSV, mapping file, API, on-site sensors, source tag, allowance, condition monitoring
order: 10
---
## What this is for
An {{asset}}'s own measurements: an anemometer, a rain gauge or a pyranometer (weather sensors), or a vibration, strain or corrosion sensor (condition sensors), on the {{asset}} as a whole or on one of its tagged parts.

## Where to find it
- **Set up:** {{Asset}} › **Details** › **Sensors**, grouped by where they are: the {{asset}} as a whole, then each tag in the tree's order.
- **Read:** Overview › **On-site sensors** (each with its latest reading and its last days; **Manage sensors in Details**), the **Tags & data map** and **Timeline › Trends** with a tag chosen (**Sensors here**: the tag's and those of the parts under it), and Review, on a finding at a tag (the sensors there, read at the moment the image was captured).

## What you can do here
- {needs: edit} **Add a sensor:** **Add a sensor** › **Name**, what it **Measures**:
  - **a weather measurement** (choose **Which**, and a **Factor** when its unit differs, e.g. km/h to m/s: 0.27778);
  - **something else (a condition)**: **What** and its **Unit**.

  Choose **At** to put it on a tag (the tree picker), and a **Serial** if wanted, then **Add**.
- {needs: edit} **Add many from a mapping file:** **Many from a mapping file** › choose a CSV with a header row and a sensor a row: `name`, `measure` or `label` and `unit`, and if wanted `factor`, `tag` (its name, code or id) and `serial`. Every row is checked first and shown before anything is added; **Add N** adds them. Nothing is added while a row is wrong. **Download a template** gives the columns, ready to fill in.
- {needs: edit} **Load readings from a CSV file:** **Readings from a CSV file**: a time column then a column per sensor named as on the {{asset}}, or rows of time, sensor, value. Times without an offset are taken as UTC, and a file may go back any distance. **Readings template** downloads the header for this {{asset}}'s sensors: `time`, then a column for each.
- {needs: edit} **See how a script sends readings:** the code button on a sensor shows a `curl` example with the sensor's address.
- {needs: edit} **Set its limits and source tag:** the tune button. See [Sensor alarms and limits](help:sensor-alarms).
- {needs: edit} **Remove a sensor**, with its readings: the bin button.

## The first time
Details › Sensors says **No sensors yet**. Add one with **Add a sensor**, or many with **Many from a mapping file**, then send readings.

## Sending readings from your systems
- As a person who may edit the {{asset}}, or as a service account (Admin › Sign-in and security › **Service accounts**) given a role on it.
- Up to 10,000 readings a call. Each time gives its offset (`Z` or `+02:00`) or is an epoch number. Sending a reading again for the same time with another value corrects it, and the value before is kept. Readings in the future, older than 400 days, without a time, without an offset or not a number are refused; the rest are kept.
- To send readings for many sensors at once by their tags in your systems, see [Sending readings for many sensors](help:sensor-feeds-intake).

## Good to know
- **Weather sensors on the {{asset}} itself come first** in its conditions, hour by hour, before any weather provider: its Conditions, what it went through, capture checks and exposure use them and say so. Weather events are still worked out from the grid sources.
- **A weather sensor on a tag** is kept and charted, and becomes the tag's own source when the tag has its own place (see [Tags with their own place](help:tag-places)).
- **How many sensors:** the line beside the buttons shows how many your organisation has of its allowance.

| Edition | Sensors per organisation |
|---|---|
| Community | 5 |
| Professional | 500 |
| Enterprise | unlimited |

- **How long readings are kept:** raw readings 90 days (two years with TimescaleDB), then in the archive; hourly summaries for good. See [How sensor readings are kept](help:sensor-storage).

## Related
- [Sensor alarms and limits](help:sensor-alarms)
- [Operating states and alarm logs](help:operations-channels)
- [Mapping templates](help:sensor-templates)
- [The public API](help:public-api)
