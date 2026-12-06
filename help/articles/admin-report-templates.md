---
id: admin-report-templates
title: Report templates
summary: Make your inspection and daily report templates from a starting template, a few questions or a Word file; publish them, say where they apply, and preview them with real data.
area: admin
screens:
  - /dashboard/admin/templates
industries: all
keywords: report template, templates, inspection report, daily report, starter, word import, docx, publish, applies to, default template, preview, PDF, placeholders
order: 80
---
## What this screen is for
How reports look: cover, header and footer, sections, and the details each report fills in. **Inspection reports** and **Daily reports** each have their own templates.

## What you can do here
- {needs: settings} **Make a template:** **New template** ›
  - **Step by step (a few questions):** who reads it, the sections, the cover, main colour and name;
  - **From a Word file (a template or an old report):** headings, text, lists, tables and pictures come in; its placeholders are matched to deepdive's;
  - **From** one of the starting templates; or
  - **A copy of** the template you picked.
- **Preview one:** click a template or a starting template. The preview is a PDF made with **Sample data** or **An inspection** of yours; **Download PDF** keeps it.
- {needs: settings} **Edit it:** **Edit** opens the template editor. A starting template is shared by every organisation, so **Edit** makes your copy.
- {needs: settings} **Publish it:** **Publish** (or **Publish vN** after changes). Reports keep the version they were made with.
- {needs: settings} **Say where it applies:** **Where it applies** › **The organisation's default**, **Industries**, **Asset types**, **Standards (asset class profiles)**, **Sites**, **Assets** › **Save**.
- {needs: settings} **Make a site's version:** the menu › **Make a site version** › the {{site}} › **Make it and edit**. It has its own sections and always this template's brand.
- {needs: settings} **Rename**, **Make a copy**, **Retire** (or **Put back in use**), or **Delete draft** from the menu.
- **Look up placeholders:** **Placeholders** lists every detail a template can show, and the lists it can repeat.

## The first time
**Your templates** says **None yet. Start one from a starting template below.** Inspections without a template of yours use the starting template for their {{asset}}'s kind or industry pack, so reports work from day one; make your own to set your brand and sections.

## Which template a report uses
The most specific one: one chosen for the inspection, then the {{asset}}'s, the {{site}}'s (or its site version), its profile's, its kind of {{asset}}'s, its industry's, and last the organisation's default. Ties go to the latest published.

## For your industry
:::industry solar
Solar: the **Solar PV inspection report** starter, with thermal findings and a section per string.
:::
:::industry wind
Wind: the **Wind turbine inspection report** starter, with a section per blade and a blade damage register.
:::
:::industry offshore
Offshore: the **Offshore structure inspection report** starter, with an anomaly register, wall thickness and cathodic protection.
:::
:::industry process
Oil & gas and process: the **Process equipment inspection report** starter, and one each for pressure vessels, piping and storage tanks, with damage mechanisms, thickness readings and inspection intervals.
:::

## Good to know
- Only never-published drafts can be deleted; published templates are retired instead.
- A site version takes its organisation template's latest published brand, so brand changes reach every site.
- A template can use a {{client}}'s brand kit: in the editor's Brand tab, choose the client's brand (see [Brand kits](help:admin-brand-kits)).

## Related
- [Standard blocks](help:admin-standard-blocks)
- [Brand kits](help:admin-brand-kits)
