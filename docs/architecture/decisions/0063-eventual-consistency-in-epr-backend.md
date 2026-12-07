# 63. Eventual consistency in epr-backend

Date: 2026-12-07

## Summary

- **Problem:** epr-backend reads from MongoDB secondaries, which lag the primary. Reads made straight after a write have failed in production, and the fixes so far moved those reads to the primary, one path at a time.
- **Decision:** epr-backend keeps reading from secondaries and is built to be eventually consistent. Code does not read back what it has just written. A read that must see an earlier write waits for that write's version. A summary log holds one state per row because a unique index refuses a second, not because a read checked first.
- **Testing:** every in-memory adapter lags every write, so a read that expects to see a write it has not waited for fails a test rather than production.
- **Accepted cost:** reads that no write depends on, such as lists, can be a few seconds out of date.

## Status

Proposed.

| ADR                                                                 | Title                                    | Relationship                                                                                                                                                                |
| ------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [0023](0023-hybrid-seed-data-strategy-for-non-prod-environments.md) | Hybrid seed data strategy                | Generalises: the minimum-version read its aside describes for seeding becomes the way every read that must see an earlier write is made.                                    |
| [0037](0037-summary-log-row-states-with-membership.md)              | Summary-log row states with membership   | Relies on: row states are immutable and content-addressed, so they carry no version of their own.                                                                           |
| [0058](0058-validation-writes-summary-log-row-states.md)            | Validation writes summary-log row states | Clarifies: a summary log holds one state per row because a unique index refuses a second, not because the check validation makes before its write sees every earlier write. |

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

epr-backend keeps the `secondary` read preference and is built to be eventually consistent. No read sets a primary read preference, for one path or for the whole service, and the `FROM_PRIMARY` option goes. Every read is written on the understanding that it may return data older than the latest write, including a write the same request made a moment before.

Each read that uses `FROM_PRIMARY` today moves as follows:

| Read                                                         | Moves to                                                                                                  |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| The row-state write's one-state-per-row check                | Still runs, but a unique index holds the rule, as below.                                                  |
| The organisation updates that link, unlink and replace users | Wait for the organisation at the version the client sent or later, then answer a conflict if it is later. |
| The overseas site match decisions list and fetch by key      | Accept bounded staleness, as below.                                                                       |

### Do not read back what you have just written

A caller that has just written a document already holds what it wrote. So a write returns what its caller needs next: the new version, the document as written, or, for a conditional write, the document as it stood before. `findOneAndUpdate` gives the last of these in the same round trip. The summary logs repository's move to `SUBMITTING` works this way: one conditional write says whether the log existed and whether it was validated, and no read follows that could lag behind it.

### A read that must see an earlier write waits for its version

Some reads must see an earlier write, such as a later step of the same request or a command the write queued. Each of these reads waits for the version of the write it must see:

1. A versioned write is a compare-and-set on the document's `version`, and returns the new version.
2. The caller passes that version to whatever reads next, in the call or in the queued message.
3. The read retries until the document it finds is at that version or later. It backs off between attempts for about 5 seconds in all, and then fails with a consistency timeout and logs it.

A document that is still missing when the budget runs out is a timeout too, not a "not found", because the caller holds its version and so knows it exists. The API answers a timeout with a 500, which a client can retry. In a queued command a timeout is not permanent, so the queue redelivers the message up to its receive limit, as it does for any transient error.

The organisations repository's minimum-version read is the pattern today. Its budget of 20 attempts 25 ms apart gives up after about half a second, which observed lag exceeds, and it answers "not found" for a document it never sees. It becomes one shared helper with the 5-second budget, and every repository uses that helper. The logged timeouts show whether the budget needs tuning.

### An immutable, content-addressed document needs no version

A document whose content never changes once written, and which is identified by that content, carries no version of its own. A summary-log row state is one (ADR-0037): its data never changes, and its list of summary logs only gains entries. The version goes on whatever owns the set: a reader that must see a summary log's row states waits for the summary log at the version that recorded them.

That wait is not enough by itself, because the next query can land on a staler secondary than the one that answered for the summary log, and miss some of its row states. Validation's read of the previous year's linked rows is such a read today, and the write that follows depends on it. How a read of a set makes sure it has every member, whether it reads the whole set or picks rows by id or period, is to be decided separately.

### A unique index holds one state per row

A summary log holds one state per row because a unique index refuses a second. The index is to be added. It covers the ledger, the waste record type, the row id and the summary log ids, and a duplicate key surfaces as the existing row-state conflict error. The check validation makes before its write (ADR-0058) still runs, but one state per row no longer depends on what that check reads. ADR-0058's rule for a retry is unchanged. Redelivery and overlapping deliveries of a validate message both reach that check, so no rule about retries could make it safe.

The write stores each row separately, so a duplicate key on one row leaves the attempt's other rows stored. Two overlapping deliveries can each store some rows and then both fail on the other's. The summary log then holds one state per row, but from two attempts. The conflict error is not permanent, so the queue redelivers the message, and ADR-0058's retry rule then fails validation permanently because rows already carry the summary log's id. The operator uploads again. The repository no longer promises that a conflict rejects before anything is stored.

### Submission's stale-file check does not read from the primary

Submission's stale-file check can miss a file submitted moments before. Its fix must not read from the primary. This ADR does not choose how it is fixed.

### Reads that no write depends on accept bounded staleness

A read that no write depends on waits for no version, so it is as old as the secondary it reads. Examples are an admin list, a CSV export and the overseas site match decisions list. A fetch by key is one too, such as an overseas site match decision: straight after it is created, a fetch can answer "not found" for a few seconds, but the create already returned the decision. Replication lag bounds its staleness, and nothing enforces a limit on that lag. It was 3 to 4 seconds at worst in the readings above, so a user who has just made a change may not see it in a list for a few seconds.

### In-memory adapters lag every write

Every in-memory repository adapter serves its reads from a copy of its data, through one shared lagging store, and every write, insert or update, leaves that copy behind. The copy catches up only when a reader waits for a write's version or a test releases it, never after a set delay. A read that expects to see a write it has not waited for then fails any test that runs it against an in-memory adapter, even across a timer or a queue hop. Today's adapters catch up on the next tick, so any wait between the write and the read hides the miss. A shared contract test proves that a repository's versioned write is readable, through the shared minimum-version read, at the version the write returns. A repository joins by running it.

## Considered alternatives

**Read from the primary on each path that must see a write (the current fixes).** Each path is found only when it fails in production, because no test shows a missed one. A primary read does not make a check before a write safe either, because two writers can both read before either writes. Rejected.

**Read everything from the primary.** This removes lag from every read, at the cost of putting all read load on one node. It leaves the concurrent writes unsafe in the same way, and it leaves the code assuming a consistency that the tests never check. Rejected.

**Use MongoDB causally consistent sessions.** With majority read and write concerns, a causally consistent session reads its own writes on any secondary, and its operation time can be passed across the queue to the command that follows. Every read and write would need majority concerns, every repository port would take a session, and every queued command would carry the cluster and operation times. The versions this ADR waits for are already on the documents that need them, and the organisations adapters already wait for one. Rejected.

**Leave a failed read to the queue's redelivery.** A command that fails on a stale read could be retried by redelivery. The retry meets the same lag, or, as validation's row-state read-back did, finds its own earlier writes and fails permanently. Redelivery still follows a wait that times out, but only after the wait. Rejected.

## Consequences

### Positive

- **One way to handle lag.** Shared helpers carry it, rather than a choice made for each path.
- **A missed case fails a test.** The lagging in-memory adapters show it in a test rather than in production.
- **One state per row holds under concurrent validations.** The unique index refuses a second state, whatever the check before the write saw.
- **Reads stay spread across the secondaries.**

### Negative

- **A read that must see a write can wait.** It waits up to about 5 seconds, and then fails with a 500.
- **Versions travel from the write to the read.** A versioned write's caller passes the version on, across the queue where the next read is in a command.
- **Lists can briefly leave out a change the user has just made.**
- **Tests that relied on seeing a write at once must wait for its version or be rewritten.** The organisations contract test that expects a 404 for a document never seen expects a timeout instead.
- **The unique index cannot be built while any summary log holds two states for one row.**
- **Two overlapping validations can both fail,** leaving the operator to upload again.

## Out of scope

- **A secondary that rejoins minutes behind after a restart,** as one did on 25 November 2026. The 5-second budget does not cover it, and a read that times out fails with a 500. Asking CDP for infrastructure changes is out of scope too.
- **Whether a waste balance decision can rest on ledger reads older than the fold's head.** That is being checked separately.
