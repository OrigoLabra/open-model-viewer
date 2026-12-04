# Security policy

## Reporting a vulnerability

Please report security issues privately through GitHub:
**Security → Report a vulnerability** on https://github.com/OrigoLabra/open-model-viewer/security/advisories/new.
Do not open a public issue for them. We aim to answer within a week.

## Scope

In scope:

- **Untrusted IFC input**: a crafted file that crashes the parser, reads or writes out of bounds, or makes memory or
  time grow without limit.
- Anything that sends data from the page to another origin, or weakens the Content-Security-Policy.
- The desktop app: file access outside what the user opened, the update mechanism.

Out of scope: denial of service by simply opening a very large valid model, and issues in browsers or operating systems.

## Please do not send customer models

Reproduce the problem with a small synthetic file if you can. If a real model is needed, tell us first and do not
attach it to a public issue.

## Supported versions

Only the latest release is supported.
