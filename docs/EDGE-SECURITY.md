# deepdive Edge and IEC 62443: zones, conduits and requirements

This page is for the asset owner's OT security team and integrators. It describes where deepdive Edge sits in a plant's network, which connections it needs, and how its design meets the foundational requirements of IEC 62443-3-3. It is input to the asset owner's own risk assessment (IEC 62443-3-2) and system design.

**It is not a certification.** deepdive Edge has not been assessed against IEC 62443-4-2 or any security level by a certification body. Where it falls short, this page says so (the gaps at the end).

The gateway itself is described in docs/EDGE.md, mutual TLS in docs/EDGE.md and `functions/src/gateway-pki.ts`.

## Zones

```
 Zone 4  Enterprise / external   deepdive platform (cloud or on-premises), its sign-in (Keycloak)
            ▲  C2: outbound HTTPS only, mutual TLS
 Zone 3  Industrial DMZ (L3.5)   deepdive Edge  ← no inbound connections, no listening ports
            │  C1: the gateway opens read connections
            ▼
 Zone 2  Site operations (L3)    historians (PI, Canary, Ignition), the site's MQTT broker, OPC UA servers of SCADA
 Zone 1  Control (L0–L2)         PLCs, turbine and inverter controllers   (reached only through Zone 2, or not at all)
```

**Placement.** The recommended place for deepdive Edge is the industrial DMZ (Zone 3), reading from Zone 2 systems that already collect the data: historians, SCADA, the site broker.

**Reading a PLC's OPC UA server directly** puts a conduit into Zone 1. That is the asset owner's decision, and it is better made through an OPC UA aggregating server in Zone 2.

## Conduits

### C1: Edge → plant systems (inside the plant)

The gateway opens every connection; data only flows towards it. Allow only the gateway's address, to only these hosts and ports:

| Source | Protocol and port (typical) | What the gateway does |
|---|---|---|
| PI Web API | HTTPS 443 | `GET` points, attributes, streams, event frames |
| Canary Views | HTTPS 55236 | `getUserToken`, `getTagData` (read calls) |
| Ignition historian database | PostgreSQL 5432, SQL Server 1433, MySQL 3306 | `SELECT` from `sqlth_*`, `sqlt_data_*`, `alarm_events` |
| OPC UA server | opc.tcp 4840 | session, subscription, monitored items, Read, HistoryRead |
| MQTT broker | 1883 / 8883 | `SUBSCRIBE` only |

### C2: Edge → deepdive (outbound)

| To | Protocol | When |
|---|---|---|
| The gateway address (`GATEWAY_MTLS_URL`) | HTTPS with mutual TLS (5443, or 443 with TLS passed through) | Every call after enrolment: readings, events, settings, heartbeat, certificate renewal |
| The sign-in token endpoint (Keycloak) | HTTPS 443 | A token every few minutes (client credentials) |
| The enrolment address (`DEEPDIVE_URL`) | HTTPS 443 | Once, at enrolment |

**No connection from Zone 4 into Zone 3, 2 or 1 is needed or used.** On-premises installations put the platform in the asset owner's own Zone 4; air-gapped sites run it there too.

## Read-only by design

**What each connector can do.** Every connector only reads. None has code that writes a value, calls a method, publishes a message or changes a configuration in a plant system:

| Connector | Operations it can perform |
|---|---|
| PI Web API, Canary | `GET` (and Canary's read calls as `POST`). The gateway's HTTP helper refuses any other method (`edge/src/http.js`). |
| Ignition | `SELECT` statements |
| OPC UA | Session, subscription, monitored items, Read, HistoryRead. No Write, Call or node management. |
| MQTT / Sparkplug B | Subscribe only. It never publishes, so it never sends Sparkplug commands (not even Rebirth). |

**Least privilege at each source**, a second layer we recommend:
- a PI identity with read access to the needed points only;
- an Ignition database role with `SELECT` on the historian tables;
- an OPC UA user without write rights;
- an MQTT account whose ACL allows subscribe on the needed topics only.

**The platform can't instruct writes either.** The gateway's settings (what to read) come from the platform, but there is no setting or message that makes a connector write.

## Foundational requirements (IEC 62443-3-3)

| FR | Relevant system requirements | How deepdive Edge and the platform meet them | The asset owner's part |
|---|---|---|---|
| **FR 1 Identification and authentication control** | SR 1.1, 1.2 (human and software identification), SR 1.5 (authenticator management), SR 1.8 (PKI certificates), SR 1.9 (public-key authentication) | **Each gateway has its own identity:** a service account plus a client certificate from the installation's own CA (CN = the gateway's id). **Mutual TLS:** both ends authenticate; the gateway trusts only that CA. **Enrolment** is a one-time code (24 hours), traded for a fresh secret. **The key** is generated on the gateway and never leaves it. **Certificates** last 90 days and are renewed by the gateway 30 days before expiry, or on request (Rotate now); the old one is retired once the new one is used. **People** sign in with the organisation's SSO and MFA (platform). | Protect the enrolment code like a password; enable MFA for administrators |
| **FR 2 Use control** | SR 2.1 (authorization enforcement), SR 2.8 (auditable events) | **Scopes:** the gateway's token carries only `read:sensors` and `write:sensors`, and only for the assets its role covers. **What is refused:** any other call (`insufficient-scope`); a gateway token without its certificate (`mtls-required`); another gateway's certificate (`certificate-not-this-gateway`); people on the gateway address (`gateways-only`). | Give the gateway's role only the assets it serves |
| **FR 3 System integrity** | SR 3.1 (communication integrity), SR 3.5 (input validation), SR 3.4 (software and information integrity) | **In transit:** TLS 1.2 or later, protecting integrity on C2. **Validation:** the platform checks every reading and event (times, numbers, sizes, sources). **Malformed batches** are set aside on the gateway, not retried for ever. | Pin the image digest you deploy (see gaps) |
| **FR 4 Data confidentiality** | SR 4.1 (information confidentiality), SR 4.3 (use of cryptography) | **On C2:** TLS (ECDSA P-256 certificates). **At rest on the platform:** the CA key and other secrets are sealed (AES-256-GCM). **Plant credentials** stay on the gateway (its secrets file); the platform refuses them in settings. | Put the gateway's `/data` on an encrypted volume (see gaps) |
| **FR 5 Restricted data flow** | SR 5.1 (network segmentation), SR 5.2 (zone boundary protection) | **Built for the DMZ:** outbound only, no listening ports on the gateway. **The platform side:** the gateway address accepts only certificates from the installation's CA. | Firewall C1 and C2 as above; deny everything else |
| **FR 6 Timely response to events** | SR 6.1 (audit log accessibility), SR 6.2 (continuous monitoring) | **The platform's audit log** records adding, enrolling, renewing, rotating and removing gateways, and every refused call (docs/AUDIT-LOG.md); it can feed a SIEM. **Heartbeats:** every 30 seconds; a gateway is shown offline after 2 minutes. **On site:** the gateway's own state is in `/data/status.json` and its log. | Feed the audit log to your SIEM; alert on gateways offline |
| **FR 7 Resource availability** | SR 7.1 (denial-of-service protection), SR 7.3 (backup), SR 7.6 (network and security configuration settings) | **Rate limits and quotas** on the platform (docs/API-LIMITS.md). **Store and forward:** readings and events go to disk first, up to a cap (2 GB by default). **When the link drops:** the gateway backs off 5 to 60 seconds; historians are read back from their own history after an outage. **Settings** are versioned on the platform and pulled. | Size the buffer for your longest expected outage |

## Gaps (not yet done)

- **No signed images or published SBOM yet.** The container image is not signed (e.g. cosign), and no software bill of materials is published with it.
- **The key is a file.** The gateway's private key and its state (with its secret) are files readable only by the gateway's user (mode 0600), not held in a TPM or HSM. The secrets file for plant credentials is the asset owner's to protect the same way. The disk is not encrypted by the gateway itself.
- **Revocation is not instant across processes.** It takes effect in the platform's own process at once, and in other API processes within 15 seconds (their cache). There is no CRL or OCSP: the platform's own list of good certificates is the authority.
- **CA rotation is not automated.** The installation's gateway CA lasts 10 years; replacing it is a manual procedure (every gateway enrols again).
- **The sign-in token endpoint** is not behind mutual TLS. A stolen secret alone gets a token, but that token is refused everywhere without the gateway's certificate.
- **The client secret is not rotated automatically.** It changes at each enrolment.
- **Clocks matter.** TLS and certificate validity depend on the gateway's clock: keep it synchronised (NTP).
- **Kerberos-only PI Web API servers** need a Basic-enabled endpoint for the gateway.
- **No assessment.** The design aims at the capabilities of security level 2 for the gateway and conduit C2. It has not been assessed against IEC 62443-4-2.

## Checklist for the asset owner

1. **Placement:** put the gateway in the industrial DMZ; give it a fixed address.
2. **Firewalls:** open C1 from the gateway to the named plant hosts and ports only, and C2 outbound to the platform's gateway address and sign-in only.
3. **Plant accounts:** create read-only accounts at each source, and put their passwords in the gateway's secrets file.
4. **Enrolment:** add the gateway in Admin › Sensors and data feeds › Gateways, and run it with the one-time code within 24 hours.
5. **Monitoring:** watch the Gateways card (online, certificate expiry, buffer), and feed the audit log to your SIEM.
6. **If it is compromised:** remove the gateway (its account and certificates are revoked), then enrol a new one.
