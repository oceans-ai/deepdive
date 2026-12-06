---
id: ai-training
title: Training your own models
summary: From reviewed findings to a training set, a model, a comparison on your test set, and a model in use in Review.
area: ai
industries: all
keywords: train, training, training set, test set, model, fine-tune, labels, COCO, RF-DETR, AP50, candidate, use, trial, learn by itself, corrections, close-ups
order: 50
edition: professional
---
## What it is for
Your own models learn your defects on your {{assets}}, from what your reviewers confirmed. They are trained inside the installation, on your organisation's data only, and belong to you.

Training your own models comes with the Professional and Enterprise editions. On Community, models trained before are kept but not used; see [Editions](help:editions).


## Ready to train? (every edition)
**Admin › AI › Your models** starts with **Ready to train on your own data?**: for each kind of asset and capture, how your reviewed data compares with what training needs. It only counts; nothing is trained and nothing leaves the installation.

- **A model of your own** needs outlined findings people reviewed, checked or accepted (at least 10), and images a second person checked (**Review › Checked**, at least 10) as a fair test it never learns from.
- **A checker** needs the AI's proposals decided: confirmed as real (at least 10) and marked not a defect (at least 10).
- Each bar shows how far you are; the mark on it is the minimum. **Good for a pilot** (100 outlines, 20 checked images, 30 of each decision) is where a model usually starts to help.
- Under each, what is still missing, in plain words. Once a kind is ready, it says so: on Community, a training pilot is run with you by Oceans.ai (ask your operator); on Professional and Enterprise you can also train under **Training data**.
## How a model comes about
1. **Review in Review.** Confirm or correct the AI's proposals, mark defects by hand, and mark each image **Reviewed** once every defect on it is marked. A second person sets some to **Checked**.
2. {needs: settings} **Make the test set** (Admin › AI › **Your models** › **Test sets** › **Make the test set**): the checked images, frozen and never trained on. Every model is scored on them.
3. {needs: settings} **Make a training set** (**Training data** › **Make a training set**), or let it be made by itself after enough corrections (**Learn by itself**, on by default after 25).
4. {needs: settings} **Train a model** on the ready set (at least 10 labels on its train side). It runs in the background; the row shows the epochs as it trains.
5. **Compare it.** The new model is a **candidate**: it is scored on the same test images as the one in use (**Against the one in use**), and tried quietly beside every detection run (**Trial**).
6. {needs: settings} **Use it.** Review's **Run AI › Your model** then uses it. If it scored lower, deepdive asks you to confirm. The model it replaces stays, to **Go back to this**.

## What counts as a label
- Only findings **reviewed**, **checked** or **accepted**. A finding you draw yourself in Review counts as reviewed by you.
- An image with a finding still waiting for review is left out, so the model isn't taught that a defect isn't there. So is a defect marked only as a line or a point.
- An image marked reviewed with no findings is a clean example: it teaches what isn't a defect.
- A defect confirmed on site by maintenance counts like a checked one; one where nothing was found teaches "not a defect".
- Images of a data set marked **Close-ups of defects** (in its edit form in Review) are never trained on by detectors; the checker learns from them instead.
- Your own defect classes count too. A class you added and matched to no catalogue class is trained under its own name in your own models, marked **(own)**; it never goes into shared training.
- Only the {{asset}}'s parts count when the image is placed on a plant layout or a 3D model.

## The first time
On a new platform **Training data** says **No reviewed findings yet: mark images and findings reviewed in Review.** Training needs a few dozen reviewed labels of a family to be worth it; start by reviewing one inspection thoroughly. The **Train a model** link appears on a set only once it has enough labels and the installation's trainer is running.

## For your industry
:::industry wind
Wind: train the Wind, visual family. Photos placed by a turbine 3D model are trained on the blades, hub, nacelle and tower only, so the model doesn't learn the sky or grass. Outline erosion, cracks and damage as shapes, not lines.
:::
:::industry solar
Solar: Solar, thermal and Solar, visual are trained separately. Place images on the plant layout so training looks at the modules only. A thermal defect seen in several overlapping images is labelled on each of them.
:::
:::industry offshore process
Offshore, oil & gas and process: train the visual family of your pack on reviewed corrosion, coating and damage findings. Outline areas of corrosion; many small specks are harder to score than one outline around the area.
:::

## Good to know
- **Sides:** each image stays on the same side (train, validation or test) in every version, and images of one defect stay together, so a model is never scored on what it learnt from.
- **Starting point:** each model starts from the family's latest model when the classes are the same, otherwise from a general-purpose detector (RF-DETR, Apache-2.0).
- **One GPU, taking turns:** training, detection and 3D builds share it; training waits its turn.
- **Classes:** your classes are trained under the shared catalogue's classes they match (Admin › AI › **Sharing**). A class you added and matched to none is trained under its own name, for your own models only.

## Related
- [Your models (Admin › AI › Your models)](help:ai-your-models)
- [The checker: learning from corrections](help:ai-checker)
- [Shared training and the catalogue](help:ai-sharing)
