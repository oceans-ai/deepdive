---
id: ai-engines
title: AI engines (Admin › AI › Engines)
summary: The engines that propose findings and answer in language, your own engines with sealed keys, and where each model comes from.
area: ai
screens:
  - /dashboard/admin/ai#engines
industries: all
keywords: engine, detector, classifier, language model, LLM, own engine, external engine, API key, bearer, OpenAI-compatible, vLLM, Ollama, endpoint, provenance
order: 30
---
## What this screen is for
Admin › AI › **Engines** lists the AI engines your organisation can use: the installation's built-in ones and any your administrators add. Below it, **Where the models come from** says who made each built-in model, its licence and what it was trained on.

## What you can do here
- **See the built-in engines:** each row marked **built in**, with **this installation** as where it runs and its status (**available**, or **not set up** when the operator hasn't started it):
  - **Open-vocabulary detector (first look)**: finds your classes by name, no training (Review › Run AI › First look).
  - **Your trained models (the one in use for each kind)**: your own models, once one is in use (Review › Run AI › Your model).
  - **Self-hosted language model**: the one your operator chose (used by the standards assistant).
- {needs: settings} **Add your own engine:** **Add an engine** › **Name**, **Kind** (**Detector**, **Classifier** or **Language model**), **Address**, for a language model its **Model** name, the **Key** (**None**, **Bearer token** or **In a header** with the **Header** name) and **On** › **Save**.
- {needs: settings} **See that it answers:** **Check**. The status says **reached** (with the time and, for a language model, how many models it serves) or **not reached** with why.
- {needs: settings} **Change or turn it off:** **Change** › untick **On** › **Save**. Leave the key empty to keep it; type a new one to replace it.
- {needs: settings} **Remove it:** **Remove**.
- **See where the models come from:** the table under **Where the models come from**; each model's name links to its maker's page.

## The first time
On a new platform the table holds the three built-in engines only. Their status shows whether your operator has started the AI detector and the language model. You don't need to add anything to start: Review › **Run AI** uses the built-in ones.

## Your own engines
- **Language model:** any service with the OpenAI-compatible chat API (`/models`, `/chat/completions`): a self-hosted server (vLLM, Ollama, LM Studio) or a hosted one. When your organisation has one switched on, the standards assistant uses it instead of the installation's.
- **Detector:** a service that follows deepdive's detector contract: it receives the images and your classes, and calls back with the defects it found, their classes and outlines (docs/AI.md in the repository). Its findings carry its name like any AI proposal and go through the same review. Run it from Review › **Run AI** (its name: this image, this data set, all images).
- **Classifier:** a service that follows deepdive's classifier contract (docs/AI.md): it receives each candidate's image link and outline and answers how likely it is real (0 to 1), and may suggest a class. Run it from Review › **Run AI** (its name: this data set's candidates, all candidates); its scores show on the candidates as the checker's do.
- **Keys** are sealed when saved and never shown again; the table shows only their last characters.
- **Addresses** must be http or https, with no user name or password in them. Private and local network addresses are refused unless the installation's operator allows them (an on-premises installation whose engines run inside its own network).

## Good to know
- Images and findings go to your own engine only when someone runs it; the built-in engines never send anything outside the installation.
- A model the installation runs that isn't on deepdive's record shows **not on the record**: check its licence and origin with your operator.

## Related
- [Where the AI models come from](help:ai-sovereignty)
- [The self-hosted language model](help:ai-language-model)
- [Running AI on an inspection](help:ai-run)
