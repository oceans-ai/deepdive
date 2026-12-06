---
id: ai-language-model
title: The self-hosted language model
summary: The language model that runs inside your installation (Apertus or Mistral, chosen by the operator), what it is used for, and connecting your own.
area: ai
industries: all
keywords: language model, LLM, Apertus, Mistral, Ministral, self-hosted, vLLM, GPU, standards assistant, chat, OpenAI-compatible, Hugging Face
order: 90
---
## What it is
deepdive runs its own language model inside the installation, on the installation's GPU. Nothing you give it is sent to the model's maker or any outside service. One model serves every organisation on the installation.

## What it is used for
Today the language model is used by the **standards assistant** (Admin › **Standards documents**): it reads your procedures and clients' specifications, uploaded there, and drafts defect classes, measurements, a report template and values as a proposal that people review and approve. It doesn't change anything by itself, and every draft says which model wrote it.

## Who chooses the model
The installation's operators choose it on the **Operator page › Language model**. The default is **Apertus 8B Instruct** (Swiss AI Initiative, Switzerland). The list also has larger and smaller Apertus models and Mistral AI's models (France), all open weights under Apache-2.0:

- {needs: operator} **Choose a model:** **Use** on its row. Only the chosen model is downloaded, once, from its maker's own repository; the current model keeps answering while it downloads, then stops while the new one loads. The task list shows how far it is.
- **See whether it fits:** each row shows the GPU memory it needs; one that doesn't fit the machine's GPU can't be chosen.
- **Models that read images** are marked; models **gated** by their maker need a Hugging Face token set on the server by the operator.

## Your organisation's own model
An organisation can use another model instead: Admin › AI › **Engines** › **Add an engine** with **Kind** set to **Language model**, its **Address** and **Model** name ([AI engines](help:ai-engines)). Any service with the OpenAI-compatible chat API works, self-hosted or hosted. When one is switched on, the standards assistant uses it for your organisation.

## The first time
On a new installation Admin › AI › **Engines** shows **Self-hosted language model** as built in, with its status. If it says **not set up**, or the Operator page says no language model service is running, the installation has no GPU service for it yet: ask your operator. The default model needs a GPU with about 16 GB of memory; on a smaller one the operator can choose a smaller model.

## Good to know
- Apertus publishes its training data and recipe; Mistral AI doesn't publish its training data. Both are listed under Admin › AI › Engines › **Where the models come from**.
- Only operators can change the installation's model; organisations can only add their own engine.

## Related
- [Where the AI models come from](help:ai-sovereignty)
- [AI engines](help:ai-engines)
