---
id: allowed-networks
title: Allowed networks
summary: Accept API calls only from your own networks (offices, VPN, your systems' servers), for your service accounts or for everyone.
area: integrations
screens:
  - /dashboard/admin/security#networks
industries: all
edition: enterprise
keywords: IP allow list, allowed networks, CIDR, IP range, VPN, firewall, ip-not-allowed, lock out, trust proxy
order: 30
---
## What this screen is for
Admin › **Sign-in and security** › **Allowed networks**. Only accept calls from your own networks: your offices, VPN and the servers your systems run on. Calls from anywhere else are refused.

## What you can do here
- **See your address:** **The platform sees you at …**, and whether calls are accepted **From anywhere** or from a list.
- {needs: settings} **Choose who is held:** **Service accounts only** (your scripts and systems; people sign in from anywhere) or **Everyone** (people too).
- {needs: settings} **List the networks:** one a line, an address or a range and a label (`203.0.113.0/24 Head office`, `2001:db8::/48 VPN`). **Add my address** adds the one the platform sees. **Save**.
- {needs: settings} **From anywhere again:** removes the list.

## The first time
Calls are accepted from anywhere. Add your networks (and **Add my address**), choose who is held, then **Save**.

## Good to know
- **Ranges:** IPv4 `/8` to `/32`, IPv6 `/16` to `/128`; up to 100 per list.
- **You can't lock yourself out:** a list for everyone must include the address it is saved from, or it is refused. If your organisation is locked out anyway, the installation's operators can clear its list.
- **Someone in several organisations** is held by each list that applies to them.
- **A refused call** gets 403 `ip-not-allowed`; a person outside the networks sees a banner asking them to connect through your network or VPN.
- **A service account's own networks** (Service accounts › **May do**) apply on every edition. Both lists must allow a call.
- **Behind a proxy:** check that the address the platform sees is your real one, not the proxy's. If not, the installation's operators set which proxies to trust.
- On Community and Professional the card says allowed networks come with Enterprise, and an existing list is kept but not applied.

## Related
- [Service accounts](help:service-accounts)
- [The public API](help:public-api)
