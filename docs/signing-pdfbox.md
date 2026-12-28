# Independent PDFBox runtime qualification

[M4-T57](tasks/M4/M4-T57-pdfbox-runtime.md) qualifies a disposable Linux runtime
for the independent export path in [ADR 0028](decisions/0028-signing-pdf-tools.md).
The runtime consists of the Temurin JRE and four exact Apache library JARs.
The synthetic smoke generates one in-memory blank page, reopens it with
`PDFParser.parse(false)`, and checks its media box. It also checks the running
JVM identity, the PDFBox version and the actual JAR that supplied each component.
The fixtures use no credentials or signing material.

## Release artifacts

The PDFBox parent fixes Commons Logging at 1.3.5. Use the three PDFBox 3.0.7
library artifacts and the Commons Logging API with its included logging
implementation. The classpath excludes the PDFBox application bundle, optional
Bouncy Castle and image codecs, and alternative logging implementations.
The install checks the bytes against the repository SHA-256 pins before reading
the JAR manifests and embedded Maven coordinates. JAR manifest classpath entries
are rejected and the smoke supplies the entire classpath explicitly.
[Official PDFBox release](https://github.com/apache/pdfbox/blob/3.0.7/RELEASE-NOTES.txt) ·
[PDFBox parent POM](https://github.com/apache/pdfbox/blob/3.0.7/parent/pom.xml) ·
[PDFBox dependencies](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/pom.xml) ·
[Commons Logging release POM](https://github.com/apache/commons-logging/blob/rel/commons-logging-1.3.5/pom.xml)

| Official Maven Central artifact                                                                                                   | SHA-256                                                            |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [pdfbox-3.0.7.jar](https://repo.maven.apache.org/maven2/org/apache/pdfbox/pdfbox/3.0.7/pdfbox-3.0.7.jar)                          | `7cefa717622330951b4343abf1e5d36bccb11f4ba245d78aaa73251d08fec623` |
| [pdfbox-io-3.0.7.jar](https://repo.maven.apache.org/maven2/org/apache/pdfbox/pdfbox-io/3.0.7/pdfbox-io-3.0.7.jar)                 | `b9a838291978069086efbcd1f62b81b9e4a6016e61dd2c68104ee9f4c2ff997b` |
| [fontbox-3.0.7.jar](https://repo.maven.apache.org/maven2/org/apache/pdfbox/fontbox/3.0.7/fontbox-3.0.7.jar)                       | `8149d9897ab504f7a3f3797d552cd8925ef58149b4de3fb470eb46d747e68f86` |
| [commons-logging-1.3.5.jar](https://repo.maven.apache.org/maven2/commons-logging/commons-logging/1.3.5/commons-logging-1.3.5.jar) | `6d7a744e4027649fbb50895df9497d109f98c766a637062fe8d2eabbb3140ba4` |

Maven Central served these artifacts over HTTPS with matching published SHA-1
sidecars during pin selection. The SHA-256 values above were calculated over
those exact bytes. Qualification uses these committed SHA-256 values. It
downloads no checksum files and invokes no dependency resolver.
[Pin selection run](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52060991334)

Use the Eclipse Adoptium Temurin HotSpot **21.0.13.1+2** general-availability
Linux glibc JRE. The archive names and upstream SHA-256 pins are carried over
from [ADR 0028](decisions/0028-signing-pdf-tools.md#verifier-runtime-artifacts).
The script selects strictly by the native glibc host architecture and checks
the exact archive bytes before extraction.
[Official JRE release](https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.13.1%2B2)

| Host architecture | Archive                                                                                                                                                                                               | SHA-256                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| x86-64            | [OpenJDK21U-jre_x64_linux_hotspot_21.0.13.1_2.tar.gz](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_linux_hotspot_21.0.13.1_2.tar.gz)         | `18f44fab9065217f3ba61d0eef8a7b5f3c3713aa7293001b0d4ac10ede3850f0` |
| arm64             | [OpenJDK21U-jre_aarch64_linux_hotspot_21.0.13.1_2.tar.gz](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_aarch64_linux_hotspot_21.0.13.1_2.tar.gz) | `52bc58323d9266538a6361a3cf8365fc1186dd9510d7f33f623681c4aabb7e72` |

## Licences and notices

- PDFBox, PDFBox IO, FontBox and Commons Logging use Apache-2.0. Preserve
  each JAR's upstream licence and notice files in `META-INF`. The Commons
  Logging JAR uses the `.txt` suffix. The PDFBox notices
  cover original PDFBox and FontBox contributions, Adobe Glyph List and Zapf
  Dingbats, Adobe Core 14 font metrics and CMap terms, and applicable Atos
  Worldline PaDaF and Apple OSXAdapter notices from the upstream distribution.
  Preserve all accompanying terms and asset notices for the redistributed files,
  including the Adobe requirement to ship the AFM terms with the metrics.
  [PDFBox licence](https://github.com/apache/pdfbox/blob/3.0.7/LICENSE.txt) ·
  [PDFBox notices](https://github.com/apache/pdfbox/blob/3.0.7/NOTICE.txt) ·
  [Commons Logging licence](https://github.com/apache/commons-logging/blob/rel/commons-logging-1.3.5/LICENSE.txt) ·
  [Commons Logging notices](https://github.com/apache/commons-logging/blob/rel/commons-logging-1.3.5/NOTICE.txt)
- Temurin is a separate GPL-2.0-only runtime with the Classpath Exception and
  the Assembly Exception where applicable. Preserve the full archive's
  `legal/` tree, licence and exception texts, third-party notices and
  component-specific terms. Any distributed image must fulfil the applicable
  source-distribution obligations for the runtime and bundled components.
  [Temurin source licence](https://github.com/adoptium/jdk21u/blob/jdk-21.0.13.1%2B2/LICENSE) ·
  [Assembly Exception](https://github.com/adoptium/jdk21u/blob/jdk-21.0.13.1%2B2/ASSEMBLY_EXCEPTION) ·
  [Additional licensing](https://github.com/adoptium/jdk21u/blob/jdk-21.0.13.1%2B2/ADDITIONAL_LICENSE_INFO)

## Repeat the qualification

Use a Linux glibc host with Python 3.12 or later and a trusted JDK compiler
that supports `--release 21`. Use a TLS-enabled curl with both curl and
libcurl at version 8.4.0 or later. The installer checks both versions before
downloading.
Starting with 8.4.0, curl enforces `--max-filesize` during a transfer even when
the response size is unknown in advance.
[curl manual](https://curl.se/docs/manpage.html#--max-filesize)

The host JDK compiles the synthetic probes and the coverage reader for Java 21.
The downloaded, checksum-verified Temurin JRE runs the compiled classes. To
repeat the full hosted check, use Node 24.23.0 and pnpm 12.25.1 and run from the
repository root with a trusted Java 21 compiler on `PATH`. Set `javac_path` to
its absolute path if the default compiler is older.

```bash
javac_path="$(command -v javac)"
pnpm --filter @opencharter/signing install --frozen-lockfile
python3 -I scripts/signing/test-pdfbox-coverage.py --javac "$javac_path"
python3 -I scripts/signing/test-pdfbox-runtime.py
```

The coverage command runs the runtime smoke, the PDF seal coverage fixtures
and exact writer/reader agreement. For the runtime smoke alone, use
`python3 -I scripts/signing/pdfbox_runtime.py --javac "$javac_path"`.

The installer uses the pinned release URLs above and follows up to three HTTPS
redirects with certificate verification. Each attempt gets a fresh private
file and a ten-second connection limit, a 45-second curl transfer limit and
a 50-second subprocess watchdog. A shared 120-second monotonic deadline
can shorten either wall-clock limit and includes the retry backoff across all
five downloads. The installer allows up to three attempts per artifact, with
one and two seconds of backoff.

Only connection failures before a response, incomplete HTTP 200 transfers,
curl-reported timeouts before a response or during an HTTP 200 transfer, and
HTTP 408, 429, 500, 502, 503 or 504 are eligible for retry. The Python watchdog,
TLS errors, other transport or HTTP failures, local I/O failure and invalid
transfer metadata all stop qualification. The transfer cap is 80 MiB per JRE
attempt and 8 MiB per JAR attempt. A shared 224 MiB budget across the five
downloads counts both successful and partial artifact payloads. curl's
numeric HTTP status and body byte count are checked against the private
file, and each attempt's cap is reduced to the remaining budget when needed.
The body streams to disk and SHA-256 is computed from the file. Only a
nonempty HTTP 200 result with a matching digest is moved into the runtime
directory. Pin, archive, identity and smoke failures end qualification
after the first completed transfer for that artifact.

The compiler and Temurin JVM use 128 MiB and 96 MiB maximum Java heaps,
respectively. The compiler has a 25-second subprocess deadline, and each
JVM smoke invocation has a 15-second deadline. These settings, download
limits and licence notices need no extra configuration. For the native CMS
receipt check, use the [CMS receipt commands](signing-cms.md#qualify-the-exact-receipt-for-an-authored-pdf).

The installer stages in a private, disposable directory under `/tmp` by default. To use another directory
outside the repository, supply the existing parent with `--work-parent`. The
compiler and smoke run with an allowlisted environment and use private working,
user home and temporary directories. JVM performance data files are disabled.
Subprocess output stays suppressed. An unsuccessful step or failed cleanup
returns failure. Negative controls cover unsupported hosts, absent tools,
unsupported curl and libcurl versions, tampered downloads, manifest classpath
entries with LF, CRLF or CR line endings, wrong JVM identity or JAR origin,
child environment and timeout handling, and scratch cleanup. Offline download
controls also cover transient recovery, exhaustion of each budget, removal of
partial files, permanent failures and a failed digest after recovery.

The separate read-only `pdfbox` and `pdfbox (arm64)` checks run on GitHub's native
`ubuntu-24.04` and `ubuntu-24.04-arm` hosted images on pull requests. The existing
x86-64 job also runs on pushes. Both images expose the native compiler as
`$JAVA_HOME_21_X64/bin/javac`. The environment variable has the same name on arm64
and points to `/usr/lib/jvm/temurin-21-jdk-arm64` there, with
`/usr/lib/jvm/temurin-21-jdk-amd64` on x86-64. The jobs record the exact match
between the requested runner architecture and the runner and kernel observations.
Both use a pinned checkout with credential persistence disabled and run without
signer setup. The runtime smoke checks the pinned JVM's own architecture and
the JAR origins before checking PDF coverage and writer agreement.
[Verify workflow](../.github/workflows/verify.yml) ·
[x86-64 image inventory](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md#java) ·
[arm64 image inventory](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Arm64-Readme.md#java)

Before deployment, run the offline fixtures for both architectures in the
intended immutable runtime images, then exercise the actual production process
boundary with read-only mounts, network denial, resource limits and no
signing-key access. Hosted qualification downloads the pinned runtime and
executes the synthetic fixtures. Real CMS and issuance receipt agreement
on the exact authored file remain part of the release verification matrix.
[Export verification contract](signing-pdf.md#verification-matrix)
