# Local Lumen Labs demo

Lumen Labs, Inc. is a fictional company for local development. Follow the [local setup instructions](DATABASE.md#local-setup-and-checks) from the repository root.
The launcher verifies the Auth confirmation setting and prevents one-time links from appearing in gateway logs.

```sh
pnpm install
pnpm db:start
pnpm db:migrate
pnpm db:seed
```

The seed is opt-in and uses the named local Supabase Docker project. Set
`OPENCHARTER_LOCAL_PROJECT_ID` if your project ID differs from `opencharter`. The same setting applies
to migrations and database tests. The seed uses the project's PostgreSQL socket inside its
container. A new seed aborts if the company name, reserved company ID, or
`lumen-labs.opencharter.test` Auth email namespace is already in use. Rerunning a completed seed
preserves edits and revocations.

## Sign in to a demo workspace

Use the app's magic-link sign-in with one of these fictional addresses. Open the message in the
local Supabase Mailpit inbox, usually at `http://127.0.0.1:54324`, and follow its link. The seed
creates passwordless email identities and stores no initial sign-in credentials.

| Email | Workspace access |
| --- | --- |
| `admin@lumen-labs.opencharter.test` | All six workspaces and tenant administration |
| `member@lumen-labs.opencharter.test` | Record and Legal |
| `counsel@lumen-labs.opencharter.test` | Legal, Governance, Equity and the privileged Legal example |
| `finance@lumen-labs.opencharter.test` | Compliance and Equity |
| `advisor@lumen-labs.opencharter.test` | Fundraising |

Each workspace has a sample activity record. An investor overview in Fundraising is the guest
resource fixture. Its matching guest invitation starts revoked and the guest has no Auth account
or membership. Admins can inspect the permission audit entries for the five memberships and guest
invitation. The live guest link flow belongs to a later milestone.

## Verify the fixture

```sh
pnpm db:seed --check
```

Check mode runs the real seed in a transaction and rolls back all changes. It checks repeat runs,
scope and privileged visibility, anonymous denial, and audit entries. Run it on a clean local
project to also exercise namespace collisions and confirm that a failure partway through leaves
no partial seed.
