# 61. Structure of epr-backend modules

Date: 2026-11-27

## Status

Proposed

Supersedes [ADR 0027](0027-modular-monolith-structure.md)

## Context

[ADR 0027](0027-modular-monolith-structure.md) proposed splitting epr-backend into modules within one deployable service, so that two teams could work in it without treading on each other. It drew modules by feature, so that each team could own some of them, put them under `src/modules/`, and left their public interface for later.

The reason for a boundary has changed since. What matters now is a clear boundary between responsibilities, and which service owns each kind of data, because some of the data in re-ex, the reprocessor and exporter service that epr-backend belongs to, is leaving it for other services, among them Reg Accred, the registration and accreditation service. Will Crossland set out where each kind of data ends up on Slack on 24 November 2026:

| Data                 | Owning service in the end                        |
| -------------------- | ------------------------------------------------ |
| Organisations        | Manage Account, or another service outside re-ex |
| Registrations        | Reg Accred                                       |
| 2026 accreditations  | Reg Accred                                       |
| 2027+ accreditations | Reg Accred                                       |

Overseas sites go to Reg Accred too, as both teams have agreed to explore. Everything else in epr-backend, such as waste records, waste balances, PRNs and operator reports, stays with re-ex, as [ADR 0056](0056-moving-to-read-only-view-of-organisations-registrations-and-accreditations.md) says.

## Decision

- **A module is a directory directly under `src/` that owns one responsibility, and everything that serves it.** That is its domain types and rules, the ports for its data and their adapters, its routes, and the application services and queue command handlers that serve it. A service that combines several modules' ports for one caller is built in the caller's module, and one that draws on several modules equally is a module of its own. Code with no domain owner, such as authentication, logging and the server setup, stays outside the modules.
- **Module boundaries follow who owns the data,** so that the code serving each kind of data sits behind one boundary. Code that serves or changes only registrations and accreditations sits in a module of its own, and code that edits an organisation as a whole sits with organisations. A port never mixes registrations or accreditations with other data. That splits the `OrganisationsRepository` port, which ADR 0056 kept every mutation on. The one exception is the [organisation read model](0052-organisation-read-model.md), which mixes them for reads only, as 0056 decided. When the ownership plan changes, the module boundaries follow it.
- **Other code reaches a module only through its named entry points,** and CI fails an import that reaches past them, including a JSDoc type import and a `vi.mock` path.
- **What a module offers other code is a port,** such as a repository or an application service. A module uses another module's capability only through its port.
- **Modules wire together through Hapi plugins that declare the ports they need.** The server setup picks each port's adapter, and a test server registers an in-memory one in its place.

How to build a module in this shape is in [`src/modules.md`](https://github.com/DEFRA/epr-backend/blob/main/src/modules.md) in epr-backend.

Whether each module exposes a single plugin, rather than a route plugin and one plugin for each adapter, is left open. One module trials a single plugin, and a later ADR records what the trial shows.

## Consequences

### Advantages

- **Clear boundaries make it easy to act when data moves.** The code that serves or changes only registrations and accreditations sits in a module of its own, behind its port, so whatever re-ex does with that code when they go to Reg Accred touches nothing outside that module.
- **A module controls its own data.** Other code can only ask it through a port, so a module can change its storage or its rules without breaking its callers.
- **A server missing a port that a plugin declares fails when it starts,** because Hapi checks every declared dependency at initialisation, rather than failing on a request.
- **Tests swap a port, not its internals,** so a test exercises the same wiring as production apart from the adapter.

### Disadvantages

- **Each module has more files,** with its plugins and up to three entry points.
- **The boundary is enforced in CI, not at runtime.** Hapi gives no plugin privacy, so any plugin can depend on any port by name.
- **This ADR sets no layering inside a module,** so nothing stops a module's domain rules importing its routes or adapters.
