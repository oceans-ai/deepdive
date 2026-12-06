---
id: operator-email
title: Email
summary: The Operator page's Email tab: the mail server every email goes through, tested and changed at any time.
area: operator
screens:
  - /operator#email
industries: all
keywords: operator, email, mail server, smtp, provider, test email, sender, from address, password reset emails, outbox
public: false
order: 15
---
## What this screen is for
The mail server every email of this installation goes through: invitations, alerts, reports, daily reports, password resets and account set-up. Change it here at any time; it takes effect at once, without a restart.

## What you can do here
- **See what's in use:** the line at the top names the provider, the server and the sending address. It also says whether it was set here or by the installer, or that emails are kept on the machine (the outbox).
- {needs: operator} **Set your provider:** choose **Your email provider**. Its **Server**, **Port** and **Encryption** fill in, with what to have ready. Then enter the **User name**, **Password or key**, the address to **Send as** and the **Sender's name**. See [Email providers](help:email-provider) for where to find each one.
- {needs: operator} **Send a test:** type an address under **Send a test to** and choose **Send a test**. It goes at once through the settings on the screen, saved or not. A failed test says why in plain words, with the server's own reply.
- {needs: operator} **Save:** every email goes through it from then on, sign-in's emails too.
- {needs: operator} **Go back to the installer's settings:** **Use the installer's settings again** removes the one set here.

## The first time
The tab shows the mail server given when deepdive was installed. With none given, it says emails are kept on this machine: nothing is delivered until you set one.

## Good to know
- The password or key is kept sealed and never shown again. Leave the field empty to keep it; it must be typed again when the server or user name changes.
- Sign-in's emails (password resets, account set-up) are set to the same server when you save, and again whenever deepdive starts.
- The installation check on **Installation** shows the mail server in use, and amber while emails stay on the machine.
- One mail server serves the whole installation. Organisations sending from their own server is planned for later.

## Related
- [Email providers](help:email-provider)
- [Running the installation](help:operator-installation)
