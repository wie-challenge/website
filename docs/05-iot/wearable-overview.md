# Wearable simulator and wellness API boundary

The deterministic simulator remains in the independent **iot** repository at
[`iot/simulator`](../../../iot/simulator/README.md). Its optional authenticated integration mode
uses the wellness device API; standalone local simulation remains available. Website installation
and builds do not require the IoT checkout.

## Synthetic simulator flow

1. The signed-in wearer requests a one-time, ten-minute challenge from
   `POST /api/v1/wellness/me/devices/pairing-challenge`.
2. The simulator claims it at `POST /api/v1/wellness/devices/pair` and receives a device ID and a
   random bearer credential shown only once.
3. It sends batches of at most 100 canonical contract events to
   `POST /api/v1/wellness/devices/telemetry` with that credential.
4. The API derives wearer identity and simulated provenance, validates and deduplicates events,
   then commits accepted events and a TypeScript processing outbox row in one PostgreSQL
   transaction. The API acknowledges only after commit.
5. The existing NestJS worker computes versioned daily summaries using the TypeScript contract
   aggregation and stores them. Weekly summaries are computed on demand from the bounded indexed
   event history. The authenticated wearer can also read the selected day's persisted reminder
   transitions; no Python operational summary worker is used.

The firmware maps sustained-activity reminders to the 1.1.0 `unknown` reason under proposed ADR
0013. Contract-owner acceptance is still pending. No 1.2.0 wire change has been prepared.

The pairing challenge is single-use and expires. Device credentials are stored as salted scrypt
verifiers, may be revoked by unpairing or consent withdrawal, and are never included in personal
data exports. Identical retries are idempotent; a changed payload using an existing event ID or
sequence is quarantined. Consent for collection, synchronization and research is stored separately.
Withdrawing collection or synchronization disables device credentials and suppresses queued work;
the wearer can still export or delete retained data.

Retention is configurable through versioned policy records, but no raw-event, quarantine, or
summary retention duration is approved. Records remain `PROPOSED`, have no active expiry date,
and are not used to delete data until the data governance owner approves a policy.

## Production boundary

The current public pairing endpoint provisions simulator-source devices only. Physical ESP32
telemetry remains disabled; `/api/v1/wellness/me/telemetry` returns
`503 PHYSICAL_INGESTION_DISABLED`, and physical device transport must not use the simulator
identity. Physical collection, operational model activation, and production migrations require
separate qualification and explicit authorization. Retention periods that need governance approval
remain proposed. No wellness values are sent to commercial workflows or external LLMs.

## Personal data controls

All `/api/v1/wellness/me/*` responses are private and `no-store`. A wearer can list and unpair
their devices, request a scoped JSON export, and explicitly delete wearable events, quarantined
payloads and derived summaries. Deletion revokes credentials, disables the three consents, removes
pending events and projections, and records a completion receipt without retaining telemetry in
the audit/outbox metadata.
