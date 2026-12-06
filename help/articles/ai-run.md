---
id: ai-run
title: Running AI on an inspection
summary: Run AI in Review (first look, checker, your model), then confirm or correct each proposal so the AI learns.
area: ai
industries: all
keywords: Run AI, first look, open-vocabulary, zero-shot, detect, detection, proposals, AI not confirmed, correct, wrong, reject, checker, your model, for training
order: 20
---
## What it is for
Run AI asks an AI to look at an inspection's images and propose findings for your inspection's defect classes. The proposals appear on the images as **AI, not confirmed**, for you to confirm, correct or mark wrong.

## Start a run
In the inspection's Review, the **Run AI** button above the image opens a menu:

- **The levels** (top lines, greyed): how good the visual and thermal AI is on your own checked images, e.g. "Visual AI: not measured yet … Its proposals help the AI learn: review each one before relying on it."
- **First look** (the built-in open-vocabulary detector): looks for this inspection's classes by name, with no training.
  - {needs: edit} **First look: this image**, **First look: this data set (n)**, or **First look: all images of this inspection**.
- **Checker**: how likely each candidate is real; on visual images it also checks every module, or patch of a blade, tower …
  - {needs: edit} **Checker: this data set (n)** or **Checker: all images of this inspection**. It needs a checker learnt first ([The checker](help:ai-checker)).
- **Your model** (shown only when one of your trained models is in use for this kind of {{asset}}):
  - {needs: edit} **Your model: this image**, **this data set**, or **all images of this inspection**.

- **Your own engines** (registered by an administrator on Admin › AI › **Engines**), each under its name:
  - a detector: {needs: edit} **this image**, **this data set**, or **all images of this inspection**. Its proposals carry its name and are reviewed like any other.
  - a classifier: {needs: edit} **this data set's candidates** or **all candidates of this inspection**. It scores how likely each candidate is real, as the checker does.

A run is queued work: a message says which classes it looks for in how many images, and the run shows in the jobs bar at the top until it is done. Only the inspection's editors can start one; for others the button is greyed.

## Decide on each proposal
Open a proposal on its image. The finding panel shows where it came from ("Proposed by … v2 · 72 % sure", or "AI detection · 72% confident") and, below your bar, a **For training** mark.

- {needs: edit} **It is right:** **Correct**.
- {needs: edit} **Wrong class or outline:** change the class or redraw the outline instead of marking it wrong. That teaches the AI more.
- {needs: edit} **It is not there:** **Wrong**, then one tap for why: **Shadow**, **Ground, grass or road**, **Reflection or glare**, **Frame, clamp or structure**, **Something else, not a defect** (the AI learns this patch is background), **Real, but too minor** (left out of training), or **Duplicate** (not used). A note is optional.
- {needs: edit} **Every defect on the image is marked:** **Mark reviewed, next** (Shift+Enter). An image marked reviewed teaches the AI what isn't there.

To find what is waiting, filter the list on **AI, not confirmed**, or use the list's **To review** order: the images whose candidates your checker is least sure of come first.

## The first time
On a new platform only **First look** and **Checker** show; **Your model** appears once an administrator puts a trained model in use. Every family is **Not measured**. Start with **First look: this image** on a few images to see what it proposes, then decide on each proposal. If a message says the built-in detector is not set up, the installation has no AI detector running: ask your operator.

## For your industry
:::industry wind
Wind: on blades the first look mostly boxes whole blade tips or tower sections; zero-shot detection doesn't tell a blade defect from a blade. Treat it as a way to start labelling, and train a model from your corrections. When a turbine 3D model places the photos, the AI looks only at the blades, hub, nacelle and tower, not the grass and sky around them, and the checker checks patches along each blade.
:::
:::industry solar
Solar: on thermal images the PV thermography scan (the data set's menu › **Scan data set**) finds hot spots per module without any AI; the checker then judges its candidates. The first look proposes little on visual images: it doesn't find soiling, breakage or delamination reliably, and doesn't look for microcracks (only electroluminescence shows them). For visual solar, place the images on the plant layout and use the **Checker**, which looks at every module in view, once it has learnt from your reviews. Images placed on the layout are looked at on the modules only.
:::
:::industry offshore process
Offshore, oil & gas and process: the first look looks for each of your classes (corrosion, coating breakdown, marine growth …) by its name and proposes only boxes up to 15 % of the image. Expect few proposals. Train a model on your reviewed findings for real detection.
:::
:::industry generic
Generic: the first look looks for each class by its name, cautiously. Train a model on your reviewed findings for real detection.
:::

## Good to know
- **Only where the {{asset}} is:** an image placed on a plant layout, or seen by a 3D model's cameras, is looked at only on the {{asset}}'s parts in view; one with none of them in view is left out; an image not placed is looked at whole.
- **Full resolution:** the AI reads the original photos, in tiles, not the lighter copies shown on screen.
- **Run again:** the run's earlier proposals that no one confirmed are replaced; confirmed ones and people's own findings stay.
- **Classes:** it looks only for the inspection's classes that match the shared catalogue (Admin › AI › **Sharing**). A message says so when none match.
- **At most 5,000 images** a run.
- Your own engines show in this menu when they are on. Running one sends the images (and for a classifier, the candidates' outlines) to its address.

## Related
- [What AI does in deepdive](help:ai-overview)
- [The checker: learning from corrections](help:ai-checker)
- [Training your own models](help:ai-training)
