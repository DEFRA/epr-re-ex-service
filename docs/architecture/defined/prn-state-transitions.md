# PRN State Transitions

This document describes the state machine for Packaging Recycling Notes (PRNs) in
the EPR backend: the statuses a PRN moves through, the actors permitted to drive
each transition, the waste balance effects, and the preconditions that gate them.

For related context, see:

- [ADR 24: Create PRN API strategy](../decisions/0024-create-prn-api-strategy.md) - how draft PRNs are created and incrementally updated
- [ADR 36: Event-sourced waste balance stream](../decisions/0036-event-sourced-waste-balance-stream.md) - the stream the balance effects append to
- [ADR 49: December-waste PRNs](../decisions/0049-december-waste-prns.md) - the additive December pool the balance checks gate on

<!-- prettier-ignore-start -->
<!-- TOC -->

- [PRN State Transitions](#prn-state-transitions)
  - [States](#states)
  - [Actors](#actors)
  - [Diagram](#diagram)
  - [Transitions in detail](#transitions-in-detail)
  - [Waste balance effects](#waste-balance-effects)
  - [Preconditions](#preconditions)
  - [Scope](#scope)
  - [Implementation](#implementation)

<!-- TOC -->
<!-- prettier-ignore-end -->

## States

| Status                   | Description                                                                                                                                                                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `draft`                  | PRN details being entered. Not yet created.                                                                                                                                                                                                                                                                    |
| `awaiting_authorisation` | PRN created by the reprocessor/exporter, awaiting a signatory to issue it. Available balance is ringfenced.                                                                                                                                                                                                    |
| `awaiting_acceptance`    | PRN authorised and issued. PRN number allocated, total balance deducted. Awaiting producer/scheme acceptance.                                                                                                                                                                                                  |
| `accepted`               | Producer/compliance scheme accepted the PRN. May be cancelled by a service maintainer (via the admin portal) until 23:30 on 31 January of the following compliance year.                                                                                                                                       |
| `awaiting_cancellation`  | Producer/compliance scheme rejected the PRN. Awaiting the signatory to cancel it.                                                                                                                                                                                                                              |
| `cancelled`              | PRN cancelled after issue. Waste balance fully reversed. Terminal state. May be reached directly from `awaiting_acceptance` — a service maintainer (via the admin portal) can cancel a note stranded awaiting the recipient's response, until 23:30 on 31 January of the following compliance year (PAE-1859). |
| `deleted`                | PRN deleted before issue. Ringfenced balance released. Terminal state.                                                                                                                                                                                                                                         |
| `discarded`              | Draft discarded before creation. No balance interaction. Terminal state.                                                                                                                                                                                                                                       |

## Actors

| Actor                        | Code value             | Actions                                                                                                                                 |
| ---------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Reprocessor / Exporter       | `reprocessor_exporter` | Enters PRN details (draft), creates PRN, discards draft                                                                                 |
| PRN Signatory                | `signatory`            | Authorises & issues, deletes (pre-issue), cancels (post-rejection)                                                                      |
| Producer / Compliance Scheme | `producer`             | Accepts or rejects an issued PRN (via the external API)                                                                                 |
| Service Maintainer           | `service_maintainer`   | Cancels an `accepted` PRN (PAE-1823) or an `awaiting_acceptance` PRN (PAE-1859) via the admin portal, within the compliance-year window |

## Diagram

```mermaid
stateDiagram-v2
    [*] --> draft: Reprocessor/Exporter<br/>Enter PRN details

    draft --> awaiting_authorisation: Reprocessor/Exporter<br/>Create PRN<br/>/ Deduct available balance<br/>[Sufficient available balance]
    draft --> discarded: Reprocessor/Exporter<br/>Discard

    awaiting_authorisation --> awaiting_acceptance: PRN Signatory<br/>Authorise & Issue PRN<br/>/ Allocate PRN number<br/>/ Deduct total balance<br/>[Sufficient total balance]<br/>[Accreditation not suspended]
    awaiting_authorisation --> deleted: PRN Signatory<br/>Delete PRN<br/>/ Credit available balance

    awaiting_acceptance --> accepted: Producer/Compliance Scheme<br/>Accept PRN
    awaiting_acceptance --> awaiting_cancellation: Producer/Compliance Scheme<br/>Reject PRN

    awaiting_cancellation --> cancelled: PRN Signatory<br/>Cancel PRN<br/>/ Credit full balance

    awaiting_acceptance --> cancelled: Service Maintainer<br/>Cancel PRN (admin portal)<br/>/ Credit full balance<br/>[Within cancellation window]
    accepted --> cancelled: Service Maintainer<br/>Cancel PRN (admin portal)<br/>/ Credit full balance<br/>[Within cancellation window]

    cancelled --> [*]
    deleted --> [*]
    discarded --> [*]
```

> Both admin-portal cancellation paths (`accepted → cancelled`, PAE-1823; and
> `awaiting_acceptance → cancelled`, PAE-1859) are driven by a service
> maintainer via the admin portal, not a regulator-facing route.

## Transitions in detail

| From                     | To                       | Actor                | Trigger                   | Stream event                | Balance effect           |
| ------------------------ | ------------------------ | -------------------- | ------------------------- | --------------------------- | ------------------------ |
| `draft`                  | `awaiting_authorisation` | Reprocessor/Exporter | Create PRN                | `PRN_CREATED`               | Deduct available balance |
| `draft`                  | `discarded`              | Reprocessor/Exporter | Discard draft             | _(none)_                    | None                     |
| `awaiting_authorisation` | `awaiting_acceptance`    | Signatory            | Authorise & issue         | `PRN_ISSUED`                | Deduct total balance     |
| `awaiting_authorisation` | `deleted`                | Signatory            | Delete PRN                | `PRN_CREATION_CANCELLED`    | Credit available balance |
| `awaiting_acceptance`    | `accepted`               | Producer             | Accept PRN                | `PRN_ACCEPTED`              | None (status only)       |
| `awaiting_acceptance`    | `awaiting_cancellation`  | Producer             | Reject PRN                | `PRN_REJECTED`              | None (status only)       |
| `awaiting_cancellation`  | `cancelled`              | Signatory            | Cancel PRN                | `PRN_CANCELLED_AFTER_ISSUE` | Credit full balance      |
| `accepted`               | `cancelled`              | Service Maintainer   | Cancel PRN (admin portal) | `PRN_CANCELLED_AFTER_ISSUE` | Credit full balance      |
| `awaiting_acceptance`    | `cancelled`              | Service Maintainer   | Cancel PRN (admin portal) | `PRN_CANCELLED_AFTER_ISSUE` | Credit full balance      |

Accept and reject are driven by the producer through the external API; the
admin-portal cancellation is driven by a service maintainer through a dedicated
admin route (`admin.write` scope), which supplies the actor explicitly rather
than inferring it from status; the remaining transitions are driven internally
and the permitted actor is inferred from the PRN's current status.

## Waste balance effects

The waste balance carries two figures: a **total** amount and the **available**
amount (total less anything ringfenced by in-flight PRNs). PRNs move balance in
two phases so that a created-but-not-yet-issued PRN cannot be double-spent:

- **On create** (`draft → awaiting_authorisation`): the tonnage is deducted from
  **available** balance, ringfencing it while the PRN awaits a signatory.
- **On issue** (`awaiting_authorisation → awaiting_acceptance`): the tonnage is
  deducted from **total** balance, completing the spend, and the PRN number is
  allocated.

Reversals mirror whichever phases had been applied:

- **Delete** (`awaiting_authorisation → deleted`) credits **available** balance,
  releasing the creation ringfence.
- **Cancel** (`awaiting_cancellation → cancelled`, or `accepted → cancelled`
  or `awaiting_acceptance → cancelled` via the admin portal) credits **both**
  total and available balance, reversing the create and issue deductions. All
  three cancellation paths emit the same `PRN_CANCELLED_AFTER_ISSUE` event and
  the same full credit.

Accept and reject are balance-neutral: they append a status-only event to the
stream and move no balance.

### December dimension

Each balance carries an additive December portion alongside the totals:
`decemberAmount` and `decemberAvailableAmount`. Every PRN event carries a `pool`
value (`'general' | 'december'`), resolved once when the PRN's first balance event
is written and copied onto its later events. It is `december` when the PRN
self-declares `isDecemberWaste` **and** the accreditation accrues December capacity
(exporter or reprocessor-input), and `general` otherwise; a reprocessor-output PRN
always resolves to `general` whatever it self-declares, because output
accreditations accrue no December capacity. The `pool` value is distinct from the
`isDecemberWaste` disclosure marker — an output PRN can disclose `true` yet carry
`pool: general`. A `december` event moves the December portion by the same delta it
applies to the total (a debit on create/issue, a credit on delete/cancel); a
`general` event moves only the totals. Reversals read the event's own `pool`, so
cancelling a December-pool PRN credits the December fields, restoring December
capacity. The non-December figures are never stored — they are derived as
`amount − decemberAmount` and `availableAmount − decemberAvailableAmount`.

Accrual is **credits-only**: the December pool is fed by December-dated credit
rows in the summary log, but a December-dated sent-on (deduction) row deducts the
**general** balance, never the December portion. The derived non-December figure
can therefore go transiently negative, so every PRN is also limited to the
combined balance (see below). See
[ADR 49: December-waste PRNs](../decisions/0049-december-waste-prns.md) and
[ADR 66: Limit a PRN to the lower of its pool and the combined balance](../decisions/0066-limit-a-prn-to-the-combined-balance.md).

## Preconditions

- **Sufficient available balance** at create — the lower of the pool the PRN
  draws on and the combined `availableAmount` must be at least the PRN tonnage.
  The pool figure is `decemberAvailableAmount` for a December PRN and the derived
  non-December available (`availableAmount − decemberAvailableAmount`) for a
  general PRN. Otherwise creation is rejected, naming which figure was exceeded.
- **Sufficient total balance** at issue — the lower of the same pool and the
  combined `amount` must be at least the PRN tonnage. The pool figure is
  `decemberAmount` for a December PRN and the derived non-December amount
  (`amount − decemberAmount`) for a general PRN. Otherwise issue is rejected.
- **A waste balance must exist** for the accreditation at both create and issue.
- **The accreditation must not be suspended** at issue.
- **Within the cancellation window** at admin-portal cancellation — an
  `accepted` or `awaiting_acceptance` PRN issued under an accreditation for
  compliance year Y may be cancelled until 23:30 on 31 January of Y+1,
  evaluated on the accreditation year the PRN was issued under, not the date
  it was accepted (or, for `awaiting_acceptance`, not applicable since it was
  never accepted).

## Scope

Delivered: `draft`, `discarded`, `awaiting_authorisation`, `awaiting_acceptance`,
`accepted`, `awaiting_cancellation`, `deleted`, `cancelled`, including producer
acceptance/rejection, signatory cancellation, and service-maintainer
cancellation of an accepted PRN (PAE-1823) or an awaiting-acceptance PRN
(PAE-1859) via the admin portal.

## Notes

- A PRN must not be edited by a reprocessor/exporter once issued. Where the
  producer has rejected it, the only action is to cancel — it cannot be re-issued.
- "Pending" (uncommitted) waste balance is not considered here.

## Implementation

| Concern                                             | Location                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------- |
| Status values, actors, transition table             | `src/packaging-recycling-notes/domain/model.js`                              |
| Status update handler                               | `src/packaging-recycling-notes/routes/status.js`                             |
| Transition orchestration & PRN number allocation    | `src/packaging-recycling-notes/application/update-status.js`                 |
| Waste balance effects per transition                | `src/packaging-recycling-notes/application/update-status-balance-effects.js` |
| External accept / reject endpoints                  | `src/packaging-recycling-notes/routes/accept.js`, `reject.js`                |
| Cancellation transition gating (PAE-1823, PAE-1859) | `src/packaging-recycling-notes/domain/cancellation.js`                       |
| Relevant-year window arithmetic (PAE-1823)          | `src/packaging-recycling-notes/domain/relevant-year.js`                      |
| Admin cancellation endpoint (PAE-1823, PAE-1859)    | `src/packaging-recycling-notes/routes/admin-cancel.js`                       |

> Paths are relative to the `epr-backend` repository root.
