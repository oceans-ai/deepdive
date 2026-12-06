---
id: operator-language-model
title: The language model
summary: Choose the self-hosted language model every organisation's language features use.
area: operator
screens:
  - /operator#llm
industries: all
keywords: operator, language model, LLM, Apertus, Mistral, Ministral, GPU, download, Hugging Face, HF_TOKEN, standards assistant, self-hosted
public: false
order: 40
---
## What this screen is for
The **Language model** tab chooses the model, running on this installation, that the standards assistant and other language features use for every organisation here. Only the model you choose is downloaded, to this machine, from its maker's own repository.

## What you can do here
- {needs: operator} **See what's in use:** the model's name, whether it is the default, set on the server (`LLM_MODEL`) or chosen here, and its state.
- {needs: operator} **Compare the models:** each row shows its maker, country and licence, its download size (**here** if already downloaded), and two GPU sizes:
  - **On its own:** the GPU memory the model needs by itself.
  - **Recommended:** what is recommended so it runs beside the first-look detector and photogrammetry (and, from Professional, training) without anything taking turns: the model plus about 8 GB (Community) or 16 GB (Professional and Enterprise).

  Green: it fits this machine's GPU with everything running. Amber: it fits only on its own. Red: too big. Icons mark a model that reads images, one run through deepdive's own checks, and one gated by its maker.
- {needs: operator} **Switch model:** **Use** on its row, then confirm. The current model keeps answering while the new one downloads, then stops while the new one loads. On Community and Professional a model too big for the GPU can't be chosen; on Enterprise any model can (the sizes are guidance, the installation set up for it).
- {needs: operator} **A model that fits only on its own:** you're asked to confirm. The first-look detector, photogrammetry (and training) then use the processor: they keep working, more slowly. With a model that fits with everything running, deepdive gives it only its share of the GPU, so the others fit beside it.

## The first time
**Apertus 8B Instruct** is the default. The heading shows this machine's GPU, as the installer found it (or **No GPU found on this machine**: a model can't run here, but your organisations can connect one they run elsewhere on **Admin › AI › engines**).

## Good to know
- The models offered are Apertus (Swiss AI Initiative, Switzerland) and Mistral (Mistral AI, France), all under the Apache 2.0 licence.
- A gated model needs `HF_TOKEN` on the server: a Hugging Face account that accepted the model's terms.
- Apertus 1.5 models run in a separate service, `llm-apertus15`; the row says when it is needed. On the server it is an optional part of its own: `./deepdive parts ai,llm,llm-apertus15` (with your other parts).
- Organisations can still connect their own model in Admin › AI.

## Related
- [Running the installation](help:operator-installation)
