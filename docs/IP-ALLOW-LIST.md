# Allowed networks (integrations plan I1)

Allowed networks set which networks API calls may come from, such as offices, a VPN, or the servers a customer's systems run on. Calls from anywhere else are refused.

| Code | What it does |
|---|---|
| `functions/src/ip-allow.ts` | matching and enforcement |
| `functions/src/api/networks.ts` | the routes |

The app has an **Allowed networks** card in Admin › Sign-in and security, and the Service accounts › **May do** panel. Checked by `dev/smoke/ip_allow_smoke.py`.

## Two kinds of list

| List | Edition | Applies to |
|---|---|---|
| **An organisation's** | Enterprise | its **service accounts** (the default), or **everyone**: its people as well |
| **A service account's own** | every edition | that account only, e.g. a plant gateway that only ever calls from its DMZ address |

**Both must allow a call.** A service account with its own networks is also held by its organisation's list.

**With "everyone":** someone in several organisations is held by each list that applies to them. The strictest wins, as with MFA and session limits (docs/IDENTITY.md).

**Networks are written** as an address (`198.51.100.7`) or a range: IPv4 `/8` to `/32`, or IPv6 `/16` to `/128` (`203.0.113.0/24`, `2001:db8::/48`). Each may have a label, up to 100 per list.

**On other editions**, an organisation's list is kept but not applied. Saving a new one is refused.

## What a refused call sees

```
403 { "code": "ip-not-allowed", "message": "Calls from 198.51.100.9 aren't allowed by Example's allowed networks", "ip": "198.51.100.9" }
```

- Live updates (the WebSocket) are refused the same way.
- In the app, a person outside the allowed networks sees a banner: connect through the organisation's network or VPN.

## Not locking yourself out

- **The card shows the address the platform sees** for you. **Add my address** puts it in the list.
- **A list for everyone must include the address it is saved from**: otherwise it is refused with 409 `would-lock-out`.
- **If an organisation is locked out anyway**, an operator of the installation clears its list:

      PUT /v1/operator/orgs/:orgId/ip-allow  { clear: true }

  Operator pages (`/v1/operator/…`) are not held by organisations' lists. This works even if the operator is a member of the organisation that is locked out.
- **The last resort:** `IP_ALLOW=off` on the API server turns all lists off.

## Behind a proxy: TRUST_PROXY

**The platform must see the caller's real address.** Behind a load balancer or reverse proxy, it sees the proxy's address, so tell it which proxies to trust:

| `TRUST_PROXY` | Meaning |
|---|---|
| (not set) | only proxies on the same machine (loopback) |
| `1` | one hop: the load balancer in front of the API |
| `10.0.0.0/8, 172.16.0.0/12` | the proxies' own networks |

**What the setting changes:**
- **Trusted proxies:** the address is taken from the `X-Forwarded-For` they add.
- **Untrusted:** that header is ignored, so a caller can't claim another address.
- **How to check:** the card's "The platform sees you at …" should show your real address, not the proxy's.

## Routes

    GET /v1/orgs/:orgId/ip-allow                 { ipAllow, yourIp, tier, applied }        administrators, or those who manage access
    PUT /v1/orgs/:orgId/ip-allow                 { mode: service-accounts | everyone, ranges: [{ cidr, label }] } | { clear: true }   administrators
    PUT /v1/operator/orgs/:orgId/ip-allow        { clear: true }                            the installation's operators
    PUT /v1/service-accounts/:id/networks        { ranges: [...] }   ([] : anywhere its organisation allows)   those who manage access
