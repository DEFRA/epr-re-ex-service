# 63. Eventual consistency in epr-backend

Date: 2026-12-07

## Summary

- **Problem:** epr-backend reads from MongoDB secondaries, which lag the primary. Reads made straight after a write have failed in production, and the fixes so far moved those reads to the primary, one path at a time.
- **Decision:** epr-backend keeps reading from secondaries and is built to be eventually consistent. Code does not read back what it has just written. A read that must see an earlier write waits for that write's version. A check that guards a write moves into the write, as a conditional write or a unique index, not into a fresher read.
- **Testing:** every in-memory adapter lags every write, so a read that expects to see a write it has not waited for fails a test rather than production.
- **Accepted cost:** reads that no write depends on, such as lists, can be a few seconds out of date.

## Status

Accepted (2026-12-09).

| ADR                                                                 | Title                                  | Relationship                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [0023](0023-hybrid-seed-data-strategy-for-non-prod-environments.md) | Hybrid seed data strategy              | Generalises: the minimum-version read its aside describes for seeding becomes the way every read that must see an earlier write is made.                                                                                                                                                                                                          |
| [0037](0037-summary-log-row-states-with-membership.md)              | Summary-log row states with membership | Relies on: row states are immutable and content-addressed, so they carry no version of their own.                                                                                                                                                                                                                                                 |
| [0042](0042-stale-reports-on-prn-cancellation.md)                   | Stale reports on PRN/PERN cancellation | Qualifies: the PRN-cancelled flag stays a synchronous write, but the operator's next page load reads a secondary and may not show it for a few seconds. A write from that page still fails, because setting the flag moves the report's version, but for those few seconds it fails as a plain version conflict rather than with the stale error. |

## Context

epr-backend's MongoDB client reads with the `secondary` read preference, the default of `mongo.mongoOptions.readPreference` in its `config.js`. Writes go to the primary, and each secondary applies them a little later. Production secondary lag averaged 0.5 to 0.7 seconds between 6 November and 4 December 2026, and peaked at 3 to 4 seconds. The readings were in whole seconds, taken once a minute. The driver chooses a secondary for each query, so two reads in a row can come from nodes that have reached different points.

Code that assumes a read sees the latest write fails when the read lands on a lagging secondary:

- **Validation read back the row states it had just written**. It failed when some were missing, and its retry then found the rows already written and failed permanently. Production logs show this six times between 27 October and 3 December 2026, and two of those operators had to upload again.
- **Submission's stale-file check can miss a file submitted moments before**. The check reads the latest submitted summary log for the registration. If it misses one, the older file is not superseded and commits over the newer one, with nothing logged. The check missed in 10 to 12 runs out of 20 on a three-node replica set with one secondary held behind.
- **Two deliveries of one validate message can both pass the one-state-per-row check**. Validation reads the row states the summary log already holds, then writes. Nothing stops another attempt writing in between, so both can store a state for the same row, and the credit and the export then see two. This happens on the primary as well as on a secondary.

Tests did not catch any of these. Every MongoDB test runs against a single server, so a read there always sees the last write. Most in-memory adapters make a write readable at once. The summary logs and organisations adapters lag updates until the next tick, but not inserts.

The fixes so far read from the primary. A shared `FROM_PRIMARY` read option is used by the row-state write's one-state-per-row check, by the organisation updates that link, unlink and replace users, and by the overseas site match decisions repository. The organisations repository also has a second tactic. Its `findById` and `findByOrganisationNumber` take a `minimumVersion` and retry until the document reaches it, which ADR-0023 mentions for seeding. No ADR covered lag, so the choice between the two was made path by path.

## Decision

### Reads go to secondaries

epr-backend keeps the `secondary` read preference and is built to be eventually consistent. No read sets a primary read preference, for one path or for the whole service. Every read is written on the understanding that it may return data older than the latest write, including a write the same request made a moment before.

### Each read follows one of three patterns

What depends on a read decides which pattern it follows:

1. A read of an earlier write, such as the caller's own, waits for that write's version.
2. A check that guards a write moves into the write, as a conditional write or a unique index, never into a fresher read.
3. Any other read, which no write depends on, accepts bounded staleness.

### Do not read back what you have just written

A write to a single versioned document always returns its new version. Where its caller needs the document, the write also returns the document as written, from the same call, as `findOneAndUpdate` does when it returns the document after the update. A caller never reads back what it wrote. So every versioned write has one pattern: the version always comes back, and the document comes back with it where the caller uses it. A conditional write gives its answer from the same call too. The summary logs repository's move to `SUBMITTING` works this way: one conditional write says whether the log existed and whether it was validated, and no read follows that could lag behind it. A write that changes many documents, such as flagging reports stale, returns what its caller needs without reading it back.

### A read that must see an earlier write waits for its version

Some reads must see an earlier write, such as a later step of the same request or a command the write queued. Each of these reads waits for the version of the write it must see:

1. A versioned write is a compare-and-set on the document's `version`, and returns the new version.
2. The caller passes that version to whatever reads next, in the call or in the queued message.
3. The read retries until the document it finds is at that version or later. It backs off between attempts for about 5 seconds in all, and then fails with a consistency timeout and logs it.

A document that is still missing when the budget runs out is a timeout too, not a "not found", because the caller holds its version and so knows it exists. The API answers a timeout with a 500, which a client can retry. In a queued command a timeout is not permanent, so the queue redelivers the message up to its receive limit, as it does for any transient error. Once the read has found the document at the version it waited for, a compare-and-set at that version that fails means a later version, so the answer is a conflict.

One shared minimum-version read makes these reads, with the 5-second budget. The logged timeouts show whether the budget needs tuning.

### An immutable, content-addressed document needs no version

A document whose content never changes once written, and which is identified by that content, carries no version of its own. A summary-log row state is one (ADR-0037): its data never changes, and its list of summary logs only gains entries. A reader that must see a whole set of such documents has no version to wait for, so how it knows it has the whole set is open.

### A check that guards a write moves into the write

A check made by reading before a write is not safe on any node, because two writers can both read before either writes. So the write enforces the check itself, as a conditional write or a unique index, and a read before it can only fail early. Over HTTP, an existing write sends the version it was based on in its body and gets 409 Conflict when stale. A new endpoint sends it in `If-Match` and gets 412 Precondition Failed.

Appends to the waste balance ledger work this way today. The fold reads from a secondary, and a unique index on the ledger slot refuses an append at a slot already taken, so an append that does not follow the ledger's latest event fails with a slot conflict. One state per row in a summary log would be held the same way, by a unique index that refuses a second state, whatever the check before the write saw.

The slot index does not show that everything the decision read was as new as the event the append follows. A ledger read that was older, whether inside the fold or after it, can miss an event, and the append can then take a free slot with a wrong balance. So every ledger read behind a decision must wait until it has reached the event the append follows. The query that returns the data must itself show that it has, because a separate check can go to a different secondary. The slot index remains the guard, and this requirement sits beside it so that the decision misses nothing up to that slot.

### Reads that no write depends on accept bounded staleness

A read that no write depends on waits for no version, so it is as old as the secondary it reads. Examples are an admin list and a CSV export. A fetch by key can be one too: straight after a create, it can answer "not found" for a few seconds, but the create already returned the new document's version, and the document as written where its caller needs it. Replication lag bounds its staleness, and nothing enforces a limit on that lag. It was 3 to 4 seconds at worst in the readings above, so a user who has just made a change may not see it in a list for a few seconds.

### In-memory adapters lag every write

A repository port allows a read to miss an earlier write, but does not require it. An adapter may make a write readable at once, and no caller may rely on that. Every in-memory adapter that stands in for a MongoDB repository serves its reads from a copy of its data, through one shared lagging store, and every write, insert or update, leaves that copy behind. The copy catches up only when a reader waits for a write's version or a test releases it, never after a set delay, so a wait between the write and the read cannot hide a miss. A read that expects to see a write it has not waited for then fails any test that runs it against an in-memory adapter, even across a timer or a queue hop. A test releases the copy to arrange setup that had already settled before the behaviour under test. Where a test instead releases it to stand for time passing between two requests, the test names that assumption, because the code could in principle fail without it, and no code relies on it. A conditional write or a unique index in an in-memory adapter checks the current data, not the lagging copy, as the database does. A shared contract test proves that a repository's versioned write is readable, through the shared minimum-version read, at the version the write returns. A repository that uses the shared read runs it.

## Considered alternatives

**Read from the primary on each path that must see a write (the current fixes).** Each path is found only when it fails in production, because no test shows a missed one. A primary read does not make a check before a write safe either, because two writers can both read before either writes. Rejected.

**Read everything from the primary.** This removes lag from every read, at the cost of putting all read load on one node. It leaves the concurrent writes unsafe in the same way, and it leaves the code assuming a consistency that the tests never check. Rejected.

**Use MongoDB causally consistent sessions.** With majority read and write concerns, a causally consistent session reads its own writes on any secondary, and its operation time can be passed across the queue to the command that follows. Writes already have majority write concern by default, but every read would need majority read concern, every repository port would take a session, and every queued command would carry the cluster and operation times. The versions this ADR waits for are already on the documents that need them. Rejected.

**Leave a failed read to the queue's redelivery.** A command that fails on a stale read could be retried by redelivery. The retry meets the same lag, or, as validation's row-state read-back did, finds its own earlier writes and fails permanently. Redelivery still follows a wait that times out, but only after the wait. Rejected.

**Keep the lag inside the MongoDB adapter.** Lag is a property of MongoDB, so the port could hide it behind a call that writes a document and returns it, with only the MongoDB adapter waiting for the version. The port would then carry no minimum version, and the in-memory adapters would need no lag. But while the port also offers a separate write and read, code can still write and then read without waiting, which is where the current bugs come from. Hiding the lag would move those bugs into the one adapter the tests do not exercise, so they would again be found in production. A read in a later request or a queued command would still have to name the version it needs. This ADR instead lets the port be eventually consistent without requiring it, and makes the in-memory adapters lag, so a test catches code that does not allow for it. A higher-level call could still sit beside the versioned read later. Rejected.

## Consequences

### Positive

- **One way to handle lag.** Shared helpers carry it, rather than a choice made for each path.
- **A missed case fails a test.** The lagging in-memory adapters show it in a test rather than in production.
- **A naive read after a write fails a test.** Nothing stops code reading straight after its own write. Because the port allows lag, the in-memory adapters lag too, so that mistake fails a test rather than showing up in production.
- **Reads stay spread across the secondaries.**

### Negative

- **A read that must see a write can wait.** It waits up to about 5 seconds, and then fails with a 500.
- **Versions travel from the write to the read.** A versioned write's caller passes the version on, across the queue where the next read is in a command.
- **Lists can briefly leave out a change the user has just made.**
- **The port carries a property of MongoDB.** Callers pass minimum versions, and the in-memory adapters imitate a lag they do not have.
