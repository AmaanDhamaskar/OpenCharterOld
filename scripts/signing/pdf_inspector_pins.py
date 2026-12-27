"""Lockfile for the two CPython 3.14 Linux glibc qualification environments."""

from dataclasses import dataclass


CPYTHON = (3, 14, 11)
PIP = "26.3"  # ensurepip wheel shipped by this CPython release
QPDF = "12.4.4"
MIN_GLIBC = (2, 28)  # Use the common conservative baseline of the selected wheels.
ARCHITECTURES = ("x86_64", "aarch64")
PYPI_FILES = "https://files.pythonhosted.org"

VERSIONS = {
    "pikepdf": "10.19.0",
    "pillow": "13.0.0",
    "lxml": "6.2.1",
    "packaging": "26.4",
}


# Only explicitly qualified, patched artifacts can pass release staging.
# GHSA-rr9w-vmjp-9cg9 has no compatible fixed build qualified for either lane.
RELEASE_PILLOW_SHA256: dict[str, str] = {}

LXML_RESOURCES = "lxml/isoschematron/resources"
LXML_EXCLUDED_STYLESHEETS = ("RNG2Schtrn.xsl", "XSD2Schtrn.xsl")
LXML_SCHEMA = f"{LXML_RESOURCES}/rng/iso-schematron.rng"
LXML_SKELETON = f"{LXML_RESOURCES}/xsl/iso-schematron-xslt1"
LXML_SKELETON_STYLESHEETS = (
    "iso_abstract_expand.xsl",
    "iso_dsdl_include.xsl",
    "iso_schematron_message.xsl",
    "iso_schematron_skeleton_for_xslt1.xsl",
    "iso_svrl_for_xslt1.xsl",
)


@dataclass(frozen=True)
class Wheel:
    filename: str
    directory: str
    size: int
    sha256: str
    qpdf_library: str = ""

    @property
    def url(self):
        return f"{PYPI_FILES}{self.directory}/{self.filename}"


WHEELS = {
    ("pikepdf", "x86_64"): Wheel(
        "pikepdf-10.19.0-cp314-abi3-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
        "/packages/c0/16/413b01d5800c58251f3a8c9533c359fdbbd29b3ef051fc249a91aedbdae4",
        2748078,
        "5bf342e3254b82ef55b916ad96dca490dfad7d8c211d75c375b5022f745501a2",
        "pikepdf.libs/libqpdf-f6ac2007.so.30.4.4",
    ),
    ("pikepdf", "aarch64"): Wheel(
        "pikepdf-10.19.0-cp314-abi3-manylinux_2_26_aarch64.manylinux_2_28_aarch64.whl",
        "/packages/ed/17/08437398e45db7503672d58df92b6f5f8094cc8e5e84ca47d0964a65aa49",
        2528920,
        "af6d14b8536ed5364f7d01a3d920e7d11ad94de3b9ed53f0653339bc177b77ca",
        "pikepdf.libs/libqpdf-1afbab9a.so.30.4.4",
    ),
    ("pillow", "x86_64"): Wheel(
        "pillow-13.0.0-cp314-cp314-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
        "/packages/1d/f2/1371707ce438ba9a43f9d24089828494ec6f9396e28cd7903aa704dd6306",
        7142574,
        "e91c2b1cbeae768c98752e67e717e283d68dae45717b41f2d91eaee648e37b7d",
    ),
    ("pillow", "aarch64"): Wheel(
        "pillow-13.0.0-cp314-cp314-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl",
        "/packages/83/16/b603274617b3e6728da3a0133d4fba1ea8d7fbe0c4ea5fef9cbffa398b8b",
        6516058,
        "5933fcea5a5ba64c686f55c886a115cbfd92f2900460784a1e79909fdbafd7b6",
    ),
    ("lxml", "x86_64"): Wheel(
        "lxml-6.2.1-cp314-cp314-manylinux2014_x86_64.manylinux_2_17_x86_64.whl",
        "/packages/6f/f9/4b452fd603739a75b2b909000f55533b8b2f10815629e19b023f511d8d45",
        5109581,
        "585fc40de519e0c54dc0cb6f187cbfe73668b81bd1c9a42e7210437b6bb4fe7e",
    ),
    ("lxml", "aarch64"): Wheel(
        "lxml-6.2.1-cp314-cp314-manylinux2014_aarch64.manylinux_2_17_aarch64.whl",
        "/packages/4d/6d/b481280068a024c81529cb3f1d8c38b3888efbbdbc5ad6065f8405b38322",
        4974995,
        "3a7e247ea1de4ee823899ed22bc9d3b773f85db0ba824be673faee1edaa09ad7",
    ),
    ("packaging", "all"): Wheel(
        "packaging-26.4-py3-none-any.whl",
        "/packages/ba/7b/5504f91c9c2733f693d7759e50ede5d27119d4da7e5836c46d3b5ff81d56",
        140049,
        "81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2",
    ),
}

NOTICES = {
    "pikepdf": (
        "LICENSE.txt",
        "third-party-licenses/README.md",
        "third-party-licenses/qpdf.txt",
        "third-party-licenses/libjpeg-turbo.txt",
        "third-party-licenses/libjpeg-turbo-README.ijg.txt",
        "third-party-licenses/CC-BY-4.0-veraPDF.txt",
        "third-party-licenses/pdfminer.six.txt",
        "third-party-licenses/sRGB-icc-profile.txt",
    ),
    "pillow": ("LICENSE",),
    "lxml": ("LICENSE.txt", "LICENSES.txt"),
    "packaging": ("LICENSE", "LICENSE.APACHE", "LICENSE.BSD"),
}
