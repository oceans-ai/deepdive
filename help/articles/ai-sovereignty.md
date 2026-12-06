---
id: ai-sovereignty
title: Where the AI models come from
summary: Every built-in model runs inside your installation, offline, with open, commercially usable licences, and each one is on the record.
area: ai
industries: all
keywords: sovereignty, provenance, origin, licence, Apache-2.0, offline, on-premises, data protection, European, OWLv2, Segment Anything, RF-DETR, DINOv2, Apertus, Mistral
order: 95
---
## What deepdive promises
- **Runs inside the installation, offline.** Every built-in model's weights are kept on the installation's own machine. Images, findings and text are never sent to a model's maker.
- **Weights from the maker.** Each model is downloaded from its maker's own repository, never a third party's copy.
- **Open, commercial-use licences.** Every built-in model is Apache-2.0. Research-only weights are never used.
- **No models of Chinese origin.**
- **Your models are yours.** They are trained inside the installation, on your organisation's reviewed findings only.
- **Every finding says where it came from:** the engine, model, version and confidence, in Review's finding panel.

## The models on the record
Admin › AI › **Engines** › **Where the models come from** lists each with what it does, its maker and country, its licence and what it was trained on:

| Does | Model | Made by |
|---|---|---|
| First look: defects named in words | OWLv2 base | Google, US |
| First look: each defect's outline | Segment Anything (ViT-base) | Meta, US |
| Starting point of your trained models | RF-DETR medium, on a DINOv2 backbone | Roboflow, US; Meta, US |
| The checker's view of each crop | DINOv2 small | Meta, US |
| Language model | Apertus by default, or a Mistral model, as the operator chose | Swiss AI Initiative, Switzerland; or Mistral AI, France |

A model the installation runs that isn't on the record shows **not on the record**: check its licence and origin with your operator.

## The first time
Nothing to set up: the table fills from what the installation runs. Read it before you use the AI on a client's data, to answer their questions about where it runs and who made it.

## Good to know
- The European options today are the language models: Apertus (it also publishes its training data and recipe) and Mistral. The vision models are from US makers under Apache-2.0, running offline inside your installation.
- Your own engines (Admin › AI › **Engines**) are outside this promise: images go to the address you give when someone runs them.

## Related
- [AI engines](help:ai-engines)
- [The self-hosted language model](help:ai-language-model)
- [What AI does in deepdive](help:ai-overview)
