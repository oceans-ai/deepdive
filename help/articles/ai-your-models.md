---
id: ai-your-models
title: Your models (Admin › AI › Your models)
summary: What the AI learnt from your reviews, its levels, test sets, checkers, training data and your trained models, on one tab.
area: ai
screens:
  - /dashboard/admin/ai#models
industries: all
keywords: your models, training data, training set, test set, checker, levels, bar, run on upload, calibration, learnt from your reviews, AP50, candidate, in use, trial, maintenance outcomes
order: 40
---
## What this screen is for
Admin › AI › **Your models** holds everything the AI learns from your organisation's reviews, from top to bottom: what the built-in AI adjusted, how good each family is, the test sets it is measured on, your checkers, the training data and the models trained on it.

A **family** is an industry pack and a capture: Wind, visual; Solar, thermal; Offshore, visual …

## What you can do here
**Learnt from your reviews**
- **See what the built-in AI adjusted:** per family and class, how many of its proposals were right, its confidence **Floor** (raised where most were wrong) and why; **Learnt to drop** lists background it learnt to ignore (shadows, ground …).
- {needs: settings} **Turn it on or off:** **Adjust the built-in AI from our reviews**.

**Levels**
- **See each family's level:** **Not measured**, **Learning** or **Assisting**, with **Found**, **Right**, what it was measured **On** and the **Engine** (your model, else **First look**).
- {needs: settings} **Set the bar:** **found at least** %, **right at least** %, **on at least** checked images › **Save**.
- {needs: settings} **Let it look at new photos by itself:** tick **Runs on upload** for a family. New photos of that capture are then looked at by the engine in use, at any level.
- {needs: settings} **Measure it now:** **Measure again** (once the family has a test set).

**What maintenance found** (shown once maintenance outcomes are recorded)
- **See how often findings were real on site:** per class, the AI's findings and people's findings that were repaired, replaced, worse, or where nothing was found.

**Test sets**
- {needs: settings} **Make a family's yardstick:** **Make the test set** from the images a second person **Checked** in Review; later **Add them (v2)** to add images checked since.

**Checkers**
- {needs: settings} **Learn a checker:** **Learn a checker** once the family has 10 decisions of each kind (real, and marked wrong as not a defect).
- {needs: settings} **Choose which is used:** **Use it** on a version not in use (it asks to confirm if it scored lower on the test set), or **Retire**.

**Training data**
- {needs: settings} **Learn by itself:** tick it and set **once a family has** n **corrections since its last set** › **Save** (on by default, after 25).
- {needs: settings} **Make a training set now:** **Make a training set** on a family's row.
- {needs: settings} **Train a model:** **Train a model** on a ready set with at least 10 labels in train.
- {needs: settings} **Download a set:** **COCO file**; **Retire** one no longer wanted.

**Your models**
- **Compare:** each version's **Val AP50**, **Test AP50**, precision and recall, and **Against the one in use** (a **lower** chip when it scored lower on the same test images).
- **See how it did beside real runs:** **Trial**, its quiet results against what your reviewers confirmed.
- {needs: settings} **Put one in use:** **Use** (Review's Run AI › Your model then uses it); **Go back to this** on one used before; **Stop using** (Run AI goes back to the first look); **Retire**.

## The first time
On a new platform the families of your industry packs show as **Not measured · No test set yet**. The other sections say **No image checked by a second person yet**, **No decisions on candidates yet**, **No reviewed findings yet: mark images and findings reviewed in Review.** and **No models yet**. Nothing here starts until people review in Review: run the first look or mark findings, decide on each proposal, mark images **Reviewed** and have some **Checked**. Then come back to make the test set.

## Good to know
- Making sets, learning checkers and training models run as background work: follow them in the jobs bar.
- If the page says **The trainer is not set up on this installation**, models and checkers can't be trained: ask your operator.
- AP50 (how well a model finds and outlines defects) is what models are compared on; the levels use the simpler **found** and **right**.
- Everyone on the organisation's staff can look; owners and admins change things.

## Related
- [Training your own models](help:ai-training)
- [The checker: learning from corrections](help:ai-checker)
- [What AI does in deepdive](help:ai-overview)
