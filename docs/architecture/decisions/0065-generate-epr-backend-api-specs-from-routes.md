# 65. Generate epr-backend API specs from its routes

Date: 2026-12-11

## Summary

- **Problem:** the hand-written `internal-api.yaml` in this repo drifts from the routes epr-backend actually serves.
- **Decision:** epr-backend generates OpenAPI 3.0 specs from its Joi route definitions and commits them at its repo root. `internal-api.yaml` is deleted. The hand-written `external-manage-prns.yaml` stays as the contract promised to RPD.
- **Accepted cost:** routes without a Joi response schema are documented without a response shape until they gain one.

## Status

Proposed

## Context

epr-backend already registers `hapi-swagger`, which builds a spec from each route's Joi validation, but only serves it at `/swagger` in development and in Swagger 2.0. Nothing in the repo records it, so the hand-written `internal-api.yaml` became the reference and fell out of step with the code.

## Decision

- epr-backend writes two files at its repo root, both OpenAPI 3.0 JSON:
  - `openapi.json`: every route tagged `api` except the external ones.
  - `openapi-external.json`: the routes authenticated with the `api-gateway-client` strategy, which RPD calls. The split follows the auth strategy, not the `external-api` tag, because that tag also changes a route's error responses and is not on every external route (PAE-2373).
- The specs are generated from a server that registers routes only, with dev endpoints off and every route-gating feature flag on. They document what the code can serve, not what any environment has enabled.
- The pre-commit hook regenerates and stages both files. A test fails if the committed files differ from what the code generates.
- Generating the specs changes no runtime behaviour. `/swagger` stays development-only.
- `external-manage-prns.yaml` stays hand-written in this repo. It carries the descriptions, examples and stability RPD relies on. `openapi-external.json` shows what the code does; a difference between the two is a defect to resolve, not a reason to change the contract silently.

## Consequences

- About 33 routes have no Joi response schema, so their responses have no shape in the generated spec. Adding response schemas turns on response validation, a behaviour change left to PAE-2372.
- Descriptions and examples belong in the Joi schemas (`description`, `example`, `notes`) if they are to appear in the generated spec.
