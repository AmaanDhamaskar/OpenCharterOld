# OpenSSL signing runtime

OpenCharter qualifies OpenSSL 3.5.10 for the private issuer and the separate keyless verification
process described in [decision 0028](decisions/0028-signing-pdf-tools.md). The build installs
OpenSSL headers, static libraries and the CLI in a private prefix. Both the native probe and
CLI use that build's libcrypto. The probe links `CMS_final_digest` and `PKCS12_parse`, checks
`CMS_CADES` and compares the installed header and linked library versions with the release pin.
The CLI checks its version and CMS command availability. Qualification uses no certificates,
keys, documents or signing operations.
[Upstream release](https://github.com/openssl/openssl/releases/tag/openssl-3.5.10)

## Build and qualify

On a native Linux glibc host, use Bash, GCC, GNU make, binutils, coreutils, GNU tar with gzip,
Perl and curl for a networked build. Use an unprivileged account and a new, absolute, canonical
prefix under a writable parent. Prefix paths can contain ASCII letters, numbers, underscores,
dots, plus signs, hyphens and slashes. OpenSSL embeds the chosen prefix in its default
configuration and trust paths.

```bash
work="$(mktemp -d)"
bash scripts/signing/build-openssl.sh "$work/openssl"
bash scripts/signing/test-openssl.sh "$work/openssl"
```

The builder compares the official release's checksum sidecar with the repository pin. It verifies
the actual archive with `sha256sum` before extraction. The optional second argument accepts a
local copy of the same release archive and checks it against the same pin without a download.
The build stages and qualifies the installation before moving it into place. Build and probe
failures use fixed messages. The `signing` job in `verify` builds from scratch and exercises
synthetic failures for a mismatched archive, missing artifact, wrong versions and a shared
OpenSSL library dependency. GitHub Actions records the build and qualification durations.
[Upstream build instructions](https://github.com/openssl/openssl/blob/openssl-3.5.10/INSTALL.md)

The CLI and probe run locally with a clean environment, configuration disabled and private
provider, engine and trust paths. Deployment uses the exact CLI by absolute path and links the
issuer against the exact `lib/libcrypto.a` archive and its matching headers. Keep the installed
runtime read-only. Give the verification process only public inputs and its explicit trust policy.
Run it without network access in the isolated verifier described in the
[PDF verification matrix](signing-pdf.md#verification-matrix).

## Linux targets

| Host architecture | OpenSSL Configure target | Qualification |
| --- | --- | --- |
| x86-64 | `linux-x86_64` | Hosted `ubuntu-24.04` signing job |
| arm64 | `linux-aarch64` | Build and run the same checks natively in the integration matrix |

Build a separate tree on each architecture against the intended deployment glibc ABI. The CLI and
native helper use the host C runtime. Build in the intended image or against a compatible
older glibc baseline for deployment. The packaging script supports glibc Linux and native builds.

## Update and redistribution

Review the upstream stable release and its security advisories with the PDF toolchain decision.
Check the archive name and SHA-256 in the official release asset metadata against the published
checksum sidecar. Update the release, SHA-256 and release date epoch together in
`scripts/signing/openssl-release.sh`. Rebuild on both architectures and repeat the native
qualification and the isolated integration matrix against the selected worker and verifier images.
[Release metadata](https://api.github.com/repos/openssl/openssl/releases/tags/openssl-3.5.10)
[Published checksum](https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz.sha256)

OpenSSL 3.5.10 uses Apache-2.0. Redistribute the upstream licence and copyright notices in
`share/licenses/openssl/LICENSE.txt` with the runtime, including any copy of the CLI in the
keyless verifier image. Preserve the licences and notices for any bundled system runtime
components in the image.
[OpenSSL licence](https://github.com/openssl/openssl/blob/openssl-3.5.10/LICENSE.txt)
