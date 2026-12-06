---
id: admin-profile-editor
title: Editing a profile
summary: One profile: its defect classes, severity scale, components, thermal limits and references; where it applies; changes proposed from inspections; versions and library updates.
area: admin
screens:
  - /dashboard/admin/profiles/:key
industries: all
keywords: profile, edit profile, defect classes, severity scale, levels, components, thermal limits, informed by, references, proposals, locked, versions, library update, applies to
order: 61
---
## What this screen is for
One of your profiles: what it says, where it applies, the changes inspection teams proposed, and its versions. Every saved change makes a new version; inspections already made keep the version they used.

## What you can do here
- {needs: standards} **Edit it:** **Edit**, change what you need, write a **Note for this version** under **What changed**, then **Save version …**. You can change:
  - **About:** title, summary, **Asset types**, **Keep data for (years)**, report sections;
  - **Severity scale:** its name and levels, each with a label, meaning, action and what it **Counts as** on dashboards (**Add level**, reorder, remove). If levels move or go, say where each old level goes;
  - **Defect classes:** name, description, **From (standard)** (the standard and damage mechanism it is drawn from), the methods it **Applies to**, the standards it belongs to, the components it applies to, and **Add-on** for a class no standard names. A class already used is retired rather than removed;
  - **Components:** name, the part they belong to, a code, and the data each captures (**+ data**: inspection findings, readings or events). They become an {{asset}}'s starting tags;
  - **Thermal limits:** a temperature or a difference above the image's median that counts as a hotspot, the smallest spot, what hotspots are filed as, severity by temperature difference, and limits per component;
  - **Informed by:** each reference with its code and title, **Always applied** or **Ticked for new inspections**, and for some subclasses only. **Add reference**, or **Add from your packs' standards…**.
- {needs: standards} **Decide where it applies:** **Applies to** › **All the organisation's assets (its default)**, **A client's assets only**, or **A site's assets only (its country's rules…)**. See [Profile levels](help:admin-profile-levels).
- {needs: standards} **Switch it off or on again:** **Applies to** › **Switch it off** / **Switch it on again**.
- {needs: standards} **Decide what inspection teams may do:** **Changes from inspections** › **Open** (teams propose changes or keep classes to an inspection), **Proposals only** (every new class or change is proposed) or **Locked** (no changes from inspections).
- {needs: standards} **Decide on a proposed change:** under **Proposed changes**, **Accept**, **Edit, then accept**, **Same as an existing class** (for an addition), or **Reject** with a reason the team sees. Accepting makes a new version.
- {needs: standards} **Take a class kept to inspections into the standard:** under **Kept to inspections**, **Add to the standard**. Classes used in several inspections are marked **Candidate for the standard**.
- {needs: standards} **Take a library update:** **Update to library vN**. Your own changes are kept, library changes to what you haven't changed are taken, and where both changed the same thing you choose (**Keep yours** or **Take the library's**).
- **See an older version:** under **Versions**, click it; **Show the current version** comes back.

## The first time
A profile you just added from the library applies to **all assets** of its kinds. Read its defect classes and severity scale against your own procedure first, and change what differs. Under **Defect classes**, a profile from the library shows each class as **Original**, **Modified** or **Added**, with **Compare with original**.

## For your industry
:::industry solar
**PV thermography:** tick it to scan each data set as a whole against its normal modules (IEA-PVPS T13-10:2018 guidance, included). To work to IEC TS 62446-3, **Start from a published rule set** › its template (**values to enter**), then enter the values from your licensed copy, **The edition you hold**, and tick that your organisation holds a licensed copy. Until then, data sets can't be scanned with it. See [Standards values](help:admin-standards-values).
:::
:::industry process offshore
Give each defect class its **From (standard)**, for example the damage mechanism and the standard it is drawn from. Reports show it as the class's standard reference, and the damage mechanisms section lists it.
:::

## Good to know
- Changing a severity scale between inspections breaks trends: a standard with its own scale is better as its own profile.
- Each inspection chooses which of the **Informed by** references it applies; a defect class that names standards is offered only when one of them applies.
- Owners, admins and standards keepers change profiles; others read them and see the proposals.

## Related
- [Standards and profiles](help:admin-profiles)
- [Profile levels: organisation, client, site](help:admin-profile-levels)
- [Standards documents and the standards assistant](help:admin-standards-documents)
