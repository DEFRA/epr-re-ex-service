# 64. Serving when a year closes for each activity

Date: 2026-12-11

## Status

Proposed

## Context

From 2027 an operator's year closes at different times for different activities:

| Activity                 | Last day for a year                                                   | Owned by      |
| ------------------------ | --------------------------------------------------------------------- | ------------- |
| Issuing PRNs and PERNs   | 31 January after the year                                             | Accreditation |
| Declaring December waste | 1 December to 31 January after the year                               | Accreditation |
| Uploading summary logs   | 27 February (accredited) or 20 March (registered-only) after the year | Registration  |
| Submitting reports       | Same as summary logs                                                  | Registration  |

The frontend must show each closed state before the operator tries, and the backend must refuse the write. Today only the PRN state is served, as `prns.open` on the organisation view, and the December waste state through `december-prn-eligibility`. The correction deadline is not served at all. A registration can be both registered-only and accredited in one year, with a different deadline for each. The business has suggested closing a registration's year as soon as its annual report is submitted, as a possible requirement. It is not confirmed.

## Decision

Each module serves its own **window** resource (JSON:API, read only) beside the address of the thing it closes:

`B` = `/organisations/{organisationNumber}/registrations/{registrationNumber}`

| Window                              | Endpoint                                                                              | `type`                                  | Beside                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------- |
| Registered-only summary log uploads | `GET B/summary-log-upload-windows/{year}`                                             | `registeredOnlySummaryLogUploadWindows` | The upload address `B/summary-logs/{year}`               |
| Accredited summary log uploads      | `GET B/accreditations/{year}/summary-log-upload-window`                               | `accreditedSummaryLogUploadWindows`     | The upload address `B/accreditations/{year}/summary-log` |
| Registered-only report submissions  | `GET B/report-submission-windows/{year}`                                              | `registeredOnlyReportSubmissionWindows` | The reports at `B/reports/{year}/…`                      |
| Accredited report submissions       | `GET B/accreditations/{year}/report-submission-window`                                | `accreditedReportSubmissionWindows`     | The reports at `B/accreditations/{year}/reports/…`       |
| PRN issuing and December waste      | `GET B/accreditations/{year}/prn-windows`, with members `issuing` and `decemberWaste` | `prnWindows`                            | The accreditation's PRNs                                 |

A window for a year after the latest open year returns 404.

Each window is open or closed, and a closed window says why:

| State                                | Shape                                                                         |
| ------------------------------------ | ----------------------------------------------------------------------------- |
| Open                                 | `{ "status": "open", "lastDay": "2027-02-27" }`                               |
| Closed, deadline passed              | `{ "status": "closed", "reason": "deadlinePassed", "lastDay": "2027-02-27" }` |
| Closed, not started (December waste) | `{ "status": "closed", "reason": "notStarted", "firstDay": "2026-12-01" }`    |

`status` and `reason` are open enumerations. A client treats any status other than `open` as closed. Dates are inclusive, in UK time.

Summary logs, accredited, on 1 March 2027:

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

Reports, registered-only, on 1 March 2027:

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

PRNs, on 20 November 2026:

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

The frontend reads the window beside the address it already links to, so it never works out whether the registered-only or accredited window applies.

- One domain function per window, in the module that owns the rule, decides its state. The resource and the write refusal both call it.
- A refused write returns `409` with a fixed `code` per activity (`SUMMARY_LOG_UPLOADS_CLOSED`, `REPORT_SUBMISSIONS_CLOSED`, `RELEVANT_YEAR_CLOSED`) and `meta` holding `reason` and the date.
- `prns.open` and `december-prn-eligibility` are retired by expand and contract once the frontend reads `prn-windows`.
- PAE-2106 builds the two summary log windows, PAE-2353 the report windows, and PAE-2018 or a later story the PRN windows.
- A deadline that needs a closed-state journey test before it really passes gets a lower-environment date override and its own journey test matrix leg, both retired once the deadline passes.

## Alternatives considered

### Add the state to the organisation view

Add a field per activity to each registration and accreditation in `GET /organisations/{organisationNumber}`, the way PRN issuing is served today as `prns.open`. Rejected. That response is a view of organisations, registrations and accreditations, which are moving out of re-ex ([ADR 0061](0061-structure-of-epr-backend-modules.md)). The closing rules are re-ex's own and belong to summary logs, reports and PRNs. Every caller of the view, the admin frontend included, would also pay for working out every rule.

### One endpoint for every activity

A single `GET B/years/{year}` returning the summary log, report and PRN state together. Rejected. It mirrors the registration page in the frontend (headed "Choose a task", with a card for each activity) rather than the domain, and one route would depend on three modules.

### A field on the reports calendar

Add the report submission state to the existing `GET B/reports/{year}/calendar`, which already holds the reporting periods and due dates for a year. Rejected. It would be the only window served differently from the others, on a route that is not JSON:API.

### One summary log window with a member per kind

A single `GET B/summary-log-upload-windows/{year}` with `registeredOnly` and `accredited` members. Rejected. The registration page links to one upload address, chosen by whether the accreditation is active, so it would have to repeat that choice to pick a member, and the two choices could disagree.

## Consequences

### Advantages

- Each rule lives beside its type, so the page and the refusal cannot disagree.
- New closing reasons, such as the annual report, can be added without breaking clients.
- A year that is both registered-only and accredited has a window for each, with no lookup in the frontend.

### Disadvantages

- The registration page in the frontend makes up to three calls instead of one.
- Summary logs and reports each have two window types, one for registered-only and one for accredited.
- `prns.open` and `december-prn-eligibility` live on until the frontend moves over.
