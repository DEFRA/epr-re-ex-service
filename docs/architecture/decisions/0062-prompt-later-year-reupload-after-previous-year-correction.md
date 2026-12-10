# 62. Prompt a later-year re-upload when a previous-year correction changes linked rows

Date: 2026-11-30

## Summary

- **Problem:** ADR-0060's known gap. A submitted 2027 log keeps the values its linked rows took
  from 2026. If the operator then corrects one of those 2026 rows, before 2026 closes, the 2027
  waste balance and reports go stale until 2027 is uploaded again.
- **Decision:** when a 2026 upload changes rows that a submitted 2027 log links to, tell the
  operator before they confirm, and prompt them to upload 2027 again. The re-upload does the rest
  through the normal 2027 flow.
- **Not now:** updating 2027 automatically. It needs business decisions about 2026 corrections that
  break the checks a 2027 row passed, and those haven't been made.
- **Cost:** 2027 stays stale until the operator re-uploads, and nothing forces them to.

## Status

Accepted (2026-12-01). Amends [ADR-0060](./0060-cross-year-linked-summary-log-rows.md): its known
gap is narrowed, not closed. Changes the outcome of
[PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302)
([discussion](https://eaflood.atlassian.net/browse/PAE-2302?focusedCommentId=952367)): its
acceptance criteria 1, 2 and 5 are met only once the operator re-uploads 2027, the draft message
("your 2027 waste balance has been adjusted") becomes a prompt to re-upload, and the scope widens to
registered-only exporters.

| ADR                                                      | Title                                    | Relationship                                                                                                                                      |
| -------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [0060](0060-cross-year-linked-summary-log-rows.md)       | Cross-year linked summary-log rows       | Amends: the operator is told when the known gap opens, and how to close it.                                                                       |
| [0048](0048-dual-multi-year-summary-logs.md)             | Dual and multi-year summary logs         | Amends: a previous year's validation may also read the later year's latest submitted row states. Still nothing is written across a year boundary. |
| [0058](0058-validation-writes-summary-log-row-states.md) | Validation writes summary-log row states | Extends: validation also saves the later-year rows the upload affects.                                                                            |
| [0039](0039-report-resubmission-for-closed-periods.md)   | Report resubmission for closed periods   | Relies on: the re-upload flags an affected submitted report for resubmission through the usual path.                                              |

## Context

Under ADR-0060 a 2027 row can link a 2026 row, and takes every value it doesn't supply from the
latest submitted 2026 row when the 2027 log is validated. Until 2026 closes to corrections (27
February for accredited exporters, 20 March for registered-only), the operator can still
resubmit 2026. A resubmission that changes a linked 2026 row leaves the submitted 2027 log holding
the old values, so:

- the 2027 waste balance over- or under-credits the load
- the readers that re-run classification (credited tonnage, waste-records exports, market insights
  waste balance) keep the old values too

ADR-0060 accepted this as a known gap and left closing it to
[PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302).

**Reports at risk.** The previous year closes to uploads at its correction deadline
([PAE-2106](https://eaflood.atlassian.net/browse/PAE-2106)), so only one report can already be
submitted when a 2026 correction lands: an accredited operator's January 2027 report. A report opens
only once its period has ended, so February's opens on 1 March, after the 27 February deadline, and
registered-only Q1 opens on 1 April, after 20 March. Every later report, including registered-only
Q1, is built from what the 2027 log holds when it is created, so it reflects the correction only if
the operator has re-uploaded 2027 by then. A re-upload after a report is submitted flags that report
for resubmission in the usual way (ADR-0039).

Accreditation changes, the gap's other cause, are not addressed here. They already leave same-year
credit unchanged until the next submission.

## Decision

### Prompt the operator to upload the later year again

The later year is not updated automatically. When a previous-year upload changes rows that the
latest submitted later-year log links to, the operator is told before they confirm and prompted to
upload the later year again. Re-uploading the later year then does everything through its normal
flow: the linked rows take the corrected values, the waste balance is recalculated, an affected
submitted report is flagged for resubmission, and any conflict between the years is reported as an
ordinary later-year error, in the log where the operator can fix it.

### Detection: this upload's adjusted rows that a later-year row links to

Validation already sorts each row of an upload into added, adjusted or unchanged against the latest
submitted state. A row is adjusted when its content or its reading differs, which is exactly when it
gets a new row state. At previous-year validation, the affected later-year rows are:

- the rows this upload adjusts
- intersected with the previous-year rows named by the linked rows (the linking table's waste record
  type with `link.rowId`) in the registration's latest submitted later-year log of the same kind:
  under the accreditation it holds in the later year, or its registered-only stream

Added rows are ignored: a submitted later-year row can only link a previous-year row that already
existed, because unmatched IDs are rejected
([PAE-2097](https://eaflood.atlassian.net/browse/PAE-2097)) and rows cannot be removed. Detection
uses the full result, not the row IDs stored on the summary log, which are capped.

The list of affected rows, each a later-year row ID with the previous-year row ID it links to, and
their table, is saved on the previous-year summary log beside its other validation results, and
returned with it. It holds no tonnages or report effects.

### Show it at upload, and only at upload

The prompt appears on the check page, as information that does not block submission, and again on
the confirmation page as a next step, naming the later-year rows. Nothing is stored beyond the
upload's validation result: there is no "later year out of date" state on the later year. This
matches what we already accept for accreditation changes, which leave credit stale until the next
submission with no indicator.

Detection runs whenever a previous-year upload adjusts linked rows, for accredited and
registered-only exporters alike.

## Considered alternatives

**Update the later year automatically.** The previous-year submission would restate the later-year
rows and append a later-year commit: either a system-created later-year summary log, committed with
an ordinary `summary-log-submitted` event, or a new non-submission commit on the later-year stream,
as ADR-0037 allows. Validation could stage it, so the check page shows its effect. Not pursued now,
because a previous-year correction can break the checks the linked row passed, and each case needs a
business decision first:

- the linked row gave the same tonnage as the previous-year row, which is then corrected, so the two
  now differ ([PAE-2102](https://eaflood.atlassian.net/browse/PAE-2102))
- the previous-year row now records the date received overseas, so the link is to a completed load
  ([PAE-2098](https://eaflood.atlassian.net/browse/PAE-2098))
- the linked row gave a date of export the previous-year row lacked, and the previous-year row now
  gives a different one, which moves the load between a December and a January report

Rejecting the previous-year upload needs checks that look across years and may need two uploads to
resolve. Accepting it leaves the later year knowingly inconsistent. This remains the route to
closing the gap fully.

**Resolve the link whenever a row is read.** Rejected in ADR-0060.

**Prompt whenever the later-year log has linked rows.** Rejected: it prompts when nothing linked
changed, which teaches operators to ignore it.

**Prompt on every upload until the later year is re-uploaded.** Treat a linked row as affected
whenever its `link.rowStateId` is not the previous-year row state after this upload, so an ignored
prompt comes back. Rejected for now: the prompt is meant to be simple, and a missed prompt is
accepted below.

**Say what the re-upload would change.** Simulate the refill and report the effect on the balance
and reports. Rejected for now: it is most of the automatic update.

**Show "out of date" on the later year until it is re-uploaded.** Either worked out on read, by
comparing the later year's links with the current previous-year row states, or stored by the
previous-year submission. Rejected for now: we accept the same limitation for accreditation changes,
and a stored marker would be a write across the year boundary.

**Block PRNs on the later-year accreditation until the re-upload.** Rejected for now: it needs the
"out of date" state above.

**Supersede the previous-year log when the later year is submitted.** Add the later year's position
to the previous-year context, as ADR-0060 does in the other direction. Rejected: it only makes the
prompt complete in a narrow race (see below), and nothing incorrect is committed without it.

## Consequences

### Positive

- **Nothing is written across a year boundary.** The prompt is a read at validation, like ADR-0060's
  fill-in.
- **Conflicts appear where they can be fixed.** A correction that breaks a later-year check shows as
  an ordinary later-year error on re-upload.
- **No new commit, event kind or report trigger.** The re-upload reuses the balance, report
  resubmission and cross-year checks as they are.
- **Cheap.** Detection reads the later year's linked rows once and intersects them with a list
  validation already has.

### Negative

- **The later year stays stale until the operator re-uploads, and nothing forces them to.** A
  correction that lowers a load's tonnage overstates the later-year balance in the meantime, and
  PRNs can be issued against it. The regulator's views show the old figures, and every later report
  is built from them.
- **An ignored prompt is not repeated.** Detection looks only at what this upload changes. If the
  operator ignores the prompt and later uploads the previous year again without touching those rows,
  the later upload does not prompt, though the later year is still stale.
- **The prompt can miss rows in a narrow race.** If the later year is submitted between
  previous-year validation and submission, the prompt was built from the earlier later-year log. The
  reverse order is already safe: a previous-year submission supersedes an in-flight later-year log
  (ADR-0060).
- **A change of reading alone prompts.** A previous-year row whose classification changes but whose
  content doesn't is adjusted, so it prompts a re-upload. That re-upload changes nothing unless the
  reading changed because of the previous-year accreditation, which also decides later-year credit;
  then the prompt helps with that part of the gap too.
- **A correction to a column the later-year row supplied prompts a re-upload that fails.** Before
  the deadline, the re-upload rejects the later-year value as different from the corrected
  previous-year value. That is the right place for the error: the operator corrects the later-year
  row.

## Out of scope

- **Updating the later year automatically** (above).
- **A "later year out of date" state, and blocking PRNs until the re-upload.**
- **Previous-year accreditation changes.** They stay in ADR-0060's known gap.
- **Overrides on linked rows after the deadline**
  ([PAE-2107](https://eaflood.atlassian.net/browse/PAE-2107)).
- **The prompt's wording and design**, which belong to the frontend.

## Related

- [ADR-0060](./0060-cross-year-linked-summary-log-rows.md): linked rows and the known gap this
  narrows
- [Summary Log Cross-Year Links HLD](../defined/summary-log-cross-year-links-hld.md) and
  [LLD](../defined/summary-log-cross-year-links-lld.md)
- [ADR-0039](./0039-report-resubmission-for-closed-periods.md): how a re-upload flags a submitted
  report
- [ADR-0058](./0058-validation-writes-summary-log-row-states.md): validation results saved on the
  summary log
- [PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302): the ticket this answers
