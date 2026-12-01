#!/usr/bin/env python3
"""Validate the OpenCharter open investor database.

Usage:
    python data/investors/tools/validate.py [--include-examples] [--root PATH]

Checks, in order:
  1. Every record is valid JSON and matches the JSON Schema for its entity type.
  2. File placement: records/<type>/<first character of id>/<id>.json (examples are not sharded).
  3. Ids are unique; example ids start with "example-" and real ids do not.
  4. Provenance: every substantive field names at least one source defined in the record.
  5. Sources: https only, no retrieval dates in the future, no disallowed source domains.
  6. Privacy: no email addresses or phone numbers in person records; organization contact
     addresses must be shared role addresses; no removed ids (suppression list).
  7. Taxonomy: sectors and geographies use listed values.
  8. References between records resolve (fund -> firm, person -> firm or program, program -> firm).
  9. Simple consistency: min <= max, start_year <= end_year.

Exit status is 0 when there are no errors and 1 otherwise.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

try:
    from jsonschema import Draft202012Validator, FormatChecker
    from referencing import Registry, Resource
except ImportError:  # pragma: no cover - environment guard
    sys.stderr.write("Missing dependency. Run: pip install -r data/investors/tools/requirements.txt\n")
    sys.exit(2)

ENTITY_DIRS = {
    "firm": "firms",
    "person": "people",
    "fund": "funds",
    "program": "programs",
    "grant": "grants",
}

# Top-level fields that describe the record itself and need no provenance entry.
PROVENANCE_EXEMPT = {
    "schema_version",
    "entity_type",
    "id",
    "record_status",
    "last_verified",
    "sources",
    "provenance",
}

# Sites whose terms or business model make them unsuitable as sources for this dataset.
# A link to a public profile may still appear in `links` or `public_profiles`; it cannot be a source.
DISALLOWED_SOURCE_DOMAINS = {
    "linkedin.com",
    "crunchbase.com",
    "pitchbook.com",
    "cbinsights.com",
    "dealroom.co",
    "tracxn.com",
    "preqin.com",
    "harmonic.ai",
    "openvc.app",
    "signal.nfx.com",
    "apollo.io",
    "zoominfo.com",
    "rocketreach.co",
    "hunter.io",
    "contactout.com",
    "lusha.com",
}

# Local parts accepted for an organization's published contact address.
ROLE_LOCAL_PARTS = {
    "admin",
    "applications",
    "apply",
    "contact",
    "dealflow",
    "deals",
    "enquiries",
    "founders",
    "grants",
    "hello",
    "info",
    "inquiries",
    "invest",
    "investments",
    "investors",
    "media",
    "office",
    "partners",
    "pitch",
    "pitches",
    "press",
    "startups",
    "submissions",
    "support",
    "team",
}

FREE_TEXT_KEYS = {
    "name",
    "legal_name",
    "bio",
    "description",
    "notes",
    "title",
    "founder_criteria",
    "entity_requirements",
    "label",
    "operator_name",
    "publisher",
}

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?<![\w-])\+?\d[\d\s().-]{7,}\d(?![\w-])")


def default_root() -> Path:
    return Path(__file__).resolve().parent.parent


def load_json(path: Path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def build_validators(schema_dir: Path) -> dict[str, Draft202012Validator]:
    resources = []
    schemas = {}
    for path in sorted(schema_dir.glob("*.schema.json")):
        schema = load_json(path)
        Draft202012Validator.check_schema(schema)
        schemas[path.name] = schema
        resources.append((schema["$id"], Resource.from_contents(schema)))
    registry = Registry().with_resources(resources)
    validators = {}
    for entity in ENTITY_DIRS:
        schema = schemas[f"{entity}.schema.json"]
        validators[entity] = Draft202012Validator(
            schema, registry=registry, format_checker=FormatChecker()
        )
    return validators


def walk_strings(node, key=None):
    """Yield (key, value) for every string in a nested structure; key is the nearest dict key."""
    if isinstance(node, dict):
        for child_key, child in node.items():
            yield from walk_strings(child, child_key)
    elif isinstance(node, list):
        for child in node:
            yield from walk_strings(child, key)
    elif isinstance(node, str):
        yield key, node


def walk_key(node, wanted):
    """Yield every value stored under dict key `wanted`, at any depth."""
    if isinstance(node, dict):
        for key, child in node.items():
            if key == wanted:
                yield child
            yield from walk_key(child, wanted)
    elif isinstance(node, list):
        for child in node:
            yield from walk_key(child, wanted)


def walk_dicts(node):
    """Yield every dict in a nested structure, including the root."""
    if isinstance(node, dict):
        yield node
        for child in node.values():
            yield from walk_dicts(child)
    elif isinstance(node, list):
        for child in node:
            yield from walk_dicts(child)


def registrable(host: str) -> str:
    host = host.lower().rstrip(".")
    return host[4:] if host.startswith("www.") else host


def domain_disallowed(url: str) -> bool:
    host = registrable(urlparse(url).hostname or "")
    return any(host == bad or host.endswith("." + bad) for bad in DISALLOWED_SOURCE_DOMAINS)


def has_phone_number(text: str) -> bool:
    """True when the text holds a digit run shaped like a phone number (nine or more digits)."""
    return any(sum(ch.isdigit() for ch in match.group()) >= 9 for match in PHONE_RE.finditer(text))


def parse_date(value: str):
    try:
        return dt.date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def check_record(record, path, rel, is_example, ctx, errors):
    def err(message):
        errors.append(f"{rel}: {message}")

    entity = record.get("entity_type")
    if entity not in ENTITY_DIRS:
        err(f"unknown entity_type {entity!r}")
        return

    for problem in sorted(ctx["validators"][entity].iter_errors(record), key=lambda e: list(e.path)):
        where = "/".join(str(part) for part in problem.path) or "(root)"
        err(f"schema: {where}: {problem.message}")

    record_id = record.get("id")
    if not isinstance(record_id, str) or not record_id:
        return

    # 2. Placement
    if path.stem != record_id:
        err(f"file name must be {record_id}.json")
    type_dir = ENTITY_DIRS[entity]
    parts = path.relative_to(ctx["root"]).parts
    if is_example:
        expected = ("examples", type_dir, path.name)
    else:
        expected = ("records", type_dir, record_id[0], path.name)
    if parts != expected:
        err(f"wrong location; expected {'/'.join(expected)}")

    # 3. Id conventions
    if is_example and not record_id.startswith("example-"):
        err('example ids must start with "example-"')
    if not is_example and record_id.startswith("example-"):
        err('real record ids must not start with "example-"')

    # 6. Suppression list
    digest = hashlib.sha256(record_id.encode("utf-8")).hexdigest()
    if digest in ctx["suppressed"]:
        err("this id is on the suppression list (removed on request) and must not be re-added")

    # 4. Provenance
    sources = record.get("sources") if isinstance(record.get("sources"), list) else []
    source_ids = [s.get("id") for s in sources if isinstance(s, dict)]
    if len(source_ids) != len(set(source_ids)):
        err("duplicate source ids")
    provenance = record.get("provenance") if isinstance(record.get("provenance"), dict) else {}
    for field, refs in provenance.items():
        if field not in record:
            err(f"provenance names field {field!r} that is not in the record")
        for ref in refs if isinstance(refs, list) else []:
            if ref not in source_ids:
                err(f"provenance for {field!r} cites unknown source {ref!r}")
    for field, value in record.items():
        if field in PROVENANCE_EXEMPT or value in (None, "", [], {}):
            continue
        if field not in provenance:
            err(f"field {field!r} has no provenance entry")
    cited = {ref for refs in provenance.values() if isinstance(refs, list) for ref in refs}
    for source_id in source_ids:
        if source_id not in cited:
            err(f"source {source_id!r} is not cited by any field")

    # 5. Sources
    for source in sources:
        if not isinstance(source, dict):
            continue
        url = source.get("url", "")
        if isinstance(url, str) and domain_disallowed(url):
            err(f"source domain is not allowed: {url}")
        retrieved = parse_date(source.get("retrieved_at"))
        if retrieved and retrieved > ctx["today"]:
            err(f"source {source.get('id')!r} has a retrieval date in the future")
    verified = parse_date(record.get("last_verified"))
    if verified and verified > ctx["today"]:
        err("last_verified is in the future")

    # 6. Privacy
    for key, text in walk_strings(record):
        emails = EMAIL_RE.findall(text)
        if entity == "person" and emails:
            err(f"person records must not contain email addresses (found in {key!r})")
        elif emails and key != "role_email":
            err(f"email address outside contact_preference.role_email (found in {key!r})")
        if key in FREE_TEXT_KEYS and has_phone_number(text):
            err(f"possible phone number in {key!r}")
    for address in walk_key(record, "role_email"):
        if isinstance(address, str) and "@" in address:
            local = address.split("@", 1)[0].lower()
            if local not in ROLE_LOCAL_PARTS:
                err(
                    f"role_email {address!r} does not look like a shared role address; "
                    "personal addresses are not stored"
                )

    # 7. Taxonomy
    for sectors in walk_key(record, "sectors"):
        for sector in sectors if isinstance(sectors, list) else []:
            if sector not in ctx["sectors"]:
                err(f"unknown sector {sector!r}; add it to taxonomy/sectors.json first")
    for geographies in walk_key(record, "geographies"):
        for geography in geographies if isinstance(geographies, list) else []:
            if isinstance(geography, str) and geography.islower() and geography not in ctx["regions"]:
                err(f"unknown region {geography!r}; add it to taxonomy/regions.json first")

    # 9. Consistency
    for holder in walk_dicts(record):
        low, high = holder.get("min"), holder.get("max")
        if isinstance(low, (int, float)) and isinstance(high, (int, float)) and low > high:
            err("range has min greater than max")
    for affiliation in record.get("affiliations", []) if isinstance(record.get("affiliations"), list) else []:
        start, end = affiliation.get("start_year"), affiliation.get("end_year")
        if isinstance(start, int) and isinstance(end, int) and start > end:
            err("affiliation has start_year after end_year")
        if affiliation.get("current") is True and "end_year" in affiliation:
            err("a current affiliation must not have an end_year")


def check_references(records, errors):
    """records: list of (rel, record, is_example)."""
    real = {r["id"]: r for _, r, ex in records if not ex and isinstance(r.get("id"), str)}
    everything = {r["id"]: r for _, r, _ in records if isinstance(r.get("id"), str)}

    def resolve(rel, is_example, target, allowed, label):
        pool = everything if is_example else real
        found = pool.get(target)
        if found is None:
            if target in everything:
                errors.append(f"{rel}: {label} {target!r} points to an example record")
            else:
                errors.append(f"{rel}: {label} {target!r} does not exist")
        elif found.get("entity_type") not in allowed:
            errors.append(f"{rel}: {label} {target!r} must be a {' or '.join(allowed)} record")

    for rel, record, is_example in records:
        entity = record.get("entity_type")
        if entity == "fund" and isinstance(record.get("firm_id"), str):
            resolve(rel, is_example, record["firm_id"], ("firm",), "firm_id")
        if entity == "program" and isinstance(record.get("operator_firm_id"), str):
            resolve(rel, is_example, record["operator_firm_id"], ("firm",), "operator_firm_id")
        if entity == "person":
            for affiliation in record.get("affiliations", []) or []:
                target = affiliation.get("organization_id") if isinstance(affiliation, dict) else None
                if isinstance(target, str):
                    resolve(rel, is_example, target, ("firm", "program"), "organization_id")


def validate(root: Path | None = None, include_examples: bool = False, today: dt.date | None = None):
    """Return (errors, counts). `errors` is a list of strings; empty means valid."""
    root = (root or default_root()).resolve()
    errors: list[str] = []
    ctx = {
        "root": root,
        "today": today or dt.date.today(),
        "validators": build_validators(root / "schema"),
        "sectors": set(load_json(root / "taxonomy" / "sectors.json")["sectors"]),
        "regions": set(load_json(root / "taxonomy" / "regions.json")["regions"]),
        "suppressed": set(load_json(root / "suppression.json")["sha256"]),
    }

    files = [(path, False) for path in sorted((root / "records").rglob("*.json"))]
    if include_examples:
        files += [(path, True) for path in sorted((root / "examples").rglob("*.json"))]

    loaded = []
    seen: dict[str, str] = {}
    counts = {entity: 0 for entity in ENTITY_DIRS}
    for path, is_example in files:
        rel = path.relative_to(root).as_posix()
        try:
            record = load_json(path)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            errors.append(f"{rel}: not valid JSON: {exc}")
            continue
        if not isinstance(record, dict):
            errors.append(f"{rel}: top level must be an object")
            continue
        check_record(record, path, rel, is_example, ctx, errors)
        record_id = record.get("id")
        if isinstance(record_id, str):
            if record_id in seen:
                errors.append(f"{rel}: duplicate id {record_id!r} (also in {seen[record_id]})")
            else:
                seen[record_id] = rel
        if record.get("entity_type") in counts:
            counts[record["entity_type"]] += 1
        loaded.append((rel, record, is_example))

    check_references(loaded, errors)
    return errors, counts


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--include-examples", action="store_true", help="also validate examples/")
    parser.add_argument("--root", type=Path, default=None, help="path to data/investors")
    args = parser.parse_args(argv)

    errors, counts = validate(args.root, args.include_examples)
    summary = ", ".join(f"{count} {ENTITY_DIRS[entity]}" for entity, count in counts.items())
    if errors:
        for line in errors:
            print(f"ERROR {line}")
        print(f"\n{len(errors)} error(s). Checked: {summary}.")
        return 1
    print(f"OK. Checked: {summary}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
