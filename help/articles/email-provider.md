---
id: email-provider
title: Email providers
summary: What to have ready for Microsoft 365, Google, Amazon SES, SendGrid, Mailgun, Brevo or your own mail server, and how to keep deepdive's emails out of spam.
area: install
industries: all
keywords: email, mail server, smtp, provider, microsoft 365, office 365, exchange online, outlook, google workspace, gmail, app password, amazon ses, sendgrid, mailgun, brevo, sendinblue, starttls, tls, port 587, port 465, spf, dkim, dmarc, spam, test email
public: true
order: 35
---
## What it is for
deepdive sends its emails through your own email provider: invitations, alerts, reports, daily reports, password resets and account set-up. One mail server serves the whole installation, sign-in's emails included. Set it during the install, on the first run's **Email** step, or any time on **Operator › Email** ([Email](help:operator-email)).

## What you set
- **Your email provider:** choosing one fills in its server, port and encryption.
- **User name** and **Password or key:** the account deepdive signs in with.
- **Send as:** the address emails come from. It must be one the account may send as.
- **Sender's name:** what people see as the sender, e.g. "deepdive" or "Acme Inspections".

Then **Send a test**: it goes at once and shows the server's own answer if it fails. **Save** when it arrives.

## Microsoft 365 (Exchange Online)
- Server `smtp.office365.com`, port 587, STARTTLS.
- **User name:** the mailbox's address, e.g. a shared `deepdive@yourcompany.com` with a licence, or a user's.
- **Password:** its password, or an app password when the account uses multi-factor.
- An administrator must switch **Authenticated SMTP** on for that mailbox: Microsoft 365 admin centre › Users › the user › Mail › Manage email apps. Many tenants have it off.
- Microsoft is phasing out password sign-in for sending. Signing in with Microsoft (OAuth) is coming to deepdive; until then, a mail service below, or your own relay, is the lasting choice.

## Google Workspace or Gmail
- Server `smtp.gmail.com`, port 587, STARTTLS.
- **User name:** the Google account's address.
- **Password:** an **app password**, not the account's own. Google account › Security › 2-Step Verification (it must be on) › App passwords.
- Google Workspace administrators can use the SMTP relay service instead (`smtp-relay.gmail.com`), chosen as **Your own mail server**.

## Amazon SES
- Server `email-smtp.<region>.amazonaws.com` (e.g. `email-smtp.eu-west-1.amazonaws.com`), port 587, STARTTLS.
- **User name and password:** SES › SMTP settings › Create SMTP credentials. They are not your AWS access keys.
- The **Send as** address, or its domain, must be verified in SES. A new SES account sends only to verified addresses until it leaves the sandbox.

## SendGrid
- Server `smtp.sendgrid.net`, port 587, STARTTLS.
- **User name:** `apikey`, exactly (filled in for you).
- **Password:** an API key with Mail Send.
- The sender must be a verified sender or on an authenticated domain.

## Mailgun
- Server `smtp.mailgun.org` (`smtp.eu.mailgun.org` for a domain in Mailgun's EU region), port 587, STARTTLS.
- **User name and password:** the domain's SMTP credentials (Mailgun › Sending › Domain settings › SMTP credentials).

## Brevo
- Server `smtp-relay.brevo.com`, port 587, STARTTLS.
- **User name:** the SMTP login (Brevo › SMTP & API › SMTP).
- **Password:** an SMTP key.
- The sender must be a verified sender or domain.

## Your own mail server
Ask your IT team for its address, port and encryption:
- **STARTTLS** (usually port 587) for most servers;
- **TLS** (usually port 465);
- **None** only for a relay on your own network that accepts mail from the server without encryption.

Leave the user name empty if the relay accepts deepdive's server by its address.

## When the test fails
- **The server refused the user name or password:** check both. For Microsoft, check that Authenticated SMTP is on; for Google, use an app password.
- **Couldn't reach the server:** check the address, and that the network lets the server out on that port. Many cloud providers block port 25; use 587. Port 587 wants STARTTLS, port 465 wants TLS.
- **Won't send as this address:** use an address the account may send as, or verify it with the provider.

## Keeping emails out of spam
Ask whoever runs your domain's DNS to publish the records your provider gives you:
- **SPF:** which servers may send for the domain.
- **DKIM:** signs each email.
- **DMARC:** what receivers do with emails that fail.

Each provider has a page with its exact records. Without them, invitations and alerts often land in spam.

## Good to know
- The password or key is kept sealed and never shown again: **Password or key** says it is set and its last characters. Leave it empty to keep it; it must be typed again for another server or user name.
- **None yet** during the install keeps emails on the server in the outbox (`http://127.0.0.1:8026` on the server) until a provider is set. Nothing is delivered meanwhile.

## Related
- [Email](help:operator-email)
- [The first run](help:first-run)
- [Installing deepdive on a Linux server](help:install-linux)
