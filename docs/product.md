# Product Positioning

Ctx is a deterministic, agent-agnostic context control CLI for software
repositories. It maintains a thin graph of important project claims, their
source anchors, and their hard dependencies so developers and coding agents can
retrieve relevant context before a change and identify context that requires
review after a change.

Ctx also carries a repo-local agent skill at `.ctx/agent/SKILL.md` so a coding
agent can discover the expected workflow without ctx becoming tied to one agent
runtime.

Ctx does not contain an LLM, infer semantic truth, replace source code, or store
an exhaustive description of a repository. Agents and humans propose and
review claims; ctx deterministically validates the graph, fingerprints watched
evidence, propagates unresolved impact, and provides CI exit behavior.

The primary users are developers working with one or more coding agents. The
repository remains the unit of ownership and Git remains the review and history
mechanism.
