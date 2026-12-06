---
id: ai-overview
title: What AI does in deepdive, and what it doesn't
summary: AI proposes findings for people to confirm, learns from their corrections, and says how good it is on your own checked images.
area: ai
industries: all
keywords: AI, artificial intelligence, machine learning, proposals, automatic detection, levels, learning, assisting, not measured, for training, clients
order: 10
---
## In one sentence
AI in deepdive **proposes**; people **decide**. Every finding an AI makes waits for a person to confirm or correct it, and every decision is kept so the AI can learn from it.

## What the AI does
- **Proposes findings** on images: a box and outline, a defect class and a confidence. You start it from Review › **Run AI**, or an administrator lets it look at new photos by itself.
- **Learns from your reviewers.** Each **Correct**, **Wrong** (with why), change of class, outline or severity is kept. From these deepdive adjusts the built-in AI, learns a **checker**, and trains **your own models**.
- **Checks candidates.** Your checker says, for each candidate a scan or the AI found, how likely it is to be real.
- **Watches defects over time.** A defect linked across visits raises an alert when it gets worse faster than is usual on its {{asset}}, and your own **methods** raise alerts on what matters to you.
- **Says where it came from.** Each AI finding names the engine, model, version and confidence ("Proposed by … · 72 % sure").

## What it doesn't do
- **It doesn't decide.** An AI proposal no one accepted is never counted in reports, exports, maps, {{asset}} summaries or condition, whatever the AI's level.
- **It isn't shown to clients as fact.** {{Clients}} see only findings people stood behind: by default only findings a second person **Checked** (Admin › Organisation › What clients see). They never see AI levels or the AI's alerts.
- **It doesn't come ready-trained on your defects.** A new platform has no models of yours. The built-in **first look** looks for your classes by name, with no training; it is a crude start and on some data finds almost nothing (see [Running AI on an inspection](help:ai-run)). Real accuracy comes from models trained on your own reviewed findings.
- **It doesn't send your data away.** Every built-in model runs inside the installation, offline ([Where the AI models come from](help:ai-sovereignty)).

## How good it is: the levels
Each **family** (an industry pack and a capture, such as Wind, visual or Solar, thermal) has a level, measured on images a second person checked:

| Level | When | What it means for you |
|---|---|---|
| **Not measured** | no test set yet, fewer checked images than your bar asks, or measured with another engine than the one in use | treat its proposals as for training; check some photos so it can be measured |
| **Learning** | measured, below your bar | runs only when someone starts it (unless running on upload is on); its proposals carry a **For training** mark in Review |
| **Assisting** | measured, at or above your bar | proposals are shown as usual, still waiting for your review |

Two scores make the level: **found**, the share of the defects people outlined that an AI proposal of the same class covers, and **right**, the share of its proposals that cover a real defect. The bar starts at found 50 %, right 50 %, on at least 20 checked images; administrators change it in Admin › AI › **Your models** › **Levels**.

Review › **Run AI** says each capture's level at the top of the menu ("Visual AI: Learning · found 40 % of the defects on 25 checked images …").

## The first time
On a new platform every family is **Not measured** and there are no models of yours. The first steps:
1. Choose your industry packs and adopt profiles, so your inspections have defect classes the AI can look for.
2. In Review, run the **first look** or mark findings by hand, and decide on each proposal (**Correct** or **Wrong**).
3. Mark images **Reviewed** when every defect on them is marked, and have a second person set some to **Checked**: these become the test set the AI is measured on.
4. Once enough is reviewed, train a model (Admin › AI › **Your models**).

## For your industry
:::industry wind
Wind: zero-shot detection doesn't tell a blade defect from a blade; on blades the first look mostly boxes whole tips or tower sections. Wind needs models trained on your reviewers' corrections.
:::
:::industry solar
Solar: the PV thermography scan finds thermal candidates on modules without AI training; the AI and the checker sort them. Visual solar defects (soiling, breakage, delamination) are not found by the first look: they need your checker or a trained model.
:::
:::industry offshore process
Offshore, oil & gas and process: the first look has no phrases tuned for your classes yet; it looks for each class (corrosion, coating breakdown …) by its name, cautiously. Expect few proposals until you train a model on your own reviewed findings.
:::

## Related
- [Running AI on an inspection](help:ai-run)
- [Training your own models](help:ai-training)
- [The checker: learning from corrections](help:ai-checker)
- [Admin › AI › Your models](help:ai-your-models)
