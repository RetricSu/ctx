# ADR 0002: Claims, Not Notes

The smallest accepted context unit is an atomic claim.

Free-form notes and broad summaries are useful while thinking, but they are too
blurry to validate and too noisy to retrieve. A claim has an id, type,
statement, optional rationale, lifecycle, CI policy, source anchors, and graph
edges. Suspect or impacted health is derived rather than authored into a claim.
