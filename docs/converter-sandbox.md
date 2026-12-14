# Document converter sandbox

`apps/worker/src/documents/sandbox.ts` is the worker-only entry point. Call
`runDocumentSandbox("inspect" | "convert", input, signal?)` with a `Uint8Array` of at most 8 MiB. The
helper passes only the selected bytes on stdin and the mode in argv. It runs the trusted
`conversion.py` beside the helper as `/app/conversion.py`. Ship that script with the worker.

The script should consume stdin through EOF and put its response on stdout. A clean exit returns
up to 24 MiB as a `Buffer`. The conversion layer owns the response format, validates those
bytes and decides which typed results to expose. For a supported parser rejection, the script
can return a typed result on stdout with exit code zero. A startup error, unsuccessful exit, I/O
failure, timeout, cancellation or overflow rejects with `DocumentSandboxError` and a fixed
message. An already aborted signal prevents launch. An abort during execution uses the same
termination path as the wall clock deadline. The helper waits for the child to close, releases
the timer and abort listener, and clears its input copy. It discards stderr and partial stdout
on failure.

Python runs with `-I -B`. It can use the packaged `pdfinfo`, `pdftoppm` and `pdftotext` on PATH.
Use fixed names under `/tmp` for any files the script or its subprocesses need. For conversion
with LibreOffice configured, run `/opt/libreoffice/program/soffice` headlessly with an explicit
private profile such as `-env:UserInstallation=file:///tmp/profile`.

## Runtime prerequisites

- Run Node 24 on little-endian Linux x86-64 or arm64 under a dedicated unprivileged worker account.
  Allow Bubblewrap to create user, mount, PID, IPC and network namespaces and load seccomp.
  Verify the integration check inside the intended service or container policy.
  For containers, use an init process that reaps exited descendants.
- Install trusted distribution tools in `/usr/bin` and system libraries in `/usr/lib` and, where
  applicable, `/usr/lib64`. The sandbox also mounts system fonts, fontconfig and optional Poppler
  data. Package Python dependencies in the distribution Python's system library paths. Keep
  these trees and the worker code read-only to the worker account, with no application data,
  credentials, runtime socket directories or deployer secrets mounted below them.
- For Office conversion, set `OPENCHARTER_CONVERTER_LIBREOFFICE` to a trusted dedicated
  LibreOffice installation with `program/soffice`. The resolved directory must be under
  `/usr/lib/` or `/opt/`. Include any installation data the launcher needs in that tree or the
  permitted system paths. An unset or empty value omits the dedicated LibreOffice mount. A
  nonempty path must pass validation before conversion starts. Inspection runs independently
  of this setting. Verify the optional Office smoke test with the chosen headless build.

| External dependency | Version exercised on Linux x86-64 | Licence |
| --- | --- | --- |
| Linux | 6.18.64 | GPL-2.0-only with the Linux syscall exception |
| Bubblewrap | 0.12.0 | LGPL-2.1-or-later |
| `prlimit` from util-linux | 2.41.5 | GPL-2.0-or-later |
| Distribution Python | 3.13.5 | Python Software Foundation License |
| Poppler utilities | 25.03.0 | GPL, with file-level variants in the distribution notices |
| LibreOffice headless, optional | 26.8.0.0.alpha0 (local smoke build) | MPL-2.0, with notices for bundled components |

These are system dependencies installed by the deployer. Use patched production releases and
retain their distribution notices if shipping them in an image.

## Isolation and limits

Each run gets fresh Linux namespaces, a read-only root, no capabilities and no nested user
namespaces. The read-only mounts supply the entry script and system dependencies. The sandbox
has no host home, worktree, `/proc`, `/sys`, `/run` or general host `/etc` mount. The launcher
starts with an empty environment. The child receives only `PATH`, `HOME`, `TMPDIR`, `PWD`, `LC_ALL`
and `MALLOC_ARENA_MAX` with fixed values. The allocator setting limits glibc arena reservations so
the converter has more usable space under its address-space limit. Seccomp limits socket creation to
Unix sockets within the isolated mount and network namespaces. It also restricts allocations outside
process mappings and scratch storage, including anonymous shared mappings, memfds, System V IPC,
POSIX message queues, keyrings and io_uring.

Before launching Python, the sandbox sets hard limits of five tasks (processes and threads) for its
private user namespace and 768 MiB of virtual address space per process. Descendants inherit these
limits and lack the privileges to raise them. Even with a separate address space per task, one job
can map at most 3,840 MiB of memory. The writable `/tmp` holds up to 64 MiB of file data and disappears
with the namespace. The only character devices provide null and randomness. Size the worker service
for its concurrent jobs, the worker itself, and Linux kernel bookkeeping and caches.

Other hard limits cover CPU (12 seconds), regular file size (32 MiB), file descriptors (64), pending
signals (64), and core files and memory locking (zero). The worker enforces a 20-second wall clock
deadline. On timeout or cancellation, the worker terminates Bubblewrap's dedicated process group,
including its namespace supervisor during startup. Bubblewrap's parent-death handling and PID
namespace teardown terminate descendants in the isolated session.

## Local verification

Run the portable checks with `pnpm test`. To also exercise the real sandbox and system utilities,
run the following under the unprivileged worker account. Export the Office setting above to
include a synthetic headless Office-to-PDF conversion.

```sh
OPENCHARTER_SANDBOX_INTEGRATION=1 pnpm test apps/worker/src/documents/sandbox.test.ts
```

The low-budget probe keeps child processes live while it checks that their address-space allocations
and further forks stop at the configured limits.
