# 65. Generate epr-backend API specs from its routes

Date: 2026-12-11

## Summary

- **Problem:** the hand-written `internal-api.yaml` in this repo drifts from the routes epr-backend actually serves.
- **Decision:** epr-backend generates one OpenAPI 3.0 document from its Joi route definitions, commits it as `openapi/v1.json` and serves it at `/openapi/v1.json` for the [CDP API Hub](https://portal.cdp-int.defra.cloud/documentation/how-to/api-hub.md). `internal-api.yaml` is deleted. The hand-written `external-manage-prns.yaml` stays as the contract promised to RPD.
- **Accepted cost:** routes without a Joi response schema are documented without a response shape until they gain one.

## Status

Proposed

## Context

epr-backend already registers `hapi-swagger`, which builds a spec from each route's Joi validation, but only serves it at `/swagger` in development and in Swagger 2.0. Nothing in the repo records it, so the hand-written `internal-api.yaml` became the reference and fell out of step with the code.

The CDP API Hub lists a service's API docs once the service opts in through `cdp-tenant-config`. It reads one OpenAPI document per service, from an unauthenticated relative URL on the running service, in each environment.

## Decision

- epr-backend writes one OpenAPI 3.0 JSON document, `openapi/v1.json`, covering every route tagged `api`, the RPD routes included.
- The document is generated from a server that registers routes only, with dev endpoints off and every route-gating feature flag on. It documents what the code can serve, not what any environment has enabled.
- The pre-commit hook regenerates and stages the file. A test fails if the committed file differs from what the code generates.
- epr-backend serves the committed file, unauthenticated, at `/openapi/v1.json` in every environment, and opts in to the API Hub with that URL. `hapi-swagger` and `/swagger` stay development-only.
- `external-manage-prns.yaml` stays hand-written in this repo. It carries the descriptions, examples and stability RPD relies on. The generated document shows what the code does; a difference between the two is a defect to resolve, not a reason to change the contract silently.

## Consequences

- About 33 routes have no Joi response schema, so their responses have no shape in the generated document. Adding response schemas turns on response validation, a behaviour change left to PAE-2372.
- Descriptions and examples belong in the Joi schemas (`description`, `example`, `notes`) if they are to appear in the generated document.
- The route list and request shapes of every API route are readable without authentication by anything that can reach epr-backend. The API Hub itself is VPN-only.
