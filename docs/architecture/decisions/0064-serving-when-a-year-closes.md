# 64. Serving when a year closes for each activity

Date: 2026-12-11

## Status

Proposed

## Context

From 2027, an operator's year closes at different times for different activities:

| Activity                 | Last day for a year                                                   | Owned by      |
| ------------------------ | --------------------------------------------------------------------- | ------------- |
| Issuing PRNs and PERNs   | 31 January after the year                                             | Accreditation |
| Declaring December waste | 1 December to 31 January after the year                               | Accreditation |
| Uploading summary logs   | 27 February (accredited) or 20 March (registered-only) after the year | Registration  |
| Submitting reports       | Same as summary logs                                                  | Registration  |

When a year closes for an activity:

- the frontend shows that it is closed, before the operator tries
- the backend refuses the write

Today, only some of this is served:

| Activity                                   | Served today                         |
| ------------------------------------------ | ------------------------------------ |
| Issuing PRNs                               | `prns.open` on the organisation view |
| Declaring December waste                   | `december-prn-eligibility`           |
| Uploading summary logs, submitting reports | Not served                           |

Two more facts shape the design:

- A registration can be both registered-only and accredited in the same year. Each has its own deadline.
- The business has raised closing a registration's year as soon as its annual report is submitted. It may become a requirement, but it is not confirmed.

## Decision

Each module serves a read-only **window** resource for each activity it owns. The window sits beside the address of the thing it closes, and says whether that activity is open or closed for a year.

All endpoints are JSON:API. `B` stands for `/organisations/{organisationNumber}/registrations/{registrationNumber}`.

| Window                              | Endpoint                                                | `type`                                  | Sits beside                           |
| ----------------------------------- | ------------------------------------------------------- | --------------------------------------- | ------------------------------------- |
| Registered-only summary log uploads | `GET B/summary-log-upload-windows/{year}`               | `registeredOnlySummaryLogUploadWindows` | `B/summary-logs/{year}`               |
| Accredited summary log uploads      | `GET B/accreditations/{year}/summary-log-upload-window` | `accreditedSummaryLogUploadWindows`     | `B/accreditations/{year}/summary-log` |
| Registered-only report submissions  | `GET B/report-submission-windows/{year}`                | `registeredOnlyReportSubmissionWindows` | `B/reports/{year}/…`                  |
| Accredited report submissions       | `GET B/accreditations/{year}/report-submission-window`  | `accreditedReportSubmissionWindows`     | `B/accreditations/{year}/reports/…`   |
| PRN issuing and December waste      | `GET B/accreditations/{year}/prn-windows`               | `prnWindows`                            | The accreditation's PRNs              |

A year after the latest open year returns `404`.

### States

A window is either open or closed. A closed window says why.

| State                                         | Shape                                                                         |
| --------------------------------------------- | ----------------------------------------------------------------------------- |
| Open                                          | `{ "status": "open", "lastDay": "2027-02-27" }`                               |
| Closed, deadline passed                       | `{ "status": "closed", "reason": "deadlinePassed", "lastDay": "2027-02-27" }` |
| Closed, not started yet (December waste only) | `{ "status": "closed", "reason": "notStarted", "firstDay": "2026-12-01" }`    |

- `status` and `reason` are open enumerations, so new values can be added later.
- A client treats any status other than `open` as closed.
- Dates are inclusive, in UK time.

### Examples

Accredited summary log uploads, on 1 March 2027:

```jsonc
// GET /organisations/500001/registrations/R26ENG0001/accreditations/2026/summary-log-upload-window
{
  "data": {
    "type": "accreditedSummaryLogUploadWindows",
    "id": "500001/R26ENG0001/2026",
    "attributes": {
      "status": "closed",
      "reason": "deadlinePassed",
      "lastDay": "2027-02-27"
    },
    "relationships": {
      "accreditation": {
        "data": { "type": "accreditations", "id": "500001/R26ENG0001/2026" },
        "links": {
          "related": "/organisations/500001/registrations/R26ENG0001/accreditations/2026"
        }
      }
    },
    "links": {
      "self": "/organisations/500001/registrations/R26ENG0001/accreditations/2026/summary-log-upload-window"
    }
  }
}
```

Registered-only report submissions, on 1 March 2027:

```jsonc
// GET /organisations/500001/registrations/R26ENG0001/report-submission-windows/2026
{
  "data": {
    "type": "registeredOnlyReportSubmissionWindows",
    "id": "500001/R26ENG0001/2026",
    "attributes": { "status": "open", "lastDay": "2027-03-20" },
    "relationships": {
      "registration": {
        "data": { "type": "registrations", "id": "500001/R26ENG0001" },
        "links": { "related": "/organisations/500001/registrations/R26ENG0001" }
      }
    },
    "links": {
      "self": "/organisations/500001/registrations/R26ENG0001/report-submission-windows/2026"
    }
  }
}
```

PRN windows, on 20 November 2026:

```jsonc
// GET /organisations/500001/registrations/R26ENG0001/accreditations/2026/prn-windows
{
  "data": {
    "type": "prnWindows",
    "id": "500001/R26ENG0001/2026",
    "attributes": {
      "issuing": { "status": "open", "lastDay": "2027-01-31" },
      "decemberWaste": {
        "status": "closed",
        "reason": "notStarted",
        "firstDay": "2026-12-01"
      }
    },
    "relationships": {
      "accreditation": {
        "data": { "type": "accreditations", "id": "500001/R26ENG0001/2026" },
        "links": {
          "related": "/organisations/500001/registrations/R26ENG0001/accreditations/2026"
        }
      }
    },
    "links": {
      "self": "/organisations/500001/registrations/R26ENG0001/accreditations/2026/prn-windows"
    }
  }
}
```

### How it fits together

- **One rule per window.** A single domain function, in the module that owns the rule, decides the window's state. The window and the write refusal both call it.
- **No lookup in the frontend.** The frontend already links to either the registered-only or the accredited address. It reads the window beside that address.
- **Refusals.** A refused write returns `409` with a fixed `code` per activity: `SUMMARY_LOG_UPLOADS_CLOSED`, `REPORT_SUBMISSIONS_CLOSED` or `RELEVANT_YEAR_CLOSED`. Its `meta` holds the `reason` and the date.
- **Retiring old fields.** `prns.open` and `december-prn-eligibility` are removed by expand and contract, once the frontend reads `prn-windows`.
- **Journey tests.** If a closed state needs a journey test before the real deadline passes, it gets a date override in lower environments and its own matrix leg. Both are removed once the deadline passes.

### Who builds what

| Windows                        | Story                     |
| ------------------------------ | ------------------------- |
| Summary log uploads            | PAE-2106                  |
| Report submissions             | PAE-2353                  |
| PRN issuing and December waste | PAE-2018 or a later story |

## Alternatives considered

### Add the state to the organisation view

Add a field for each activity to the registrations and accreditations in `GET /organisations/{organisationNumber}`. This is how PRN issuing is served today, as `prns.open`.

Rejected because:

- the organisation view is a read model of organisations, registrations and accreditations, which other services own ([ADR 0061](0061-structure-of-epr-backend-modules.md)). Re-ex keeps serving it through an adapter, but the closing rules belong to summary logs, reports and PRNs, not to that data
- the view would depend on three modules' rules, against the module boundaries in ADR 0061
- every caller of the view, including the admin frontend, would pay for working out every rule

### One endpoint for every activity

A single `GET B/years/{year}` returning the summary log, report and PRN states together.

Rejected because it is shaped by one page rather than by the domain. It mirrors the registration page in the frontend, headed "Choose a task", which has a card for each activity. It would also make one route depend on three modules.

### A field on the reports calendar

Add the report submission state to the existing `GET B/reports/{year}/calendar`, which holds a year's reporting periods and due dates.

Rejected because reports would be the only activity served differently, and the calendar route is not JSON:API.

### One summary log window with a member for each kind

A single `GET B/summary-log-upload-windows/{year}` holding both a `registeredOnly` and an `accredited` member.

Rejected because the frontend would have to pick the right member. It already chooses the upload address by whether the accreditation is active. Picking a member would repeat that choice, and the two could disagree.

## Consequences

### Advantages

- Each rule lives beside the type it is about, so the page and the refusal cannot disagree.
- New closing reasons, such as the annual report, can be added without breaking clients.
- A year that is both registered-only and accredited gets a window for each, with no lookup in the frontend.

### Disadvantages

- The registration page in the frontend makes up to three calls instead of one.
- Summary logs and reports each have two window types, one for registered-only and one for accredited.
- `prns.open` and `december-prn-eligibility` stay until the frontend moves over.
