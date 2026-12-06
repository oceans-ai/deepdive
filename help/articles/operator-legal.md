---
id: operator-legal
title: Terms and privacy
summary: Who is responsible for the personal data this installation holds, and your own terms of use and privacy notice that everyone reads and accepts.
area: operator
screens:
  - /operator#legal
industries: all
keywords: operator, terms of use, privacy notice, privacy policy, GDPR, controller, data protection officer, DPO, legal, consent, accept terms
public: false
order: 15
---
## What this screen is for
**Terms and privacy** says who is responsible for the personal data this installation holds (the controller), and holds the **terms of use** everyone who signs in accepts and the **privacy notice** everyone can read. Whoever runs an installation is its controller, so these are yours to write: deepdive offers no texts of its own.

## What you can do here
- {needs: operator} **Say who is responsible:** **Name**, **Privacy contact (email)**, **Address**, and if you have them a **Data protection officer**, your **Data protection authority**, the **Service providers who help run it**, any **Transfers outside your country**, and for the terms **Liability** and **Governing law**.
- {needs: operator} **Write or paste the texts:** each text on the left (plain text or Markdown: `##` headings, `-` lists, `**bold**`), as people will read it on the right. Use the texts your legal adviser prepared or reviewed. Marks such as `{{controller.name}}`, `{{controller.email}}` or `{{retention.mailDays}}` are filled in from your details and this installation's settings, if you use them.
- {needs: operator} **Save** keeps your drafts; **Save and publish both** publishes them as new versions.

## The first time
Nothing is published. The Operator page shows a red warning: people use the installation without accepting any terms, and are told nothing about how their personal data is handled, at your risk as its operator. The installation check says the same. Give your details, add your texts, then publish.

## Good to know
- People accept the terms at their first sign-in, and again at their next visit after you publish a new version. Until they have, deepdive lets them do nothing else (only read the terms and the privacy notice, and accept them or sign out). Each acceptance is kept: the versions, when, and in the audit log.
- Anyone can read them without signing in, at `/terms` and `/privacy`; the sign-in page links both.
- Separately, you (the operator) accept Oceans.ai's **Community terms for operators** at setup, and read its privacy notice: they cover Oceans.ai's services around deepdive and what you are responsible for. An installation set up before them asks on the Operator page. They don't add conditions to deepdive's open-source licence (AGPL).

## Related
- [Running the installation](help:operator-installation)
- [The first run](help:first-run)
