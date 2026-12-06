---
id: operator-published-standards
title: Published standards in the standards assistant
summary: Whether organisations here may upload published standards (ISO, IEC, DNV, API, EN …) to the standards assistant.
area: operator
screens:
  - /operator#published-standards
industries: all
keywords: operator, published standards, ISO, IEC, DNV, API, EN, copyright, licence, standards assistant, legal, AI reading standards
public: false
order: 70
---
## What this screen is for
The **Published standards** tab decides whether organisations on this installation may upload published standards (ISO, IEC, DNV, API, EN and others) to the standards assistant. Their own procedures and their clients' specifications can always be uploaded. Publishers' licences differ on whether a standard may be read by AI, so this is off until the organisation running the installation decides otherwise.

## What you can do here
- {needs: operator} **Switch it on:** **Switch on…**, then **Your name**, **Your role**, **Organisation running this installation**, tick each statement shown › **Accept and switch on**. Who accepted, and when, is recorded and shown.
- {needs: operator} **Switch it off:** **Switch off**, with **Why (optional)** › **Switch off**.
- {needs: operator} **See who changed it:** **History** lists each change with who, when and why.

## The first time
It is **Off**, with the advice **Leave this off** unless your organisation has reviewed with its own legal advisers whether published standards may be uploaded here and read by AI.

## Good to know
- Even when it is on, each organisation declares, for every standard it uploads, that its licence allows this.
- If the statements change after it was switched on, it goes off until they are accepted again.
- The server can keep it off whatever is chosen here (`STANDARDS_ASSISTANT_PUBLISHED=off`); the tab then says so.

## Related
- [Running the installation](help:operator-installation)
- [The language model](help:operator-language-model)
