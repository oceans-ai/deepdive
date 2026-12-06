---
id: ai-sharing
title: Shared training and the catalogue (Admin › AI › Sharing)
summary: Whether your reviewed findings may help train a shared base model (off unless you turn it on), and how your classes match the shared catalogue.
area: ai
screens:
  - /dashboard/admin/ai#sharing
industries: all
keywords: sharing, shared training, consent, opt in, shared base model, catalogue, mapping, classes, severity levels, pooled
order: 80
---
## What this screen is for
Admin › AI › **Sharing** holds two settings:
- **Shared training:** whether your organisation's reviewed findings may also help train a shared base model, learnt from every organisation that agreed. It is **off** unless an administrator turns it on. Turning it on accepts Oceans.ai's **shared training terms** for your organisation (the link beside it shows them; the version accepted is kept). The switch only records that your organisation is willing to share: nothing is sent. Any collection happens only after a formal contract between your organisation and Oceans.ai.
- **Your classes in the shared catalogue:** how each defect class of your profiles matches the catalogue, the classes deepdive's AI is trained and compared on (the library profiles' classes).

## What you can do here
- {needs: settings} **Agree to shared training:** tick **Let our reviewed findings help train the shared base model**. The page says when it was last changed; each change is kept with who and when.
- {needs: settings} **Withdraw:** untick it. Your findings are left out of the next shared version; a version already released keeps what it learnt.
- {needs: settings} **Match a class you added:** choose its catalogue class in **In the catalogue**, or **— none (own models only)**.
- **See how severity levels match:** under each profile, **Levels** lists each level, its label and the condition it maps to (none, minor, moderate, severe).

## The first time
Shared training is off. Each profile you adopted is listed with its classes; a class kept from the library shows its catalogue class with **(the library's)**, and the profile says **all matched**. A class you added to a profile shows **— none** until you choose: the profile's heading counts them as **not matched**.

## Good to know
- **Off:** your findings train only your own models.
- **On:** only reviewed findings whose class and severity level match the catalogue can be pooled, by kind of {{asset}} and capture. Your own models are trained the same way either way.
- Each training set records whether shared training was agreed when it was made (**agreed when made** or **own models only** in Admin › AI › **Your models**).
- A class matched to none is still learnt by your own models, under its own name; it is never pooled into shared training. Match it to a catalogue class if it is really the same defect, so it can count towards shared training too.

## Related
- [Training your own models](help:ai-training)
- [Where the AI models come from](help:ai-sovereignty)
