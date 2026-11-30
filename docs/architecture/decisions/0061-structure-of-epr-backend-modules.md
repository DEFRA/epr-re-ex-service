# 61. Structure of epr-backend modules

Date: 2026-11-27

## Status

Proposed

Supersedes [ADR 0027](0027-modular-monolith-structure.md)

## Context

[ADR 0027](0027-modular-monolith-structure.md) proposed splitting epr-backend into modules within one deployable service, so that two teams could work in it without treading on each other. It drew modules by feature, so that each team could own some of them, put them under `src/modules/`, and left their public interface for later.

This ADR replaces it with the target shape of every epr-backend module, so that anyone designing or reviewing a module knows what to build. Modules sit directly under `src/`, and other code reaches them only through named entry points. Their boundaries follow which service owns each kind of data, not which team works on it. That matters because some of the data in re-ex, the reprocessor and exporter service that epr-backend belongs to, is leaving it for other services.

## Decision

### A module owns one responsibility, and everything that serves it

A module is a directory directly under `src/`, such as `src/organisation-read-model/`. It owns:

- **its domain types** and the pure rules over them,
- **the ports for its data** and every adapter of each, such as MongoDB and in-memory,
- **its routes,**
- **the application services and queue command handlers that serve its responsibility.**

An application service or queue command handler that needs another module's data reads it through that module's port, and declares the port as a dependency. One that serves no single module's responsibility, because it draws on several modules equally, is a module of its own.

Domain vocabulary, such as a model's types or the format of a registration number, goes out through the owning module's public interface. Technical code with no domain owner, such as authentication, logging and the server setup, stays outside the modules. So a directory such as `src/common/`, `src/plugins/` or `src/server/`, which serves no domain responsibility of its own, is not a module.

### Module boundaries follow who owns the data

Re-ex is handing some of its data to other services, among them Reg Accred, the registration and accreditation service. Will Crossland set out where each kind of data ends up on Slack on 24 November 2026:

| Data                 | Owning service in the end                        |
| -------------------- | ------------------------------------------------ |
| Organisations        | Manage Account, or another service outside re-ex |
| Registrations        | Reg Accred                                       |
| 2026 accreditations  | Reg Accred                                       |
| 2027+ accreditations | Reg Accred                                       |

A module's boundary is drawn so that code leaves with the data it serves. That gives these rules:

- **Code that serves or changes only registrations and accreditations sits in a module of its own,** so it can leave for Reg Accred by deleting that module.
- **Code that edits an organisation as a whole,** such as a trading name change, sits with organisations.
- **A port serves data on one side of the line only.** The organisations port reads and writes organisations. Writes to registrations and 2026 accreditations go through a port in a module of their own. That splits the `OrganisationsRepository` port, which [ADR 0056](0056-moving-to-read-only-view-of-organisations-registrations-and-accreditations.md) kept every mutation on. Reads that need sight of accreditations go through the organisation read model, as 0056 decided.
- **Overseas sites go to Reg Accred,** which becomes the source of truth for every overseas site, as both teams have agreed to explore. Code that edits a site leaves with them, and re-ex reads the sites from Reg Accred, as it does 2027+ accreditations.
- **Re-ex reads 2027+ accreditations from Reg Accred** behind the [organisation read model](0052-organisation-read-model.md)'s port.

The `PUT` of `/v1/organisations/{id}` is an exception. It writes the whole organisation document, nested registrations and accreditations included, so it sidesteps every module's rules. It should hardly be used, and it sits with organisations.

Everything else in epr-backend, such as waste records, waste balances, PRNs and operator reports, stays with re-ex, as [ADR 0056](0056-moving-to-read-only-view-of-organisations-registrations-and-accreditations.md) says. When the ownership plan changes, the module boundaries follow it.

### Other code reaches a module only through its entry points

A module has up to three entry points, and each lists its exports by name:

- **`index.js`** is the public interface. It holds the module's types, including the type of each port it provides, and its pure rules. It loads no route, adapter or Hapi code.
- **`plugin.js`** holds the module's Hapi plugins and the rest of its server-side wiring, such as the command handlers a queue consumer registers. Only code in `src/server/`, `src/plugins/` and `src/test/` imports it.
- **`test-support.js`** holds the module's in-memory adapters, their plugins and its test builders, for other code's tests. It exports no real adapter. Only tests import it.

An import that reaches past a module's entry points fails CI, and that includes a JSDoc type import and a `vi.mock` path.

### What a module offers other code is a port

A port is a capability other code uses, such as a repository or an application service. A module's index and its port are one interface, split by role:

- **The port is how a caller asks the module to do something,** whether that is fetching, saving, sending or any other application service. Callers reach it from the request or from `server.app`.
- **`index.js` describes what those requests take and return.** It holds the module's types, its constants, and the rules that answer questions about a value of those types. Callers import it.

A module uses another module's capability only through its port, never through its adapter or its store. A capability that several modules need is a port of its owning module, with an application service in front where callers need more than storage. A service that combines several modules' ports for one caller serves that caller's responsibility, so it is built in the caller's module and is not a port of its own.

### Modules wire together through Hapi plugins that declare what they need

- **A module's routes are a route plugin.**
- **Each adapter of a port is a plugin of its own, named after the port.** It provides that port and nothing else, so Hapi refuses a server that registers two adapters of one port.
- **Each plugin declares the ports it needs.** Hapi checks them when the server initialises, so a server with a missing provider refuses to start rather than failing on a request.
- **The server setup makes the decisions.** It picks each adapter, reads config, and passes each plugin plain values. A plugin never reads config.
- **The test server registers a port's in-memory adapter** where production registers the MongoDB one. Tests replace a port, never anything built from it. A module's contract tests run its real adapter from inside the module, and that replaces nothing. A test outside the module that needs the real adapter uses a test server in `src/test/` that registers the module's plugins.
- **Code that runs beside the server, such as a migration runner, takes its ports from the started server's `server.app`.** It builds no adapter of its own.

The how-to for all of this, with the helpers that implement it, is [`src/modules.md`](https://github.com/DEFRA/epr-backend/blob/main/src/modules.md) in epr-backend. Each module's README says what the module serves and how it is laid out inside.

### Open question: one plugin per module

A module that offers routes and a port has a route plugin and one plugin for each adapter. The server setup registers the adapter, so the test server can register the in-memory one, and the route plugin does not care which.

A module could instead expose a single plugin that takes the adapter as an option, which would make the server setup one line per module. That plugin would then carry the adapter choice as well as the routes. It would also have to serve a module that offers only a port, and a server that wants a port without its routes.

This ADR leaves the question open. One module trials a single plugin, and a later ADR records what the trial shows.

### Open question: who reads a feature flag

A route plugin behind a feature flag is always registered, and takes the flag's value as an option. Whether the server setup reads every other flag and passes its value in, or a plugin may read a flag itself, is open. A later ADR records the answer.

## Consequences

### Advantages

- **Anyone designing or reviewing a module has one shape to build to.**
- **Code leaves with its data.** When registrations and accreditations go to Reg Accred, the code that serves only them goes by deleting a module.
- **A badly wired server fails when it starts,** because Hapi checks every declared dependency at initialisation.
- **Tests swap a port, not its internals,** so a test exercises the same wiring as production apart from the adapter.

### Disadvantages

- **Each module has more files,** with a plugin for each adapter and up to three entry points.
- **The boundary is enforced in CI, not at runtime.** Hapi gives no plugin privacy, so any plugin can depend on any port by name.
- **This ADR sets no layering inside a module,** beyond keeping routes, adapters and Hapi code out of `index.js`. A module's domain rules could import its routes or adapters by another path.

### Risks and mitigations

| Risk                                       | Mitigation                                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Modules drift from the shape as code lands | Each module is fenced in CI, and every module README points at `src/modules.md` for how to build the shape |
