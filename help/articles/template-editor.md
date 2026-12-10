---
id: template-editor
title: The report template editor
summary: Build a report template's sections by dragging blocks, set its brand, put in placeholders, and check it against a live PDF preview.
area: reports
screens:
  - /dashboard/templates/:templateId/edit
industries: all
keywords: template editor, report template, blocks, sections, ready-made sections, placeholders, brand, logo, colours, fonts, cover, header, footer, preview, publish, draft, finding layout, repeat for each, table, gallery, daily report fields, standard block
order: 30
---
## What this screen is for
The editor builds a report template (or a standard block): the blocks of its sections on the left, the chosen block's settings in the middle, and a live PDF preview on the right. It opens from Admin › Report templates › **Edit**, from **Make a site version**, or from an inspection's Reports tab › **Adjust for this inspection**.

## What you can do here
- **Add blocks:** the **Sections** tab › **Add**: drag a block into the outline, or click one to add it after the chosen block. **Blocks** are the parts (**Heading**, **Text**, **Details table**, **Table**, **Repeat for each**, **Image**, **Columns**, **Box / band**, **Contents**, **Space**, **Page break**, **Finding image**, **Image gallery**, **Timeline**, **Severity chart**, **Standard block**, and the industry maps); **Ready-made sections** add a whole section at once (Introduction and scope, Summary of findings, Findings in detail, **Thickness at each CML**, Sign-off …). **Thickness at each CML** is offered in every industry: the wall readings by CML with each reading's method (UT, PAUT), and a **PEC screening** table when the inspection has PEC readings.
- **A finding's measurements:** the placeholder **Its measurements** (`finding.measurements`) lists whatever sized the finding, each with its unit (a PAUT indication's length, through-wall height, depth and amplitude; a blade crack's length …). In a **Details table**, rows for measurements a finding doesn't have (ΔT on a PAUT finding, say) are left out rather than shown empty.
- **Arrange them:** drag blocks in the outline to reorder or nest them (inside **Repeat for each**, boxes and columns), or use the up, down, copy and remove buttons.
- **Set a block:** choose it; its settings show in the middle. Tables and repeats have columns, conditions, order, a limit and a text **When there are none**; every block has **Show only when this has a value**.
- **Lay out a finding's section:** choosing a "for each finding" block shows **Layout**: **Stacked**, **Pictures left**, **Pictures right**, **Three across**, **Visual above** or **Compact**.
- **Put in data:** the **Placeholders** tab: drag one into a text, or click into a text and then click one. Each shows its value for the preview's data; the search finds names and values.
- {needs: settings} **Set the brand:** the **Brand** tab: **Colours** (with a warning when text would be hard to read), **Fonts**, **Logo**, **Whose brand**, **Cover**, **Header and footer**, **Page**. The **Cover**, **Foot of the cover**, **Header** and **Footer** outlines (folded at first in **Sections**) are the brand's too.
- **Daily report fields:** for a daily template, the **Fields** tab adds fields of your own to the daily report's form (short text, paragraphs, number, date, choice from a list, yes / no), each a placeholder `day.extra.…`.
- **Preview with real data:** **Sample data** (made up) or **An inspection** and pick one. The preview refreshes a moment after each change.
- **Fix what the checks find:** above the preview, "n to look at" lists unknown placeholders, a finding image outside "For each finding", example wording, a missing logo …, each with a button to fix it; or "Looks good".
- **Undo and redo:** the arrows, or Ctrl+Z and Ctrl+Shift+Z.
- **Save, then publish:** **Save** keeps a draft; **Publish vN** makes it the version inspections use. An inspection's own version is in use as soon as it is saved.
- **Show me around:** a six-step tour of the editor.

## The first time
A template made step by step already has its sections and cover. Add your logo in **Brand**, preview with **An inspection** once you have one, look at the checks, then **Publish**.

## For your industry
Your organisation's industry packs add their own ready-made sections:
:::industry solar
Solar: **Thermal findings** (ΔT, irradiance, affected cells) and **A section per string**.
:::
:::industry wind
Wind: **A section per blade**, **Blade damage register**, **Support structure and subsea**, and blocks for the blade, tower, nacelle and subsea maps.
:::
:::industry offshore
Offshore: **Anomaly register**, **Wall thickness**, **Cathodic protection**, and the **Jacket map** block.
:::
:::industry process
Oil & gas and process: **Equipment specification**, **Thickness readings**, **Corrosion under insulation**, **Damage mechanisms**, **Inspection intervals and next due**, **Conclusions and recommendations**.
:::

## Good to know
- The header bar shows the level (**Organisation template**, **Site version** or **This inspection's version**) and the state: "Draft, not published", "Published vN", or saved changes not yet published.
- On a {{site}}'s or an inspection's version, the brand is the organisation's: the **Brand** tab is read only, with a lock notice.
- Organisation templates are changed by your administrators; a {{site}}'s version by those who work at the {{site}}; an inspection's version by its team.
- A retired template opens read only.

## Related
- [Making a report](help:making-reports)
- [The Reports tab](help:inspection-reports)
