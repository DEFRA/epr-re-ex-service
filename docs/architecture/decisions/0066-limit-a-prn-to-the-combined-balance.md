# 66. Limit a PRN to the lower of its pool and the combined balance

Date: 2026-12-18

## Status

Accepted. Amends [ADR-0049](./0049-december-waste-prns.md). Decided in [PAE-2380](https://eaflood.atlassian.net/browse/PAE-2380).

## Context

ADR-0049 limited a PRN to its pool alone, so that a December PRN backed by December tonnage was not refused when the non-December pool went negative. That let the combined balance go below zero: with December at 10t and non-December at −11t, a 10t December raise took the combined balance to −11t.

[PAE-2380](https://eaflood.atlassian.net/browse/PAE-2380) confirmed the rule: a PRN can never take the combined balance below zero. This matches reprocessors on output, who have one balance.

## Decision

A PRN is limited to the lower of two figures: its pool and the combined balance of both pools.

| Command                         | Pool figure                                 | Combined figure   |
| ------------------------------- | ------------------------------------------- | ----------------- |
| `prn-created`, `pool: december` | `decemberAvailableAmount`                   | `availableAmount` |
| `prn-created`, `pool: general`  | `availableAmount − decemberAvailableAmount` | `availableAmount` |
| `prn-issued`, `pool: december`  | `decemberAmount`                            | `amount`          |
| `prn-issued`, `pool: general`   | `amount − decemberAmount`                   | `amount`          |

- The tonnage must not exceed either figure.
- The combined figure is lower only when the other pool is negative. With both pools at zero or above, the pool figure binds.
- Without a December portion the two figures are equal, so nothing changes for those accreditations.

A refused raise has one of two causes: its pool or the combined balance. The frontend knows the pool but not which figure was lower, so the refusal says which. The 409 keeps its `INSUFFICIENT_AVAILABLE_BALANCE` code and adds `exceededBalance: 'pool' | 'combined'`.

## Consequences

- No PRN takes the combined balance below zero.
- December sent-on tonnage still stays in the December pool, which counts credits only. An operator can raise December PRNs against it only as far as the combined balance covers them.
