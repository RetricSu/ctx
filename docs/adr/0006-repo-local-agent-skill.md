# Repo-local agent skill

Ctx initializes a repo-local agent skill at `.ctx/agent/SKILL.md`.

The skill gives coding agents a concise workflow for using ctx: check the graph,
inspect relevant claims before edits, run impact after edits, and only verify
claims that were reviewed against current evidence.

The skill is stored inside the repository so it can be reviewed with Git and can
travel with the context graph. It is not a global skill installation, and ctx
does not automatically edit `AGENTS.md`, `CLAUDE.md`, Cursor rules, or other
agent-specific entry files.
