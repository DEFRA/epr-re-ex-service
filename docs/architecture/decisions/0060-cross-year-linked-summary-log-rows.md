# 60. Cross-year linked summary-log rows

Date: 2026-11-19

## Summary

- **Problem:** an exporter's load can straddle the year boundary (exported in December 2026 and received overseas in January 2027, or received in 2026 and exported in 2027). Under ADR-0048 each year is sealed, so the load can't be completed and an accredited exporter is never credited for it.
- **Operator's view:** from 2027 the operator puts the 2026 row's ID in a new previous-year row ID column on a 2027 row, and enters only what happened in 2027.
- **What we do:** validation reads the latest submitted 2026 row once and fills in the rest. The 2027 row state then holds the complete load, so the waste balance, reports and exports need no change.
- **Guard rails:** a linked row may only supply a fixed list of columns: the export and overseas columns, and the record-keeping columns no report or waste balance reads. So template formulas and defaults can't overwrite real 2026 values. Until 2026 closes, a linked row that gives a different value from its 2026 row is rejected: the change belongs in the 2026 log. The export date is checked against the accreditation for that date's year.
- **Costs:** a 2026 resubmission supersedes in-flight 2027 logs until 2026 closes (end of February or 20 March). Until 2026 closes, a 2026 resubmission or accreditation change made after 2027 is submitted leaves the 2027 waste balance stale until the next 2027 upload. This is a known gap that needs follow-up work ([PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302)) before January 2027. The 2027 templates need a `ROW_ID` change before they go out.

## Status

Accepted. Amends [ADR-0048](./0048-dual-multi-year-summary-logs.md): a later year's validation may read an earlier year's submitted row states. Nothing is written across a year boundary. Amended by [ADR-0062](./0062-prompt-later-year-reupload-after-previous-year-correction.md): a previous-year upload that changes linked rows prompts the operator to upload the later year again.

| ADR                                                                   | Title                                                 | Relationship                                                                                                                 |
| --------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [0048](0048-dual-multi-year-summary-logs.md)                          | Dual and multi-year summary logs                      | Amends: Part 1's "no carry-over across a year boundary" gains one exception, a read at validation.                           |
| [0058](0058-validation-writes-summary-log-row-states.md)              | Validation writes summary-log row states              | Amends: linked rows are filled in once, at validation, and the context gains the previous year's position and accreditation. |
| [0037](0037-summary-log-row-states-with-membership.md)                | Summary-log row states with membership                | Extends: `data` keeps its meaning; a linked row state also records where its values came from.                               |
| [0059](0059-waste-records-exports-carry-template-declared-columns.md) | Waste-records exports carry template-declared columns | Constrains: the link sits beside `data`, not in it, so it never reaches the exports as an undeclared column.                 |

The [HLD](../defined/summary-log-cross-year-links-hld.md) gives the overview and the [LLD](../defined/summary-log-cross-year-links-lld.md) the mechanics, including a worked example.

## Context

### Who is affected

Only exporters. A load can cross the year boundary between the stages an exporter records on one row of its Exported tab:

- **Exported in one year, completed overseas in the next.** For an accredited exporter, a load exported in 2026 and received overseas in 2027 counts in neither year's waste balance: it is outside the 2026 accreditation because it was received overseas in 2027, and outside the 2027 accreditation because it was exported in 2026. For either kind of exporter, a load refused, stopped or repatriated in 2027 has its outcome recorded a year after the row.
- **Received for export in one year, exported in the next** (accredited exporters only; registered-only exporters record receipts on a separate tab). The 2027 row would have to repeat every receipt column already in 2026.

Reprocessors are not affected: they have no Exported tab.

Under ADR-0048 each year has its own summary log, row states and waste balance, so neither case can be completed today. The business chose to let the operator link the two years explicitly ([PAE-2012](https://eaflood.atlassian.net/browse/PAE-2012)). From 2027 the Exported tab of both exporter templates has a previous-year row ID column (`PREVIOUS_YEAR_ROW_ID`). A 2027 row that names a 2026 row there is a **linked row**: it holds what was missing in 2026, and takes the rest from the 2026 row. The 2027 balance and 2027 reports are informed only by 2027 rows, including the values a linked row takes from its 2026 row ([PAE-2282](https://eaflood.atlassian.net/browse/PAE-2282)).

|                                        | Accredited exporter                                     | Registered-only exporter                                          |
| -------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------- |
| Linking table                          | `RECEIVED_LOADS_FOR_EXPORT`                             | `LOADS_EXPORTED`                                                  |
| Columns a linked row may supply        | Export and overseas columns; record-keeping columns     | Refused, stopped and repatriation columns; record-keeping columns |
| Effect of a linked row                 | Credits the 2027 waste balance; appears in 2027 reports | Appears in 2027 reports (no waste balance)                        |
| Previous-year accreditation in context | Yes, for the credit rule                                | No                                                                |
| Previous year closes to corrections    | End of February                                         | 20 March                                                          |

### Terms

These come from earlier ADRs:

- **Stream**: the event ledger of one registration's summary logs for one year ([ADR-0036](./0036-event-sourced-waste-balance-stream.md)). An accredited and a registered-only registration have separate streams.
- **Row state**: one stored version of a summary-log row, holding its values (`data`) and its classification ([ADR-0037](./0037-summary-log-row-states-with-membership.md)).
- **Membership**: the summary logs a row state belongs to (`summaryLogIds`). A summary log's rows are the row states with it in their membership.
- **Commit**: the event that makes a summary log's memberships count, today `summary-log-submitted`. Memberships of a log that was never committed are ignored.
- **Context**: everything outside the workbook that the reading of it depends on, such as the accreditation and overseas-site approvals. Validation hashes it, and submission supersedes the log if the hash has changed ([ADR-0058](./0058-validation-writes-summary-log-row-states.md)).

The column is already read from the workbook and stored, so nothing new is needed to capture the link. This ADR decides where a linked row takes its 2026 values, what its row state records, how its credit is decided and how the later year stays consistent with the earlier one. ADR-0058 settles the first in principle: validation is the only place rows are built, so that is where a linked row is filled in.

## Decision

### Validation fills in linked rows from the previous year's latest submitted row states

Linking applies only to tables whose schema declares it: the two linking tables above ([PAE-2283](https://eaflood.atlassian.net/browse/PAE-2283)).

Validation resolves each previous-year row ID against the registration's **latest submitted** previous-year summary log in the same stream. Uncommitted previous-year uploads are never read. That commit is read **once** per validation and serves both the fill-in and the context: two reads could straddle a previous-year submission, filling rows from one while the context records the next.

A resolved row is **filled in** before any other validation runs. The table schema declares an **allow list** of the columns a linked row may supply (see the table above): for an accredited exporter, every column from the tonnage exported and date of export through to the date received overseas and the refused, stopped and repatriation columns. The list also holds the **record-keeping columns**, which no report or waste balance reads, so a linked row may give what the previous-year row left blank ([PAE-2344](https://eaflood.atlassian.net/browse/PAE-2344)): the operator's own reference, weighbridge ticket, waste transfer note, loading site and carrier details for an accredited exporter, and the overseas reprocessor's name and country, customs codes and container number for a registered-only one. The waste-records exports carry them, so they show the value the linked row gave. The list also holds the 2027 columns the previous year's template has no column for: the Digital Waste Tracking supply ID for an accredited exporter, and the exit port and Digital Waste Tracking export ID for a registered-only one. Only the linked row can give them. The other receipt columns always come from the previous-year row. None of the allowed columns is a template formula. An allowed column keeps a supplied value and otherwise takes the previous-year value. Every other column takes the previous-year value, whatever the later-year cell holds. A dropdown left on its placeholder counts as blank on both rows. Every later check, the check page and the stored row then see the whole load.

The allow list keeps fill-in independent of the template. A formula the operator never touched, such as a net weight computed as 0 from blank weights, or a dropdown left on its default, is outside the list and cannot override the previous-year value. So fill-in needs no knowledge of the template's formulas or defaults, and a partly filled row cannot produce a partly computed load.

Rules that compare the two years read the previous-year row as stored and the row as entered. They run together in one step after fill-in, not in the field checks, which see only the filled-in row. Before the previous year's correction deadline, a linked row that gives a value different from one the previous-year row already holds is rejected, in every column except the two row IDs, whether or not the column is on the allow list: the change belongs in the previous year's log ([PAE-2102](https://eaflood.atlassian.net/browse/PAE-2102)). The table schema declares three exceptions:

- columns that may differ: the template's formula columns (net weight and tonnage received for export), whose inputs are compared instead
- answers a linked row may give later: a previous-year "No" to refused or stopped may become "Yes", because the load can be refused or stopped in the later year
- values the template fills in on a linked row: the pre-filled "No" to whether PRNs or PERNs were issued counts as blank there

After the deadline a different value is not rejected, and a column outside the allow list still takes the previous-year value. Earlier-year dates ([PAE-2101](https://eaflood.atlassian.net/browse/PAE-2101)) and the other cross-year rules are decided under their own tickets. Overrides after the deadline ([PAE-2107](https://eaflood.atlassian.net/browse/PAE-2107)) are out of scope: they would correct columns outside the list.

A previous-year row ID that matches no submitted row will be rejected ([PAE-2097](https://eaflood.atlassian.net/browse/PAE-2097)). Until then the row is stored as written and classified like any unlinked row.

### Cross-field checks on linked rows tolerate stored rounding

Some checks recalculate one value from others: the tonnage received for export from the net weight, non-target weight and recyclable proportion, for example. A linked row inherits those values as stored, to two decimal places (ADR-0037), not as the operator typed them, so the recalculation can differ from the stored value by rounding alone. On a linked row, each such check therefore accepts up to the worst-case rounding of its inputs, about 0.025 t on the tonnage received for export; the [LLD](../defined/summary-log-cross-year-links-lld.md#cross-field-rounding-allowance) gives the breakdown. A real mismatch still fails, and its error says which values came from the previous year, so the operator knows which log to correct. Unlinked rows keep today's comparison.

### `data` holds the complete load; `link` records where it came from

- **`data`** is the filled-in row, the same shape as an unlinked row's. Every summary log restates every load in full (ADR-0037), so `data` has always meant "this load's values as of this submission", and a filled-in row means exactly that. The waste balance, reports, exports and market insights use it unchanged.
- **`link`** records the previous year, row ID and row state the row was filled in from, and `suppliedFields`: the allowed columns the operator supplied. Only row history and a later recalculation use it; recalculation needs `suppliedFields` to fill the row in again without the workbook.

`link` is part of the row state's content, so a change of previous-year row state shows in the row's history. It sits beside `data`, not inside it, because the exports drop any key no template declares (ADR-0059).

### Accredited exporters: credit is checked against the accreditation of each date's year

An accredited exporter row is credited only if its date received overseas falls on a live day of the current year's accreditation, and its date of export falls on a live day of the accreditation of that date's year. So the context carries the previous year's accreditation, or `null`, which excludes a previous-year export date.

The rule applies to every row, linked or not, so classification reads `data` and the context alone. Overseas-site approval is still checked using the current year's sites; per-year approvals are out of scope. The previous-year row's classification is unchanged.

### Readers that place rows in periods by date count only the summary log's own year

A linked 2027 row carries the same 2026 dates as the row it was filled in from, so a reader that places rows by date across years would see the load twice, or a 2027 log reaching into a 2026 period. So such a reader counts a row only in periods of its own summary log's year. The rule covers every row and every date, so it needs no knowledge of links. Reports already behave this way under ADR-0048; check-page period status and tonnage monitoring change.

A previous-year row cannot record a later-year date ([PAE-2100](https://eaflood.atlassian.net/browse/PAE-2100)), so later-year completion data always arrives on a linked row.

### The context includes the previous year's position and accreditation

The filled-in reading depends on which previous-year submission it was read from, so that is context, like overseas-site approval. For a template with a table that links years, the context gains:

- the **previous year's position**: the event number of its latest commit that restates row states, not its latest event, so PRN events do not count
- for an accredited exporter, the **previous year's accreditation**, for the credit rule

ADR-0058's check is unchanged but its input widens: the hash covers the whole context except table schemas, so a previous-year resubmission between validation and submission supersedes the log as `CONTEXT_CHANGED`. Validation and submission build the context with one function. Templates without a linking table omit the new keys, so their hashes are unchanged on deployment. The context is per log, so every in-flight later-year log in the stream is affected, linked or not.

### Known gap: previous-year changes after later-year submission

A submitted later-year log keeps the values and credit its linked rows were filled in with. Until the previous year closes (end of February for accredited, 20 March for registered-only), two things can make them stale:

- a previous-year resubmission that changes an inherited value, such as a tonnage
- a change to the previous year's accreditation that affects whether a previous-year export date is live

The later-year waste balance then over- or under-credits until the operator next uploads. The credited tonnage report, the waste-records exports and the market insights waste balance re-run classification against the accreditations as they stand. So they reflect a previous-year accreditation change straight away, but a previous-year resubmission only after the next later-year upload. Until then they may disagree with the balance, and with the waste balance availability and events reports that read it. Supersession does not help, because it only protects logs that are not yet submitted.

This decision accepts the gap only as a starting point. Closing it is follow-up work ([PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302)), needed before the first window opens in January 2027. ADR-0037 leaves room for a commit that restates memberships, and `suppliedFields` lets one refill a linked row without the workbook.

## Prerequisites

- **`ROW_ID` generation in the 2027 exporter templates.** Today `ROW_ID` is generated only when columns a linked row usually inherits are filled, so a linked row that supplies only a date received overseas would have no row ID, and would be dropped from the upload without an error. It must also be generated when the previous-year row ID is filled, with today's condition unchanged so rows without a link behave as before ([PAE-2320](https://eaflood.atlassian.net/browse/PAE-2320)). This goes beyond [PAE-2293](https://eaflood.atlassian.net/browse/PAE-2293) and needs agreeing with the template owner before the 2027 templates go out.

## Considered alternatives

**Resolve the link whenever a row is read.** Store only what the operator supplied, and join to the previous year's row in every reader. Previous-year changes would reach the later year immediately, but every reader would carry cross-year logic, and a stored row state would no longer be the reading its event committed (ADR-0037). Rejected.

**Fill in after syntax validation.** Inherited values would never be re-checked and rounding could not fail a row. Rejected because a cross-field check skips itself unless all its fields are present, so a value supplied on the linked row would never be checked against inherited ones.

**Fill in from the previous year's workbook.** Full-precision values, and cross-field checks unchanged. Rejected because each validation with links would parse a second, possibly large, workbook with the previous year's template, and fill in raw cells rather than the coerced values the previous year's balance was built from.

**Store full-precision values on row states as well.** Rejected: a second copy beside the two-decimal-place rule, and a backfill for row states already written.

**Carry the previous year's rows forward.** Keep the 2026 summary log open for 2027 completion data. Discounted by the business in favour of explicit links ([PAE-2012](https://eaflood.atlassian.net/browse/PAE-2012)).

**Store only what the operator entered in `data`, with the previous-year values beside it.** Rejected because every reader that needs the load would have to combine the two, and one that forgot would read a partial load.

**Accept any column, with template formulas blank until their inputs are filled.** Any supplied cell would count, relying on the template to blank untouched formulas and default dropdowns to a placeholder. Rejected because fill-in would then depend on every formula and default in the template being right, and a partly filled row would still produce a formula computed from a mix of supplied and blank inputs.

**Allow only the completion columns.** The date received overseas and the refused, stopped and repatriation columns. Rejected because a load received for export in one year and exported in the next would inherit blank export columns that credit requires, and never be credited.

**Track formula inputs in the table schema.** A formula column would count as supplied only if all its inputs were. Rejected because the domain code would have to mirror the template's formulas, and drift between the two would fail rows silently.

**Exempt the export date on linked rows.** Credit a linked row on its overseas receipt alone. Rejected because it credits a load exported while the previous year's accreditation was suspended or not yet started, and a wrong previous-year row ID would get the exemption until unmatched IDs are rejected.

**Do not record which fields were supplied.** Rejected because a later recalculation could not tell supplied from inherited values without the workbook.

**Leave the previous year out of the context.** Rejected because it keeps ADR-0058's guarantee that an operator commits the reading they confirmed, at the cost of a re-upload in a narrow window.

**Hash the linked previous-year row states instead.** Rejected because submission would re-resolve every link, and an ID unresolved at validation would never change the hash once it became resolvable.

**Include the position only for logs with linked rows.** Rejected because submission would need to know whether a log had links without its workbook, and the exposure it removes is bounded to the previous year's open months.

## Consequences

### Positive

- **One exception to year isolation, and only a read.** Ledgers, row states and reports stay per year.
- **`data` keeps its meaning, and readers never combine sources.** Only readers that place rows by date gain a rule.
- **The operator confirms what is committed.** The check page shows the filled-in reading, and a previous-year resubmission after validation supersedes the log through ADR-0058's existing check.
- **Fill-in is independent of the template's formulas and defaults**, and what a linked row may supply is explicit in its schema.

### Negative

- **Known gap until [PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302):** a previous-year change after later-year submission leaves the later-year balance wrong until the next upload, for up to two months each year.
- **The later year depends on the previous year's stream and accreditation**, at validation, on the submit route, in the submission worker, and in the credited tonnage report, the waste-records exports and the market insights waste balance, which re-run classification when they read rows.
- **Any previous-year resubmission or accreditation change supersedes in-flight later-year logs**, linked or not, until the previous year closes to uploads: the end of February for accredited operators, 20 March for registered-only ones ([PAE-2106](https://eaflood.atlassian.net/browse/PAE-2106)).
- **A blank cell cannot clear a value.** The operator corrects the previous-year row instead.
- **Cross-field checks are looser on linked rows**, by up to about 0.025 t on the tonnage received for export.
- **Later-year row states carry earlier-year dates.** Any new reader that places rows by date must count only its own year.
- **After the previous year closes, a value outside the allow list is ignored, not rejected.** The check page shows the previous-year value, but the operator gets no error. Before then a different value is rejected.
- **Fill-in depends on the `ROW_ID` template change** landing before the 2027 templates go out.
- **A previous-year row that is missing a report-mandatory receipt value blocks every later-year report.** The report-mandatory check reads the whole log, and a linked row inherits the supplier details from the previous year. If the previous-year row lacks them, no later-year report can be created for that registration. The issue also names a column the linked row cannot supply. Only a previous-year resubmission fixes it, and only until the previous year closes. Until then the regulator sees those reports as outstanding. This needs follow-up work: the issue should name the previous-year row, and the behaviour after the deadline needs deciding.
- **The waste-records exports repeat a linked load in both years**, with its receipt and export tonnages on both rows. Adding two years' exports together double-counts the load, and the `PREVIOUS_YEAR_ROW_ID` column is the only thing that marks it. This needs follow-up work: say so wherever the export's columns are explained to the people who use it.

## Out of scope

- **Overrides on linked rows after the previous year's correction deadline** ([PAE-2107](https://eaflood.atlassian.net/browse/PAE-2107)).
- **Edge cases of the link itself**: an ID that matches no row ([PAE-2097](https://eaflood.atlassian.net/browse/PAE-2097)), two later-year rows linking the same row, a link to the wrong load, and a link to a row already credited ([PAE-2098](https://eaflood.atlassian.net/browse/PAE-2098)).
- **Per-year overseas-site approvals.**
- **Columns renamed between years**, which need an explicit mapping.
- **Rules specific to refused, stopped and repatriated loads** across the year boundary ([PAE-2105](https://eaflood.atlassian.net/browse/PAE-2105)). Their columns are on the allow list; the rules that check them are separate.
- **Links across streams**, for example a 2027 accredited row linking a 2026 registered-only row.

## Related

- [Summary Log Cross-Year Links HLD](../defined/summary-log-cross-year-links-hld.md) and [LLD](../defined/summary-log-cross-year-links-lld.md)
- [ADR-0048](./0048-dual-multi-year-summary-logs.md): the year isolation this ADR amends
- [ADR-0058](./0058-validation-writes-summary-log-row-states.md): validation writes row states and hashes the context that submission checks
- [ADR-0037](./0037-summary-log-row-states-with-membership.md): row states, membership and the room for non-submission commits
- [ADR-0059](./0059-waste-records-exports-carry-template-declared-columns.md): why `link` sits beside `data`
- [PAE-2282](https://eaflood.atlassian.net/browse/PAE-2282): the happy path this ADR serves
