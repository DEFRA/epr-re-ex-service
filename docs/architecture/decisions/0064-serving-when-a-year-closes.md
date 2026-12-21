# 64. Serving when a year closes for each activity

Date: 2026-12-11

## Status

Accepted

## Context

From 2027, an operator's year closes at different times for different activities. Each date is returned by one domain function, so a change to a date touches only that function.

| Activity                 | Open for 2026                                                          | Rule owned by | Confirmed by the business                                                                               |
| ------------------------ | ---------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------- |
| Issuing PRNs and PERNs   | Until 31 January 2027                                                  | PRNs          | Not yet                                                                                                 |
| Declaring December waste | 1 December 2026 to 31 January 2027                                     | PRNs          | Not yet                                                                                                 |
| Uploading summary logs   | Until 27 February 2027 (accredited) or 20 March 2027 (registered-only) | Summary logs  | Not yet. Accredited may be the end of February ([ADR 0060](0060-cross-year-linked-summary-log-rows.md)) |
| Submitting reports       | Same as summary logs                                                   | Reports       | Not yet                                                                                                 |

Each later year follows the same pattern, a year on.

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

| Window                              | Endpoint                                                                                  | `type`                            | Sits beside                                         |
| ----------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------- |
| Registered-only summary log uploads | `GET B/summary-log-upload-windows/{year}`                                                 | `summaryLogUploadWindows`         | `B/summary-logs/{year}`                             |
| Accredited summary log uploads      | `GET B/accreditations/{year}/summary-log-upload-window`                                   | `summaryLogUploadWindows`         | `B/accreditations/{year}/summary-log`               |
| Registered-only report submissions  | `GET B/report-submission-windows/{year}`                                                  | `reportSubmissionWindows`         | `B/reports/{year}/…`                                |
| Accredited report submissions       | `GET B/accreditations/{year}/report-submission-window`                                    | `reportSubmissionWindows`         | `B/accreditations/{year}/reports/…`                 |
| PRN issuing                         | `GET B/accreditations/{year}/packaging-recycling-notes/issuing-window`                    | `prnIssuingWindows`               | `B/accreditations/{year}/packaging-recycling-notes` |
| December waste declarations         | `GET B/accreditations/{year}/packaging-recycling-notes/december-waste-declaration-window` | `decemberWasteDeclarationWindows` | `B/accreditations/{year}/packaging-recycling-notes` |

- The registered-only and accredited windows of an activity share one `type`. Their ids differ: `500001/R26ENG0001/2026` for registered-only, `500001/R26ENG0001/accreditations/2026` for accredited, as incomplete loads does.
- A window returns `404` wherever its write is refused for any reason other than the window being closed.

### States

A window is either open or closed. A closed window says why. Every state carries the window's `period`.

| State                                         | Example (December waste)                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Open                                          | `{ "status": "open", "period": { "from": "2026-12-01", "to": "2027-01-31" } }`                               |
| Closed, deadline passed                       | `{ "status": "closed", "reason": "deadlinePassed", "period": { "from": "2026-12-01", "to": "2027-01-31" } }` |
| Closed, not started yet (December waste only) | `{ "status": "closed", "reason": "notStarted", "period": { "from": "2026-12-01", "to": "2027-01-31" } }`     |

- `period` uses the same `from` and `to` names as the organisation read model. Only December waste has a `from`. The other windows carry only `to`.
- The December waste start can be overridden in lower environments, today to the minute (`DECEMBER_WASTE_WINDOW_START`). That override becomes date-only, so `from` is always a whole day. Every value set today is already midnight.
- `status` and `reason` are open enumerations, so new values can be added later.
- A client treats any status other than `open` as closed.
- Dates are calendar days in UK time, and `from` and `to` are both inclusive. Every `to` falls in GMT, so a check in UTC gives the same answer.
- `status` is worked out from the server clock when the window is requested. Window responses send `Cache-Control: no-store`, so no cached `status` outlives a deadline.
- A page shown just before a deadline can still get a refusal on submit. The frontend shows the refusal's message.

### Examples

Accredited summary log uploads, on 1 March 2027:

```jsonc
// GET /organisations/500001/registrations/R26ENG0001/accreditations/2026/summary-log-upload-window
{
  "data": {
    "type": "summaryLogUploadWindows",
    "id": "500001/R26ENG0001/accreditations/2026",
    "attributes": {
      "status": "closed",
      "reason": "deadlinePassed",
      "period": { "to": "2027-02-27" }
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
    "type": "reportSubmissionWindows",
    "id": "500001/R26ENG0001/2026",
    "attributes": { "status": "open", "period": { "to": "2027-03-20" } },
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

PRN issuing, on 1 February 2027:

```jsonc
// GET /organisations/500001/registrations/R26ENG0001/accreditations/2026/packaging-recycling-notes/issuing-window
{
  "data": {
    "type": "prnIssuingWindows",
    "id": "500001/R26ENG0001/2026",
    "attributes": {
      "status": "closed",
      "reason": "deadlinePassed",
      "period": { "to": "2027-01-31" }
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
      "self": "/organisations/500001/registrations/R26ENG0001/accreditations/2026/packaging-recycling-notes/issuing-window"
    }
  }
}
```

December waste declarations, on 20 November 2026:

```jsonc
// GET /organisations/500001/registrations/R26ENG0001/accreditations/2026/packaging-recycling-notes/december-waste-declaration-window
{
  "data": {
    "type": "decemberWasteDeclarationWindows",
    "id": "500001/R26ENG0001/2026",
    "attributes": {
      "status": "closed",
      "reason": "notStarted",
      "period": { "from": "2026-12-01", "to": "2027-01-31" }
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
      "self": "/organisations/500001/registrations/R26ENG0001/accreditations/2026/packaging-recycling-notes/december-waste-declaration-window"
    }
  }
}
```

A refused accredited summary log upload, on 1 March 2027:

```jsonc
// POST /organisations/500001/registrations/R26ENG0001/accreditations/2026/summary-log
// 409 Conflict
{
  "errors": [
    {
      "status": "409",
      "code": "summary-log-uploads-closed",
      "title": "Summary log uploads for this year have closed",
      "meta": { "reason": "deadlinePassed", "period": { "to": "2027-02-27" } }
    }
  ]
}
```

### How it fits together

- **One rule per window.** A single domain function, in the module that owns the rule, decides whether the window is open. The window and the write refusal both call it, so they always agree on the deadline.
- **Other refusals stay as they are.** A window says whether the year is still open for an activity. It does not say why a registration may not make the write. For example, creating a summary log is still refused with `422` when the registration is not active in the year, or the year has no templates. Its window is not found there.
- **No lookup in the frontend.** The frontend already links to either the registered-only or the accredited address. It reads the window beside that address.
- **Report pages.** Report pages read `B/reports/{year}/calendar`. Its `registeredOnly` and `accredited` parts each link to their report submission window, so the page follows the link of the part it shows instead of choosing again. Built in PAE-2353.
- **Refusals.** A write is checked when it is made, not when its page was opened. A refused write returns `409` with a JSON:API `errors` document. Each window has its own kebab-case `code`, and `meta` holds the `reason` and the `period`.

  | Window                      | Writes refused                                                                                                                                      | `code`                               | Today                                      |
  | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------ |
  | Summary log uploads         | Create, submit                                                                                                                                      | `summary-log-uploads-closed`         | Not refused                                |
  | Report submissions          | Create, update, change status, unsubmit, request resubmission, delete                                                                               | `report-submissions-closed`          | Not refused                                |
  | PRN issuing                 | Every write except RPD's accept and reject: create a draft, submit for authorisation, issue, discard, delete, cancel by the operator or a regulator | `relevant-year-closed`               | `RELEVANT_YEAR_CLOSED`, Boom body          |
  | December waste declarations | Create a PRN marked as December waste                                                                                                               | `december-waste-declarations-closed` | `DECEMBER_WASTE_NOT_DECLARABLE`, Boom body |

  PAE-2353 confirms the list of report writes.

- **Summary log submit.** Submit is the write that saves rows. Its address has no year, so it reads the year and accreditation stored on the log. A log created before the deadline and submitted after it is refused.
- **Upload-completed callback.** This is never refused, because CDP Uploader cannot act on a `409`. It only reaches a closed window when an upload starts before the deadline and finishes after it, which is rare and short-lived. It saves no rows, and the submit that follows is refused.
- **RPD's accept and reject.** These are never refused when a year closes (PAE-1981). The routes are `POST /v1/packaging-recycling-notes/{prnNumber}/accept` and `/reject`.

- **Retiring old fields.** By expand and contract, once the frontend and the admin frontend read the PRN windows and their refusals:
  - `prns.open` on the organisation view is removed
  - `windowOpen` on `december-prn-eligibility` is removed. `mode` stays: it depends on the accreditation type, not on a window
  - the PRN refusals move from their Boom bodies and capitalised codes to the shape above in one step, not by expand and contract: nothing in production is refused before 1 February 2027. The admin frontend keeps its generic cancellation error, since a regulator is refused only in the moments after the deadline
- **Journey tests.** If a closed state needs a journey test before the real deadline passes, it gets a date override in lower environments and its own matrix leg. Both are removed once the deadline passes.

### Who builds what

| Windows                     | Story    |
| --------------------------- | -------- |
| Summary log uploads         | PAE-2106 |
| Report submissions          | PAE-2353 |
| PRN issuing                 | PAE-2018 |
| December waste declarations | PAE-2018 |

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
- `prns.open`, `windowOpen` and the PRN refusals' Boom bodies stay until the frontend moves over.
- Refusal codes stay mixed across the API until the older ones are moved.
