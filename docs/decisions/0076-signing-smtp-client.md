# 0076 Qualify the supported SMTP client

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-28 |
| Decided by | Orchestrator after [M4-T152 review](../reviews/tasks/M4-T152.md) |
| Milestone | M4 |
| Task | [M4-T152](../tasks/M4/M4-T152-signing-smtp-upgrade.md) |

## Context

Nodemailer supports security fixes on 11.x. The previous enrollment pin
10.6.6 is outside that support range. The published CRAM-MD5, address
parser and SMTP service preset fixes are relevant to the package review.
The web enrollment profile uses explicitly configured host and port,
and the private signing profile requires verified TLS and a strict PLAIN
authentication gate.
[Security policy](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/SECURITY.md#supported-versions) ·
[Advisory assessment](../signing-smtp-qualification.md#release-and-advisory-evidence)

## Decision

Pin Nodemailer 11.4.1, the current stable release on the supported major
and npm's latest tag at qualification. Install it in the web runtime and
as a worker development dependency. Use its bundled TypeScript declarations
for Node's ESM and CJS exports and remove the web's separate declaration
package. The archive requires Node >=20.0.0 and has no transitive runtime,
optional or peer dependencies. The unchanged workspace toolchain uses
Node 24.23.0 and pnpm 12.25.1.
[Upstream release](https://github.com/nodemailer/nodemailer/releases/tag/v11.4.1) ·
[Registry metadata](https://registry.npmjs.org/nodemailer/11.4.1) ·
[Upstream manifest](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/package.json)

The npm registry SHA-512, downloaded archive bytes and generated lock
resolution agree. Resolution used the existing release-age policy and
disabled lifecycle scripts. The lockfile change is scoped to the two
importers, the Nodemailer pin and the removal of its superseded declaration
package. MIT-0 is on the workspace licence allowlist. Keep the supplied
`LICENSE` containing Copyright (c) 2011-2023 Andris Reinman with the
distributed package. The removed DefinitelyTyped package used MIT. The
OpenCharter licence is AGPL-3.0-or-later.
[Resolution evidence](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52380008534) ·
[Workspace lockfile](../../pnpm-lock.yaml) ·
[Upstream notice](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/LICENSE)

## Consequences

Enrollment retains administrator approval and its original one-recipient
invitation, configured SMTP profile and failure behavior. For signing, the
prepared message and closed acceptance rules use the exact pin's API.
Uncertain delivery remains pending. T153 must qualify exact authentication
and T126 must qualify verified TLS, socket closure and handoff behavior on
the same connection before the deployment can enable signing email.
[Private mail and result contract](../signing-mail.md) ·
[Private relay qualification](../signing-smtp-qualification.md#private-authentication-and-relay-gates)
