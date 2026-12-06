---
id: sensor-templates
title: Mapping templates
summary: The sensors one model or plant type has, with their source tags, tags, units and limits, set up on a whole fleet at once.
area: sensors
screens:
  - /dashboard/admin/sensor-feeds#templates
industries: all
keywords: mapping template, sensor template, fleet, turbine model, plant type, source tag pattern, apply, preview
order: 50
---
## What this screen is for
Admin › **Sensors and data feeds** › **Mapping templates**. A template lists the sensors every {{asset}} of a model or plant type has. Apply it to your {{assets}} and each gets those sensors, with source tags made from its own code. Change the template, apply it again, and the whole fleet follows.

## What you can do here
- {needs: settings} **Make a template:** **New template** › **Name**, **Kind of asset** (or any), **Model or type**, and **Its sensors**: a header row, then a sensor a row › **Add**.
- {needs: settings} **Change** or **Remove** a template. Removing it leaves its sensors on the {{assets}}.
- {needs: edit} **Apply it:** **Apply to assets** › tick the {{assets}} and check what `{asset}` stands for on each (its code, else its name) › **Preview** shows what would be made and changed, and any problem › **Apply**.

## The columns
| Column | Means |
|---|---|
| `name` | the sensor's name |
| `source` | its source tag as a pattern: `{asset}` is each {{asset}}'s code (e.g. `{asset}.GBX.VIB_RMS`) |
| `measure` | a weather measurement (it then comes first in the {{asset}}'s conditions) |
| `label`, `unit` | anything else: what it measures and its unit |
| `factor` | turns the sensor's unit into the one here |
| `tag` | the tag's name or code on each {{asset}} |
| `measurement` | a condition measurement whose limits apply |
| `high`, `highWarn`, `low`, `lowWarn`, `deadband` | its own limits |

## The first time
The tab says **None yet**. Start with **New template**: the form shows the columns it takes.

## Good to know
- **What applying does:** the sensors an {{asset}} lacks are made, and those that differ (made from this template before, or of the same name) are changed to match. None are removed.
- **All checked first:** a missing tag, a source tag another sensor has, or passing your organisation's sensor allowance stops it all, each problem listed, and nothing is made.
- You apply a template only to {{assets}} you may edit.

## For your industry
:::industry wind
Wind: one template per turbine model (e.g. its gearbox vibration, main bearing temperature and hub anemometer), applied to every turbine of that model.
:::
:::industry solar
Solar: one template per block or inverter station type, with the string currents at their tags.
:::

## Related
- [Sending readings for many sensors](help:sensor-feeds-intake)
- [Sensor alarms and limits](help:sensor-alarms)
- [Sensors on an asset or a tag](help:asset-sensors)
