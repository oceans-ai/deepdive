---
id: operator-installation
title: Running the installation
summary: The Operator page: the installation's edition and check, support from Oceans.ai, who runs this copy, and the support contact everyone sees.
area: operator
screens:
  - /operator#installation
industries: all
keywords: operator, installation, edition, installation check, test email, support contact, hosting, who runs this copy, co-branded reports, buy support, request support, support request, oceans.ai, sales, on-site, out of hours, training pilot
public: false
order: 10
---
## What this screen is for
**This installation** is the page of the people who run this copy of deepdive, its operators. They set it up and set organisations up; they don't see any organisation's data unless they are also its members. The **Installation** tab holds the installation's edition, its check, who runs it and the support contact.

Operators reach it from the **Operator** link in the top bar (or the menu › **Operator**); nobody else sees the link, and the page says **Only this installation's operators see this page** to anyone else. **Open deepdive** goes back to the app.

## What you can do here
- {needs: operator} **Add the licence:** **Licence**: paste the licence Oceans.ai sent you › tick that you accept the **licence terms** (with the access terms for the official images; the link shows them) › **Add**. The installation runs its edition (Professional or Enterprise) from then on, and the card shows who it is for and until when. **Replace** puts a new one in its place; **Remove the licence** goes back to Community. To upgrade or renew, contact Oceans.ai with the installation's id shown there ([Editions](help:editions)).
- {needs: operator} **Try Professional:** there's no self-serve trial. Ask Oceans.ai for a trial licence, giving the installation's id the card shows; add it as above (the card shows it as a trial, with its end date). When it ends, the installation goes back to Community and keeps all its data.
- {needs: operator} **Ask Oceans.ai for support:** on Community, **Buy support from Oceans.ai** › **Buy support**; on Professional, **Request additional support from Oceans.ai** › **Request support**. Tick what you need (a support plan, setting up, moving data, the AI training pilot, importing old reports; on Professional also out-of-hours, on-site, extra hours, custom imports), write a note, check your contact details, and open **What is sent to Oceans.ai** to see exactly what goes: your request and contact, and this installation's id, version, edition and licence, never your organisations' data. **Send**: Oceans.ai answers by email, a copy comes to you, and **Your requests** lists it. If this server can't reach Oceans.ai, **Email it to support@oceansai.tech** or **Copy the request** instead. On Enterprise, support comes with your agreement: contact your named Oceans.ai contact.
- {needs: operator} **Finish an upgrade:** when the licence is for Professional or Enterprise but the installation still runs the Community images, the card says **One step left** with the command to run on the server, `./deepdive upgrade` (**Copy** copies it). It downloads the edition's images with the licence and restarts.
- {needs: operator} **Check the installation:** the same check as on the first run, with what to fix for each line ([The first run](help:first-run#the-installation-check)). **Check again** after a fix.
- {needs: operator} **Test email:** an address › **Send test email**; it goes the way every email goes (through the jobs worker) and says whether the mail server took it. The mail server itself is set on [Email](help:operator-email).
- {needs: operator} **Say who runs this copy:** **Who runs this copy**: **A service provider, for its clients** (reports for clients with a brand kit are co-branded, each template placing the provider's logo) or **The client itself** (reports entirely in the client's brand). It saves when you choose.
- {needs: operator} **Add a sample organisation:** **Sample organisations**, **Add this sample** beside Oil & gas or Renewables, then **Open it**, or **Remove it** ([The sample organisations](help:sample-organisation)).
- {needs: operator} **Choose where maps come from:** **Maps**: **OpenStreetMap** (its public servers; people's browsers fetch map pictures and send address searches there), **Our own** (your tile server and Nominatim) or **Off** (no map pictures, no address search) › **Save**. The privacy notice says which.
- {needs: operator} **Set the support contact:** **Support contact**: **Email**, **Name (optional)**, **Web page (optional)** › **Save**. Everyone sees it in the help menu (**?** › **Support**), except the people of an organisation that set its own on [Organisation settings](help:admin-organisation).

## The first time
Without a licence the edition is **Community**, the free one. The support contact is empty, so people see the first operator's email until you set one. Run the check and fix anything red or amber you need.

## Good to know
- The paid editions' features come in the official deepdive images from Oceans.ai, downloaded with the licence by `./deepdive upgrade`. Until then (or on a build of deepdive's public source) the installation runs Community's features whatever the licence: the licence card says so, and those features' notes say "the official images from Oceans.ai include it". Oceans.ai's download service records each download by day (the licence, this installation, the image and version) and never stores the server's network address: Oceans.ai's privacy notice for deepdive says more.
- The other tabs: [Terms and privacy](help:operator-legal), [Personal data](help:operator-personal-data), [Email](help:operator-email), [Problems](help:operator-problems), [Organisations](help:operator-organisations), [Processing](help:operator-processing), [Language model](help:operator-language-model), [Environmental data](help:operator-environment), [API limits](help:operator-api-limits) and [Published standards](help:operator-published-standards).
- Adding or removing the licence is in the audit log. It also changes the API limits that apply and which features organisations have; when a higher edition stops, nothing is deleted.
- A licence that expired still works for 14 days (the card counts them down), then the installation runs Community until a new one is added.
- The first operator is whoever ran the first run.
- On the server itself, `./deepdive doctor` checks the machine and that every part runs ([Running your installation](help:install-running)).

## Related
- [The first run](help:first-run)
- [Editions](help:editions)
