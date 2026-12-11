# Summary Log Cross-Year Links: Low Level Design

Accepted with [ADR-0060](../decisions/0060-cross-year-linked-summary-log-rows.md), which records the decisions and their reasons. This document shows the mechanics. For the overview, see the [HLD](./summary-log-cross-year-links-hld.md).

## Validation and submission

The previous year's commit is read once per validation. Fill-in and the context both use it, so rows are never filled from one submission while the context records another.

```mermaid
sequenceDiagram
    actor Operator
    participant Worker as Validation worker
    participant ReadModel as Organisation read model
    participant Ledger as Previous-year ledger
    participant RowStates as Row states
    participant Submit as Submit route and submission worker

    Operator->>Worker: Upload 2027 summary log
    Worker->>ReadModel: Previous-year accreditation (locates the stream)
    Worker->>Ledger: Latest commit that restates row states (event n)
    Worker->>RowStates: One query for every linked row in commit n
    Worker->>Worker: Fill in linked rows
    Worker->>Worker: Syntax, required-field and cross-field checks, classification
    Worker->>Worker: Cross-year rules on linked rows
    Worker->>RowStates: Write 2027 row states (data and link)
    Worker->>Worker: Hash the context, including n and the previous-year accreditation
    Worker-->>Operator: Check page shows the filled-in reading

    Operator->>Submit: Confirm
    Submit->>ReadModel: Rebuild the context
    Submit->>Ledger: Latest commit that restates row states
    alt Hash differs
        Submit-->>Operator: Superseded (CONTEXT_CHANGED), re-upload
    else Hash matches
        Submit->>RowStates: Commit memberships
    end
```

## Resolving a link

```mermaid
flowchart TD
    A[Row has PREVIOUS_YEAR_ROW_ID] --> B{Table schema declares<br/>that it links years?}
    B -- No --> U[Stored as written,<br/>classified like any row]
    B -- Yes --> C{Previous-year stream<br/>of the same kind?}
    C -- No --> U
    C -- Yes --> D{Row in the stream's<br/>latest restating commit?}
    D -- No --> U
    D -- Yes --> F[Fill in from that row state]
```

Rows left unresolved are rejected once [PAE-2097](https://eaflood.atlassian.net/browse/PAE-2097) lands.

| 2027 summary log  | Previous-year stream                                                     |
| ----------------- | ------------------------------------------------------------------------ |
| Accredited        | The 2026 accredited stream, via the 2026 accreditation in the read model |
| Registered-only   | The 2026 registered-only stream                                          |
| Either, no stream | None: every link is unresolved and the previous-year position is `null`  |

The 2026 accreditation is a separate record, so the 2027 ledger id with the year changed does not find it.

**Linking tables** (Exported tab, from 2027, [PAE-2283](https://eaflood.atlassian.net/browse/PAE-2283)):

| Template                 | Table                       | Fill-in | Credit rule |
| ------------------------ | --------------------------- | ------- | ----------- |
| Accredited exporter      | `RECEIVED_LOADS_FOR_EXPORT` | Yes     | Yes         |
| Registered-only exporter | `LOADS_EXPORTED`            | Yes     | No balance  |

**The read.** One query, served by the existing `summary_log_row_state_identity_by_year` index. A log with no previous-year row IDs skips it.

```js
{
  organisationNumber, registrationNumber,
  accreditationNumber: <previous-year accreditation>,
  year: 2026,
  rowId: { $in: [ …the log's previous-year row IDs… ] },
  wasteRecordType: "exported",
  summaryLogIds: <summary log named by commit n>
}
```

## Filling in a linked row

Fill-in runs before every other validation step. Each linking table's schema declares the columns a linked row may supply.

**Allow list:** the export and overseas columns. A linked row covers a load exported in one year and received overseas, refused, stopped or repatriated in the next, and a load received for export in one year and exported in the next. In the second case the previous-year row holds only the receipt columns, so the whole export group must be allowed, not only the date of export: the row would otherwise lack export columns that credit requires.

The list also holds the record-keeping columns, which no report or waste balance reads and none of which is a template formula, so a linked row may give what the previous-year row left blank ([PAE-2344](https://eaflood.atlassian.net/browse/PAE-2344)). So do the 2027 columns the 2026 template has no column for, since only the linked row can give them.

| Accredited exporter     | Allowed columns                                                                                                                                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required for credit     | `TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED`, `DATE_OF_EXPORT`, `BASEL_EXPORT_CODE`, `CUSTOMS_CODES`, `CONTAINER_NUMBER`, `DATE_RECEIVED_BY_OSR`, `OSR_ID`, `DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE`                                                     |
| Other validated columns | `INTERIM_SITE_ID`, `TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR`, `EXPORT_CONTROLS`, and the 2027 columns `EXIT_PORT`, `DWT_EXPORT_ID`                                                                                                               |
| Supplementary           | `WAS_THE_WASTE_REFUSED`, `WAS_THE_WASTE_STOPPED`, `DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED`, `OSR_NAME`, `OSR_COUNTRY`, `TONNAGE_RECEIVED_BY_OSR`, `BILL_OF_LANDING_REFERENCE_NUMBER`, `CUSTOMS_DECLARATION_NUMBER`                               |
| Record-keeping, receipt | `YOUR_REFERENCE`, `WEIGHBRIDGE_TICKET`, `WASTE_TRANSFER_NOTE`, `LOADING_SITE_NAME`, `LOADING_SITE_ADDRESS`, `LOADING_SITE_POSTCODE`, `LOADING_SITE_EMAIL`, `LOADING_SITE_PHONE_NUMBER`, `CARRIER_NAME`, `CBD`, `CARRIER_VEHICLE_REGISTRATION_NUMBER` |
| 2027 only, receipt      | `DWT_SUPPLY_ID`                                                                                                                                                                                                                                      |

**Registered-only exporter:** `WAS_THE_WASTE_REFUSED`, `WAS_THE_WASTE_STOPPED`, `DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED`, and the record-keeping columns `OSR_NAME`, `OSR_COUNTRY`, `CUSTOMS_CODES`, `CONTAINER_NUMBER`, and the 2027 columns `EXIT_PORT`, `DWT_EXPORT_ID`. Its `LOADS_EXPORTED` row exists only once the load is exported, so the previous-year row always holds the export columns that reports read.

The other receipt columns (date received for export, waste codes, PRN, weights, recyclable proportion, tonnage received for export, supplier) always come from the previous-year row.

**Template formulas and defaults** (2027.01 templates, Exported tab):

| Column                                                                                                                                            | Template                                   | Side    |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------- |
| `NET_WEIGHT`                                                                                                                                      | Formula: 0 when the weights are blank      | Receipt |
| `TONNAGE_RECEIVED_FOR_EXPORT`                                                                                                                     | Formula: blank when its result is 0        | Receipt |
| `WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE`                                                                                                           | Defaults to "No"                           | Receipt |
| `BASEL_EXPORT_CODE`, `DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE`, `EXPORT_CONTROLS`, `WAS_THE_WASTE_REFUSED`, `WAS_THE_WASTE_STOPPED`, `OSR_COUNTRY` | Default to the "Choose option" placeholder | Export  |
| Every other export and overseas column, including both export-side tonnages                                                                       | Typed                                      | Export  |
| The record-keeping receipt columns, `DWT_SUPPLY_ID`                                                                                               | Typed                                      | Receipt |

The registered-only Exported tab has no formula besides `ROW_ID`, and its dropdowns default to the placeholder. So no allowed column is a formula, and every allowed default is a placeholder, which fill-in treats as blank.

A previous-year export date supplied on a later-year row credits the load correctly (against the previous year's accreditation), but the export appears in no month's report: the previous-year row has no export date, and the own-year rule places the later-year row's date nowhere. [PAE-2101](https://eaflood.atlassian.net/browse/PAE-2101) warns about such a date before the deadline.

| Cell on the 2027 row                                               | Filled-in value       | In `suppliedFields` |
| ------------------------------------------------------------------ | --------------------- | ------------------- |
| Allowed, blank or on its dropdown placeholder                      | Previous-year value   | No                  |
| Allowed, supplied, previous-year value blank, placeholder or equal | Supplied value        | Yes                 |
| Allowed, supplied, different from a filled previous-year value     | Rejected ([PAE-2102]) | n/a                 |
| Not allowed, whatever it holds (value, formula result, default)    | Previous-year value   | No                  |
| `ROW_ID`, `PREVIOUS_YEAR_ROW_ID`                                   | Never filled          | n/a                 |

The rejections in this table apply until the previous year's correction deadline. A value in a column that is not allowed and that differs from a filled previous-year value is rejected in the same way; the exceptions follow the cross-year rules step below.

[PAE-2102]: https://eaflood.atlassian.net/browse/PAE-2102

- Supplied values are rounded to the stored precision before comparison: 10.123 against a stored 10.12 is equal.
- A placeholder counts as blank on both rows. The parser already reads "Choose option" as blank in any column that one of the year's templates lists in `unfilledValues`, so today no allowed column is stored as "Choose option". For example, the accredited tab's `WAS_THE_WASTE_REFUSED`, `WAS_THE_WASTE_STOPPED` and `OSR_COUNTRY` are covered by the registered-only template's entries. The rule keeps a linked row supplying "No" from counting as a change to a filled value if a column ever loses that entry.
- Treating a placeholder as blank applies only to fill-in and the year comparison.

Validation holds three versions of a linked row:

| Version                     | Read by                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Previous-year row as stored | Rules that compare the years: earlier-year dates ([PAE-2101]), overrides ([PAE-2102]), and the other cross-year rules, each under its own ticket |
| Row as entered              | The same rules                                                                                                                                   |
| Filled-in row               | Syntax, required-field and cross-field checks, classification, the check page, the stored `data`                                                 |

[PAE-2101]: https://eaflood.atlassian.net/browse/PAE-2101

The rules that compare the years run in one **cross-year rules step** after fill-in, beside the syntax checks. It reads the three versions of each linked row, and its errors are fatal like theirs. The field schemas know nothing about linking: on a filled-in row they are told only that it was filled in, and skip their own earlier-year rule.

| Rule                                                           | In the step             |
| -------------------------------------------------------------- | ----------------------- |
| Earlier-year dates on a linked row ([PAE-2101])                | Now                     |
| A value that differs from the previous-year row's ([PAE-2102]) | Now                     |
| Two later-year rows linking the same previous-year row         | Once the rule is agreed |

The earlier-year date rule checks supplied allowed cells only, and allows a supplied earlier-year date equal to the previous-year row's. A date that differs from a filled previous-year date is left to the different-value rule, so the operator gets one error for it.

The different-value rule compares each column except `ROW_ID` and `PREVIOUS_YEAR_ROW_ID`, as entered against the previous-year row as stored, before the previous year's correction deadline:

| Comparison                                                                    | Result   |
| ----------------------------------------------------------------------------- | -------- |
| Entered blank or on its placeholder                                           | Accepted |
| Previous-year value blank                                                     | Accepted |
| Equal, as the column schema reads them, without surrounding spaces            | Accepted |
| Tonnage equal to two decimal places, as stored                                | Accepted |
| `NET_WEIGHT` or `TONNAGE_RECEIVED_FOR_EXPORT` different                       | Accepted |
| `WAS_THE_WASTE_REFUSED` or `WAS_THE_WASTE_STOPPED`: previous year "No"        | Accepted |
| `WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE` entered "No" (the template's default) | Accepted |
| Any other difference, including case                                          | Rejected |

The table schema declares the formula columns (`mayDifferBeforeCorrectionDeadline`), the refused and stopped answers (`answeredLaterOnLinkedRow`) and the template's default (`prefilledOnLinkedRow`). The error sits on the cell, with the previous year and its correction deadline.

| Column                 | Allowed | 2026 row `1500` | 2027 row `1000` as entered | 2027 row `1000` filled in |
| ---------------------- | ------- | --------------- | -------------------------- | ------------------------- |
| `NET_WEIGHT`           | No      | 40.00           | 0 (formula over blanks)    | 40.00, inherited          |
| `DATE_OF_EXPORT`       | Yes     | 2026-12-28      | (blank)                    | 2026-12-28, inherited     |
| `OSR_COUNTRY`          | Yes     | Vietnam-VN      | Choose option (default)    | Vietnam-VN, inherited     |
| `DATE_RECEIVED_BY_OSR` | Yes     | (blank)         | 2027-01-06                 | 2027-01-06, supplied      |

## Template changes

One change to both 2027 exporter templates before they go out ([PAE-2320](https://eaflood.atlassian.net/browse/PAE-2320)). It goes beyond [PAE-2293](https://eaflood.atlassian.net/browse/PAE-2293), so it needs agreeing with the template owner.

| Column   | Today                                        | Needed                                                                                 | Why                                                                                                                       |
| -------- | -------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `ROW_ID` | Generated from columns a linked row inherits | Also generated when `PREVIOUS_YEAR_ROW_ID` is filled, with today's condition unchanged | A row supplying only a date received overseas would have no row ID, and would be dropped from the upload without an error |

Formula columns and other defaults need no change: the formulas are receipt columns, outside the allow list, and the allowed defaults are placeholders.

## Cross-field rounding allowance

Inherited weights and tonnages are stored at two decimal places; the recyclable proportion is stored as entered. On a row whose `data` has a previous-year row ID, each cross-field check widens its comparison by what that rounding can account for. Unlinked rows keep today's comparison.

| Tonnage received for export check: source of rounding | Allowance     |
| ----------------------------------------------------- | ------------- |
| Stored tonnage                                        | 0.005 t       |
| Net weight, from three rounded weights                | up to 0.015 t |
| Non-target weight                                     | up to 0.005 t |
| **Total**                                             | **≈ 0.025 t** |

The net weight check needs none: the stored net weight is re-derived from the stored weights.

| 2026 load                      | Recalculated on the linked row | Stored | Difference | Result   |
| ------------------------------ | ------------------------------ | ------ | ---------- | -------- |
| 10.12 t at proportion 0.37     | 3.7444 t                       | 3.74 t | 0.0044 t   | Passes   |
| Same, with a tonnage of 3.80 t | 3.7444 t                       | 3.80 t | 0.056 t    | Rejected |

A cross-field error on a linked row names the values that came from the previous-year row.

## Row state

```js
{
  …row identity…,
  data: { …filled-in, coerced row… },
  link: {
    year: 2026,
    rowId: 1500,
    rowStateId: "…",         // the previous-year row state it was filled in from
    suppliedFields: [ … ]     // allowed columns supplied on the 2027 row
  },
  classification: { … },
  summaryLogIds: [ … ]
}
```

- No reader of the balance, reports or exports reads `link`. Row history and the re-upload prompt ([ADR-0062](../decisions/0062-prompt-later-year-reupload-after-previous-year-correction.md)) do.
- `link` is part of the content hash, so a new previous-year row state gives a new document even when `data` is unchanged.

## Credit

Accredited exporter rows, linked or not:

| Date received overseas            | Date of export | Export date checked against | Credited when                    |
| --------------------------------- | -------------- | --------------------------- | -------------------------------- |
| Current year, on a live 2027 day  | Current year   | 2027 accreditation          | 2027 accreditation live that day |
| Current year, on a live 2027 day  | Previous year  | 2026 accreditation          | 2026 accreditation live that day |
| Current year, on a live 2027 day  | Previous year  | No 2026 accreditation       | Never                            |
| Blank, previous year, or not live | Any            | n/a                         | Never                            |

Overseas-site approval is checked against the export date using the current year's sites. The credited tonnage report, the waste-records exports and the market insights waste balance re-run classification when they read rows. They use the accreditation as it stands, and get the previous-year accreditation from the same registration in the read model, only under a template that links years.

## Context

For a template with a table that links years, the context gains two fields. Other templates omit them, so their hashes are unchanged.

| Field                       | Value                                                                  |
| --------------------------- | ---------------------------------------------------------------------- |
| Previous-year position      | Event number of the previous year's latest restating commit, or `null` |
| Previous-year accreditation | The previous year's accreditation, or `null`                           |

The hash covers the whole context except table schemas. One builder serves validation, the submit route and the submission worker.

| Between validation and submission           | Position  | Superseded |
| ------------------------------------------- | --------- | ---------- |
| Previous-year resubmission                  | Changes   | Yes        |
| First previous-year submission (was `null`) | Changes   | Yes        |
| Previous-year accreditation changes         | Unchanged | Yes        |
| PRN event on the previous-year stream       | Unchanged | No         |

Every in-flight later-year log in the stream is affected, linked or not, until the previous year closes: end of February (accredited) or 20 March (registered-only) ([PAE-2106](https://eaflood.atlassian.net/browse/PAE-2106)).

## Readers that place rows by date

Each counts a row only in periods of its own summary log's year.

| Reader                                              | Places exporter rows by                                            | Change                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Monthly reports                                     | Received for export, exported and repatriated dates                | None                                                                      |
| Credited tonnage                                    | Date received overseas, credited rows only                         | None                                                                      |
| Market insights waste balance                       | Date received overseas, latest submission of every ledger and year | None                                                                      |
| Check-page period status and resubmission detection | Received for export, exported and repatriated dates                | Own year's submitted periods only, so December 2026 isn't shown as closed |
| Tonnage monitoring                                  | Date of export, latest submission of every ledger and year         | Own year's months only, so a December 2026 export isn't counted twice     |

## Admin and regulator reports

| Report                                                                 | Audience  | Reads                                         | Effect of a linked row                                                                 | Action                                                    |
| ---------------------------------------------------------------------- | --------- | --------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Monthly reports and report submissions                                 | Admin     | Latest submitted log of the report's own year | Each stage is reported in the month it happened, from that year's row                  | None                                                      |
| Report-mandatory check, on report creation                             | Operator  | Every row of the latest submitted log         | A linked row inherits any missing supplier details from the 2026 row                   | Follow-up, see below                                      |
| Market insights: reprocessor and exporter figures, outstanding returns | Regulator | Submitted monthly reports                     | None, except that reports blocked by the report-mandatory check show as outstanding    | Follows from the report-mandatory check                   |
| Market insights waste balance, workbook and ZIP export                 | Regulator | Row states, re-classified                     | Credited in the month received overseas, against the accreditation of each date's year | None                                                      |
| Credited tonnage                                                       | Admin     | Row states, re-classified                     | As the market insights waste balance                                                   | None                                                      |
| Waste-records export                                                   | Admin     | Row states, re-classified, one year at a time | The 2027 export carries the whole load, so the load is in both years' exports          | Follow-up, see below                                      |
| Tonnage monitoring                                                     | Admin     | Row states, by date of export                 | A load exported in December 2026 counts twice until the own-year rule lands            | The own-year rule above                                   |
| Waste balance availability, waste balance events                       | Admin     | 2027 ledger                                   | Correct when 2027 is submitted, stale after a later 2026 change                        | [PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302) |
| PRN tonnage                                                            | Admin     | PRNs                                          | Only through PRNs issued against a stale 2027 balance                                  | [PAE-2302](https://eaflood.atlassian.net/browse/PAE-2302) |

**Report-mandatory check.** It runs over every row of the log, whatever the row's period. On an accredited exporter's linked row the supplier columns are receipt columns, so they are not on the allow list and always come from the 2026 row. If the 2026 row lacks a supplier value its tonnage requires, every 2027 report for that registration fails to create. The issue names the 2027 row and column, but a value supplied there is ignored. The fix is a 2026 resubmission, which is possible only until the end of February. Needed:

- On a linked row, an issue for an inherited column names the previous-year row as the place to correct it, as the cross-field errors do.
- A decision on what happens after the 2026 deadline: overrides ([PAE-2107](https://eaflood.atlassian.net/browse/PAE-2107)), or rejecting the link at 2027 validation while 2026 can still be corrected.

**Waste-records export.** A load received in December 2026 and exported in January 2027 has its receipt tonnage on the 2026 row and on the 2027 row. A load exported in December 2026 and received overseas in January 2027 has its export tonnage on both rows as well. The classification columns credit it only on the 2027 row. Credit adds up correctly across years; received and exported tonnage do not. The `PREVIOUS_YEAR_ROW_ID` column marks the repeat, and `link` is not exported (ADR-0059). The export's guidance for its readers needs to say so.

## Worked example

```mermaid
sequenceDiagram
    participant L26 as 2026 stream
    participant L27 as 2027 log sl-2027-01
    participant Bal as 2027 balance

    Note over L26: Event 14: sl-2026-12 submitted<br/>row 1500: 40 t, exported 2026-12-28
    L27->>L26: Validate: fill row 1000 from row 1500 (position 14)
    Note over L27: Export date vs 2026 accreditation: live<br/>Receipt 2027-01-06 vs 2027: live → INCLUDED
    Note over L26: Event 15: PRN issued (position still 14)
    Note over L26: Event 16: sl-2026-12b, row 1500 now 38 t
    L27->>L26: Submit: position 16 ≠ 14
    Note over L27: Superseded (CONTEXT_CHANGED)
    L27->>L26: Re-upload: fill row 1000 from row 1500 (position 16)
    L27->>Bal: Submit: +38 t
```

Had the PRN event been the only change, `sl-2027-01` would have committed with 40 t. Had 2027 been submitted before the correction, the balance would stay at 40 t until the next 2027 upload refills row `1000` with 38 t.

A load received in December 2026 and exported in January 2027 (2026 row `1600`, linked 2027 row `1001`):

| Report        | Shows                    | From     |
| ------------- | ------------------------ | -------- |
| December 2026 | 25 t received for export | 2026 row |
| January 2027  | 25 t exported            | 2027 row |

On the 2027 check page, row `1001`'s December 2026 date places it in no period, so it is an open-period load even if the December 2026 report is submitted.
