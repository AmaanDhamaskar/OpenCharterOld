FROM scratch AS system
ADD base.tar.gz /
RUN set -eu; \
    rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*; \
    printf '%s\n' \
      'deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.pgp] http://snapshot.debian.org/archive/debian/20261227T000000Z/ trixie main' \
      'deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.pgp] http://snapshot.debian.org/archive/debian/20261227T000000Z/ trixie-updates main' \
      'deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.pgp] http://snapshot.debian.org/archive/debian-security/20261227T000000Z/ trixie-security main' \
      > /etc/apt/sources.list; \
    apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=15 -o APT::Update::Error-Mode=any update; \
    printf '%s\n' \
      'bfacad4ca61899ce20d4a0d439f29339f66541561b67506364efb88e27dee870  snapshot.debian.org_archive_debian_20261227T000000Z_dists_trixie_InRelease' \
      '139b9c8326a3a5dc7d81e3af3ce7b9c6d1a02bc34acba867e753480d24d5e99c  snapshot.debian.org_archive_debian_20261227T000000Z_dists_trixie-updates_InRelease' \
      '98595594ecee49c407783917470ca25f923a314770db2b3988712c654b3cff05  snapshot.debian.org_archive_debian-security_20261227T000000Z_dists_trixie-security_InRelease' \
      > /usr/share/doc/renderer-releases.sha256; \
    if ! (cd /var/lib/apt/lists && sha256sum --check --strict /usr/share/doc/renderer-releases.sha256); then \
      printf '%s\n' 'Pinned Debian archive metadata integrity check failed.' >&2; \
      exit 1; \
    fi; \
    DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=15 \
      install -y --no-install-recommends \
      poppler-utils=25.03.0-5+deb13u4 poppler-data=0.4.12-1 \
      fonts-urw-base35=20200910-8 fontconfig=2.15.0-2.3 libffi8 libexpat1; \
    rm -rf /var/lib/apt/lists/*; \
    dpkg-query -W -f='${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n' \
      > /usr/share/doc/renderer-packages.tsv

FROM system AS inspector-build
ADD python.tar.gz /opt/python/
ENV LD_LIBRARY_PATH=/opt/python/lib
RUN --network=none --mount=type=bind,source=wheels,target=/wheels \
    set -eu; \
    /opt/python/bin/python3.14 -IB -m venv /opt/inspector; \
    py=/opt/inspector/bin/python; \
    "$py" -IB -m pip --isolated --disable-pip-version-check --no-cache-dir --require-virtualenv \
      install --no-index --find-links /wheels --only-binary=:all: --no-deps \
      --require-hashes --no-compile -r /wheels/requirements.txt; \
    "$py" -IB -m pip --isolated --disable-pip-version-check check; \
    "$py" -IB -m pip --isolated --disable-pip-version-check uninstall --yes pip; \
    resources=/opt/inspector/lib/python3.14/site-packages/lxml/isoschematron/resources/xsl; \
    rm "$resources/RNG2Schtrn.xsl" "$resources/XSD2Schtrn.xsl"; \
    test -z "$(find /opt/inspector -name RNG2Schtrn.xsl -o -name XSD2Schtrn.xsl)"; \
    rm -rf /opt/python/lib/python3.14/ensurepip /opt/python/lib/python3.14/site-packages/pip*

FROM inspector-build AS qpdf-notices-build
COPY qpdf/ /opt/qpdf/
COPY --chmod=0444 pdf_renderer_qpdf.py /opt/qpdf-qualification.py
RUN --network=none chmod -R a+rX /opt/qpdf
WORKDIR /tmp
USER 65532:65532
RUN --network=none --mount=type=bind,source=qpdf.AppImage,target=/qpdf.AppImage \
    /opt/python/bin/python3.14 -IB /opt/qpdf-qualification.py

FROM system AS qualification
COPY --from=inspector-build /opt/python /opt/python
COPY --from=inspector-build /opt/inspector /opt/inspector
COPY --from=qpdf-notices-build /opt/qpdf /opt/qpdf
COPY --from=qpdf-notices-build /tmp/qpdf-notices /opt/qpdf/notices
COPY qpdf-notices/ /opt/qpdf/notices/
COPY --chmod=0444 qpdf-library pdf_renderer_fonts.conf pdf_renderer_probe.py pdf_inspector_pins.py pdf_inspector_probe.py /opt/probe/
COPY --chmod=0444 pdf_inspector_frame.py pdf_inspector_preflight.py pdf_inspector_projection.py pdf_inspector_agreement.py /opt/probe/
COPY --chmod=0444 pdf_qpdf_native_syntax_fixtures.py /opt/probe/
COPY --chmod=0444 pdf_inspector_frame_controls.py pdf_inspector_preflight_controls.py /opt/probe/
COPY --chmod=0444 pdf_standard_renderer.py pdf_poppler_native_raster.py pdf_renderer_controls.py /opt/probe/
ENV PATH=/usr/bin:/bin \
    LD_LIBRARY_PATH=/opt/python/lib \
    FONTCONFIG_FILE=/opt/probe/pdf_renderer_fonts.conf \
    FONTCONFIG_PATH=/opt/probe \
    HOME=/nonexistent \
    TMPDIR=/tmp \
    LC_ALL=C \
    MALLOC_ARENA_MAX=2
WORKDIR /tmp
USER 65532:65532
ENTRYPOINT ["/opt/inspector/bin/python", "-IB", "-W", "error", "/opt/probe/pdf_renderer_probe.py"]
