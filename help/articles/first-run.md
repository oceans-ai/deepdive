---
id: first-run
title: The first run
summary: Set up a new installation: the setup code, the installation check, then your account and your organisation.
area: install
screens:
  - /setup
industries: all
keywords: first run, setup, setup code, SETUP_CODE, installation check, operator, first administrator, new installation, test email
public: true
order: 40
---
## What this screen is for
**Set up deepdive** turns a freshly installed copy into a working one. Whoever installed it proves it with the setup code and becomes the installation's first operator; for a company's own installation, also its organisation's first administrator.

## What you can do here
The page has five steps: **Setup code**, **Check**, **Email**, **This installation**, **You and your organisation**.

1. **Setup code:** enter the code the installer printed (`./deepdive setup-code` prints it again), and **Your email** › **Next**.
2. **Check:** the installation check runs (see below). Fix anything marked red, then **Check again**. Send a test email to yourself with **Send test email**. **Next** is available once nothing is red.
3. **Email:** your organisation's email provider, for every email deepdive sends. Choose it, give its user name, password or key and the address to send as, **Send a test**, then **Save** ([Email providers](help:email-provider)). It shows what is in use already: the provider given to the installer, or that emails are kept on this machine. **Next** goes on without changing it; you can set it later on **Operator › Email**.
4. **This installation:**
   - **Support contact:** who people contact for help with their account, shown in everyone's help menu. It starts as your email; give a service desk's **Email**, **Name** and **Web page** if you have one. Each organisation can set its own later ([Organisation settings](help:admin-organisation)), and its people then see that one.
   - **Licence (optional):** paste the licence Oceans.ai sent you for Professional or Enterprise, and tick that you accept its **licence terms**; without one the installation runs Community, the free edition ([Editions](help:editions)). You can add it later on **Operator › Installation**.
   - **Terms:** tick that you accept Oceans.ai's **Community terms for operators** and have read its **privacy notice** (the links show them). Your own terms of use and privacy notice for your users come after setup, on **Operator › Terms and privacy** ([Terms and privacy](help:operator-legal)): until you publish them, people use the installation without accepting any terms.
   - **Keep informed (optional):** news of new versions and security updates; sends your email and the installation's id to Oceans.ai.
   - **Samples to explore:** tick **Add made-up sample organisations** to get one for each industry you choose next: a refinery for Oil & gas, a solar block and a wind turbine for Renewables ([The sample organisations](help:sample-organisation)).
   - **Optional parts:** which run (the AI detector and trainer, the language model, photogrammetry). Add or remove them on the server with `./deepdive parts` ([Running your installation](help:install-running)).
5. **You and your organisation:** **Your name**, then what this installation is for:
   - **For one organisation: mine (I'll also be its administrator):** give the **Organisation's name**, whether **It owns the assets** or **It inspects assets for others**, and **Its industries**: tick one or more industry packs (Solar, Wind, Offshore, Oil & gas and process, Generic). The first ticked is its main one. **Set up** waits for at least one; change them later on [Industry packs](help:admin-industry-packs).
   - **For several organisations (a hosted service):** you are its operator only, and set organisations up afterwards on the Operator page.

   **Set up** takes you to the sign-in page to finish your account: accept the terms of use, choose a password and give your name. You then land in deepdive: on Home (one organisation) or on the Operator page (several).

## The installation check
Each line is green (working), amber (needs a look) or red (needs fixing), with what to do:

| Check | What it looks at |
|---|---|
| **Database** | Postgres answers (`DATABASE_URL`) |
| **Sign-in (Keycloak)** | The API can reach Keycloak and manage accounts (the `KEYCLOAK_*` settings) |
| **Terms and privacy** | Who is responsible for personal data here is named, and the terms of use and privacy notice are published (amber until then: Operator › Terms and privacy) |
| **Sealed records** | Every sealed inspection still matches its seal: its data and its seal record unchanged, its signature good, its chain whole (red names the one that differs) |
| **Audit log** | The audit log's entries chained and unchanged (red names the first entry that breaks the chain) |
| **Sign-in emails** | Keycloak has a mail server, so people can reset a forgotten password (amber if not) |
| **Mail server** | The one in use: your provider, or amber while emails are kept on this machine (the outbox) |
| **File storage** | A file can be written, read and removed (the `S3_*` settings) |
| **App address** | `APP_URL`, where links in emails go: amber while it is empty or on `localhost` |
| **Background processing** | A work runner (the jobs worker) is running, and the limits suit its machine |
| **Report service**, **Thermal service**, **Plant layout service**, **3D model tiler**, **Documents service** | Each optional service answers at its address; amber if it doesn't, or isn't set |
| **AI detector**, **AI trainer**, **Language model**, **Photogrammetry** | The optional parts: running, or grey when not part of this installation (never a problem) |
| **Email** | The test email you send: the mail server accepted it, or why not |

Red lines stop the first run; amber ones don't, and you can fix them later from **Operator › Installation**.

## The first time
On a new installation the page opens at **Setup code**. Once the installation has an operator, the page says **deepdive is set up** with **Sign in**: the first run works only once.

## Good to know
- The services run inside the installation: nothing is sent to an outside service. One marked amber isn't answering: `./deepdive doctor` and `./deepdive logs <service>` say why.
- A wrong setup code is refused at the check step: go **Back** and enter it again.
- If the email you give already has an account here, you sign in with its password instead of setting up a new one.
- "Sending…" that never ends on the test email means the jobs worker isn't running: it sends every email.
- The installation runs Community until an operator adds a licence on **Operator › Installation** ([Editions](help:editions)).
- After a single-organisation setup you are its administrator and an inspector; the organisation's [guided setup](help:organisation-setup) opens on Home.

## Related
- [Installing deepdive on a Linux server](help:install-linux)
- [Running the installation](help:operator-installation)
- [Organisations on this installation](help:operator-organisations)
