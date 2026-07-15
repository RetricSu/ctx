# ADR 0001: Deterministic Core

`ctx` must not call an LLM from its core commands.

The CLI is infrastructure for context validity. Its results need to be
repeatable in local development, CI, and agent tool calls. An LLM may create a
candidate claim outside the core, but accepted graph validation, anchor checks,
verification snapshots, impact analysis, CI exit behavior, and dependency
propagation must be deterministic.
