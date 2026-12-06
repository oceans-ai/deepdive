---
id: ai-checker
title: The checker: learning from corrections
summary: How every review decision teaches the AI: the reasons you give, the built-in AI adjusting itself, the checker, and reviewing in the order that teaches most.
area: ai
industries: all
keywords: checker, relearning, corrections, feedback, reject reasons, calibration, floor, background, candidates, verdict, likely real, to review, doubt, test set, hard negatives
order: 60
---
## The idea: find, then check
deepdive doesn't try to learn to find everything in whole photos from a season's few dozen corrections. Something finds **candidates** (a scan, the AI's first look, or every module or patch of the {{asset}}), and the **checker** learns to judge each one on its own crop: is it real, and if so, what is it. Every decision a reviewer makes is then a clean example on exactly that patch.

Calibration (the built-in AI adjusting itself to your reviews) and the checker for one kind of data come with every edition: the first kind you learn a checker for. The checker learns on the installation's processor, no graphics card needed. Checkers for every kind of data, test sets and learning by itself come with Professional and Enterprise.

## What each decision teaches
- **Correct**, or reviewed as it is: a real example of its class.
- **A changed class or outline:** a real example of what it really is. Change it rather than marking it wrong.
- **Wrong › Shadow, Ground, grass or road, Reflection or glare, Frame, clamp or structure, Something else, not a defect:** a "not a defect" example on that patch.
- **Wrong › Real, but too minor:** left out of training, never taught as "nothing here".
- **Wrong › Duplicate:** nothing.
- **Mark reviewed:** every defect on the image is marked; candidates left standing count as right, and the rest of the image can teach what isn't a defect. An image not marked reviewed gives only its labels.

## The three ways it learns
1. **The built-in AI adjusts itself**, with no model trained (Admin › AI › **Your models** › **Learnt from your reviews**). A class whose proposals are mostly marked wrong is shown only when the AI is surer; one whose proposals are nearly all right looks a little further. Where reviewers keep saying it boxed shadows, ground, reflections or frames, it learns to drop those. A class is adjusted after 8 decisions, some of them confirmations.
2. **The checker** learns from decisions on candidates. Once a family has 10 real and 10 "not a defect" decisions, an administrator selects **Learn a checker**. It is scored on decisions it didn't learn from, and on the family's test set when there is one; a new version is put in use only when it does better there than the one in use.
3. **Your own models** are trained from the reviewed findings ([Training your own models](help:ai-training)).

## What the checker does in Review
- It runs by itself after each scan and AI run, once a checker is learnt, or from **Run AI › Checker: this data set** / **all images of this inspection**.
- Each candidate shows its verdict in the finding panel: "Checker: 87 % likely real" or "likely not a defect (80 %)". It removes nothing.
- On visual images it also checks every module (images placed on a plant layout) or patches along each part a 3D model places in the image. Those it is at least 70 % sure of are filed as proposals, "Found by your checker on this module", for you to confirm or mark wrong.
- The list's **To review** order shows first the images whose candidates the checker is least sure of, a mix of kinds, then those not checked yet, then those with nothing to decide. Reviewing in that order teaches it most.

## The first time
On a new platform there is no checker: Admin › AI › **Your models** › **Checkers** says **No decisions on candidates yet**, and **Run AI › Checker** answers that your organisation has no checker learnt yet. Review candidates first: decide on at least 10 real and 10 not-a-defect candidates of a family, giving a reason when you mark one wrong.

## For your industry
:::industry wind
Wind: candidates on blades come from the first look and from patches along each blade, tower or nacelle that a turbine 3D model places in the photo. Place the photos on the turbine first.
:::
:::industry solar
Solar, thermal: the candidates are the PV thermography scan's; the checker learns to tell a real hot cell from a frame, clamp, ground or reflection, using the crop's temperatures and what the scan measured. Solar, visual: every module wholly in view of an image placed on the plant layout is a candidate, because the first look can't find visual module defects.
:::
:::industry offshore process
Offshore, oil & gas and process: candidates come from the first look and, where a 3D model places the photos, patches along the structure's parts.
:::

## Good to know
- The checker looks at each crop with a general image model (DINOv2 small, Meta, Apache-2.0) and a small layer learnt from your decisions; it runs inside the installation.
- Images in a data set marked **Close-ups of defects** teach the checker as real examples even though they were drawn by hand.
- Learning a checker needs the installation's trainer; if it isn't set up, ask your operator.

## Related
- [Running AI on an inspection](help:ai-run)
- [Your models (Admin › AI › Your models)](help:ai-your-models)
- [Training your own models](help:ai-training)
