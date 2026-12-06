# Security Policy

## Reporting a vulnerability

Please do not report security vulnerabilities in public issues, pull requests, or discussions.

Use GitHub private vulnerability reporting for this repository:

<https://github.com/RetricSu/ctx/security/advisories/new>

If private reporting is not available, contact the repository owner through GitHub and share only a minimal description until a private channel is available. Do not include credentials, tokens, private keys, personal data, or exploit code in a public message.

## Scope

Reports about ctx source code, build scripts, packaging, dependency configuration, and documented runtime integrations are in scope.

Reports about third-party services, provider accounts, or vulnerabilities in external CLIs should be sent to those projects unless ctx's integration creates or worsens the issue.

## Supported versions

Ctx is currently experimental. Security fixes are made on the default branch; older snapshots are not supported.

## Secrets

If you accidentally commit a credential, rotate or revoke it immediately. Removing it from the latest commit is not enough because Git history remains available.
