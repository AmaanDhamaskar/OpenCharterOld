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

The installed host JDK compiles the synthetic probe. Its classes run with the
freshly verified Temurin JRE. Leave `javac` on `PATH` or pass its path with
`--javac`.

```bash
python3 -I scripts/signing/pdfbox_runtime.py
python3 -I scripts/signing/test-pdfbox-runtime.py
```

The installer bounds HTTPS transfers and subprocess wall time. It stages in a
private, disposable directory under `/tmp` by default. To use another directory
outside the repository, supply the existing parent with `--work-parent`. The
compiler and smoke run with an allowlisted environment and use private working,
user home and temporary directories. JVM performance data files are disabled.
Subprocess output stays suppressed. An unsuccessful step or failed cleanup
returns failure. Negative controls cover unsupported hosts, absent tools,
unsupported curl and libcurl versions, tampered downloads, manifest classpath
entries with LF, CRLF or CR line endings, wrong JVM identity or JAR origin,
child environment and timeout handling, and scratch cleanup.

The dedicated read-only `pdfbox` job runs on GitHub's Ubuntu 24.04 x86-64 hosted
image with a pinned checkout, disabled credential persistence and no signer
setup. The PR checks record the runtime probe and failure controls separately.
[Verify workflow](../.github/workflows/verify.yml) ·
[Hosted x86-64 evidence](https://github.com/AmaanDhamaskar/OpenCharterOld/pull/449/checks)

Before deployment, qualify the pinned arm64 archive on a native host and run
both architecture variants in the intended immutable runtime image. Exercise
the production process boundary with read-only mounts, network denial,
resource limits and no signing-key access. The PDF coverage task still needs
to resolve the signature dictionary and check the actual serialized
`ByteRange` and `Contents` with the independent layout reader. CMS verification
and agreement on exact authored output follow.
[Export verification contract](signing-pdf.md#verification-matrix)
