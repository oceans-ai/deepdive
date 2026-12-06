---
id: review-ai-proposals
title: AI proposals in Review
summary: Find the AI's proposals, confirm them, correct them, or say why they are wrong.
area: review
industries: all
keywords: AI, proposal, AI to confirm, confirm, correct, wrong, reject, false positive, confidence, for training, checker, scan, first look
order: 40
---
## Where proposals come from
Findings proposed by an AI or a scan show where they came from in the finding panel: "Proposed by … v2 · 72 % sure", "AI detection · 72% confident", "Found by the PV thermography scan", "Found by the visual module scan" or "Found by your checker on this module". Run them from **Run AI** above the image ([Running AI on an inspection](help:ai-run)); scans of thermal and solar data from a data set's menu ([Thermal findings](help:thermal-findings)).

## Find the ones to decide
- **AI to confirm** in the list's quick filters shows the images with AI proposals no one has confirmed.
- The **To review** grouping of the list puts first the images whose candidates your checker is least sure of.

## Decide on each one
Open the proposal on its image, then:
- {needs: edit} **It is right:** **Correct**. It shows "Confirmed".
- {needs: edit} **Right defect, wrong class or outline:** change the class, or move or redraw the outline, rather than marking it wrong: that teaches the AI more.
- {needs: edit} **It is wrong:** **Wrong**, then one tap on why: **Shadow**, **Ground, grass or road**, **Reflection or glare**, **Frame, clamp or structure**, **Something else, not a defect**, **Real, but too minor** or **Duplicate**, with a note if you like (or **Skip**). The finding is removed from the inspection and kept as feedback for the AI.
- {needs: edit} **Set its review:** a confirmed proposal still needs **Reviewed** (and **Checked** by a second person) like any finding.

A defect the AI missed: draw it yourself. On an image the AI looked at, that is kept as a defect it missed.

## For training
A proposal marked **For training** comes from an AI that is not yet at your organisation's bar on your own checked images. Confirm or correct it: that is how it learns.

## Good to know
- An AI proposal no one accepted or reviewed is never counted in reports, exports, maps or the {{asset}}'s condition, and clients never see it. The same goes for findings the checker or the visual scan filed: they are a machine's guesses until someone reviews them. A thermal scan's findings (measured temperatures) count at once.
- An inspection can't be sealed while any of these wait for review.
- Run again, the AI replaces its earlier proposals that no one confirmed; confirmed ones and people's own stay.

## Related
- [Running AI on an inspection](help:ai-run)
- [Recording findings in Review](help:review-findings)
