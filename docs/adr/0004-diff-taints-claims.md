# ADR 0004: Diffs Taint Claims

`ctx diff` reports claims impacted by changed source anchors.

The command does not decide semantic truth. If an anchored file changes, the
directly anchored claim becomes impacted for that diff. Claims depending on that
claim through hard dependency edges are also impacted.

