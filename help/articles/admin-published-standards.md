---
id: admin-published-standards
title: Published standards and the declaration
summary: Why published standards (ISO, IEC, DNV, API …) can't be uploaded unless your installation's operators allow it, what you declare when you upload one, and how licensed values are entered.
area: admin
industries: all
keywords: published standard, ISO, IEC, DNV, API, ASTM, EN, copyright, licence, licensed copy, declaration, edition, operator, switch
order: 65
---
## Off unless your operators decide
Uploading published standards to the standards assistant is off on every installation. Publishers' licences differ on whether their standards may be read by AI, so the decision belongs to the organisation running your installation, with its own legal advisers. Until its operators switch it on, **A published standard** is greyed on [Standards documents](help:admin-standards-documents), with the reason.

When they do, each organisation remains responsible for holding a licence that allows each standard it uploads to be read by AI. deepdive doesn't check licences.

## What you declare
Before a file is accepted, the uploader ticks a declaration. Its words depend on the kind of document:

| Kind | You declare |
|---|---|
| **Our own procedure** | It is your organisation's own document, and you may upload it and have it read by the platform's AI within your organisation |
| **A client's specification** | Your {{client}} allows you to upload it and have it read the same way |
| **A published standard** | Your organisation holds a licensed copy of this edition, and the licence allows it to be uploaded to and read by an AI system within your organisation. You also give the publisher and the edition you hold |

The server records the words you ticked, who you are and when. The record stays even after the document is removed.

## A published standard can't come in as something else
A document uploaded as your own procedure or a {{client}}'s specification is checked as it is read. A publisher's copyright line or reproduction notice, a licence watermark, or a standard's number in the header or footer of every page is enough: the file and everything read from it are deleted at once, and the document shows **Refused: a published standard** with the signs found. Citing standards in your text, or naming one on your cover, is not enough to refuse it.

## Values of licensed standards, without uploading them
You don't need to upload a standard to use its values. Enter them yourself from your licensed copy:
- **PV thermography:** in a profile's thermal settings, start from the standard's template, enter its values, give **The edition you hold** and tick that your organisation holds a licensed copy. Until then, data sets can't be scanned with it.
- **Thickness assessment:** on [Measurement limits](help:admin-measurement-limits), check the draft rules against your copies, name the codes and editions in the basis, and confirm them.

Reports then say where the values came from, and who declared them when.

## Related
- [Standards documents and the standards assistant](help:admin-standards-documents)
- [Standards values](help:admin-standards-values)
- [Bringing in your own standards](help:admin-own-standards)
