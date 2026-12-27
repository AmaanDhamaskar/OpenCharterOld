# 0064 Verify the PostgreSQL race image by content

| Field      | Value        |
| ---------- | ------------ |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T93 review](../reviews/tasks/M4-T93.md) |

## Context

The hosted concurrency suites already use Supabase PostgreSQL `17.12.0.006` over the runner's
local Docker socket. Public ECR rate limits have exhausted the preparation step's retries.
The concurrency results depend on keeping the same Linux amd64 build and verifying the image
Docker will actually use.

## Decision

[Supabase's release metadata][release] identifies `17.12.0.006` as its PostgreSQL 17 build.
[Supabase's publishing workflow][publish] publishes in its Docker Hub namespace and invokes
[its mirroring workflow][mirror] to copy that image to public ECR. The [hosted provenance check][probe]
independently read both official registries, hashed the raw tag and digest manifests, selected the
unique Linux amd64 result, and confirmed the platform from each digest's image configuration.

| Registry                           | Public release index                                                      |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `public.ecr.aws/supabase/postgres` | `sha256:1fe65f6411963e7aee04b9bbf4dbec784879cf179e447ca54b040454bb01e6a7` |
| `docker.io/supabase/postgres`      | `sha256:1fe65f6411963e7aee04b9bbf4dbec784879cf179e447ca54b040454bb01e6a7` |

Both registries returned the same Linux amd64 image manifest,
`sha256:c90f14afa33a8e5f7c2c3be902446fec8b866be4e198abc535cf404e48a466aa`, and its configuration digest,
`sha256:cf266688908652a830fdfa3937d7a42777a34643f0432525976ff5ea2b1c20c1`. The platform manifest commits to that
configuration and the ordered filesystem layers. The helper pulls by this manifest digest so
each fetch is bound to the same single platform.

The helper checks both the local Docker image ID and its repository digests against the
qualified content and confirms the operating system and architecture. It accepts the expected
config ID from Docker's classic store and the expected manifest or index ID from the
containerd store. A successful pull is tagged locally as
`public.ecr.aws/supabase/postgres:17.12.0.006` and the helper checks that reference again.

Only a classified transient pull error can advance to another attempt. ECR is tried first and
each such error switches to the other official registry. Each preparation has a single
330-second monotonic deadline and at most eight Docker calls. The local tag uses one call, so
five pull attempts leave room for the initial and final inspections. The existing 90-second
pull limit, 10-second local call limit, and bounded exponential backoff with jitter apply.
Permanent errors, timeouts and local identity failures stop preparation with fixed diagnostics.

## Consequences

The concurrency scripts keep their existing reference and `--pull=never` behavior. Docker Hub
can supply the same immutable release during a public ECR interruption. The Supabase image
source retains its existing [PostgreSQL License][licence]. These changes add no package dependency
or redistribution of the container or its bundled components.

For a planned image update, identify the matching release in Supabase's public release metadata
and licensing files. Resolve the chosen tag and download the raw Linux amd64 manifest by digest
from public ECR. Hash the manifest, verify the configuration digest and platform, and repeat
those checks independently against the upstream Docker Hub publication. Qualify a Docker Hub
fallback only if its platform manifest matches byte for byte. Update the checked-in references,
identity assertions, and provenance together. Rerun the full hosted workflow, including both image
checks and every concurrency suite, on the exact proposed revision before accepting the update.

## Alternatives considered

Pulling a mutable tag can silently substitute a different build. An unaffiliated mirror
cannot establish the upstream identity required for these checks.

[release]: https://github.com/supabase/postgres/blob/3ab4bcf9774e6c7378e79bab369e3326e1862a01/ansible/postgres_release.yml
[publish]: https://github.com/supabase/postgres/blob/3ab4bcf9774e6c7378e79bab369e3326e1862a01/.github/workflows/dockerhub-release-matrix.yml#L270
[mirror]: https://github.com/supabase/postgres/blob/3ab4bcf9774e6c7378e79bab369e3326e1862a01/.github/workflows/mirror.yml#L39
[licence]: https://github.com/supabase/postgres/blob/3ab4bcf9774e6c7378e79bab369e3326e1862a01/LICENSE
[probe]: https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52119638236/job/161161256056
