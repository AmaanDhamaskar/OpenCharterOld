# Open investor database

A structured, sourced, open dataset of startup funding sources: venture firms, the people who invest
at them, angels, funds, accelerators and fellowships, and grants. It ships with OpenCharter so that a
new instance starts with investor search and profiles instead of an empty table.

**Status: structure only.** No real records have been added yet. `examples/` holds fictional records
that show the format and exercise the validator.

## Layout

```
data/investors/
  README.md            This file
  CONTRIBUTING.md      Sourcing and privacy rules for anyone adding records
  schema/              JSON Schema (draft 2020-12) for each entity type, plus shared definitions
  taxonomy/            Allowed sector slugs and region slugs
  records/             The dataset: one JSON file per entity
    firms/<a-z0-9>/<id>.json
    people/<a-z0-9>/<id>.json
    funds/<a-z0-9>/<id>.json
    programs/<a-z0-9>/<id>.json
    grants/<a-z0-9>/<id>.json
  examples/            Fictional records; never seeded into an instance
  suppression.json     Hashes of ids removed on request; blocks re-adding them
  tools/
    validate.py        Validator run in CI
    test_validate.py   Self-test for the validator
    requirements.txt
```

Records are sharded by the first character of their id so that no directory grows too large.

## Entities

| Type | What it is | Schema | Key links |
| --- | --- | --- | --- |
| `firm` | Venture firm, angel group, corporate venture arm, family office, studio | `schema/firm.schema.json` | none |
| `person` | A partner, principal, angel or program lead, in a professional capacity | `schema/person.schema.json` | `affiliations[].organization_id` -> firm or program |
| `fund` | A specific vehicle managed by a firm | `schema/fund.schema.json` | `firm_id` -> firm |
| `program` | Accelerator, incubator, fellowship, competition | `schema/program.schema.json` | `operator_firm_id` -> firm (optional) |
| `grant` | Non-dilutive funding opportunity | `schema/grant.schema.json` | none |

An angel investor is a `person` with `investor_type: "angel"` and no firm affiliation.

## Record anatomy

Every record has:

- `schema_version`, `entity_type`, `id` (a stable slug, unique across the whole database);
- the entity's own fields;
- `sources`: the public pages or filings the record was built from, each with `url`, `type` and
  `retrieved_at`;
- `provenance`: for every substantive top-level field, the ids of the sources that support it;
- `record_status` (`draft`, `verified`, `stale`) and `last_verified`.

Shortened example:

```json
{
  "schema_version": "1.0",
  "entity_type": "firm",
  "id": "example-northlight-ventures",
  "name": "Northlight Ventures (fictional example)",
  "firm_type": "venture_capital",
  "focus": { "stages": ["pre_seed", "seed"], "sectors": ["developer_tools"], "geographies": ["US"] },
  "check_size": { "currency": "USD", "min": 250000, "max": 1500000 },
  "record_status": "draft",
  "last_verified": "2026-12-01",
  "sources": [
    { "id": "s1", "url": "https://example.com/northlight/about", "type": "official_website", "retrieved_at": "2026-12-01" }
  ],
  "provenance": { "name": ["s1"], "firm_type": ["s1"], "focus": ["s1"], "check_size": ["s1"] }
}
```

## Rules the validator enforces

1. Each record matches its schema; unknown fields are rejected.
2. Files sit at `records/<type>/<first character of id>/<id>.json`.
3. Ids are unique. Ids starting with `example-` are reserved for `examples/`.
4. Every substantive field has a provenance entry, and every source is cited.
5. Sources are `https`, are not dated in the future, and do not come from a disallowed domain
   (professional networks, paid investor databases, contact-finding services).
6. Person records contain no email addresses or phone numbers. Organizations may list only a shared
   role address such as `pitch@`.
7. Sectors and regions come from `taxonomy/`.
8. Links between records resolve, and real records never point to examples.
9. Removed ids on the suppression list cannot be re-added.

Run it:

```
pip install -r data/investors/tools/requirements.txt
python data/investors/tools/validate.py --include-examples
python data/investors/tools/test_validate.py
```

## Privacy and removal

This dataset describes people only in their public, professional role as investors. It never holds
personal email addresses, phone numbers, home addresses, family details or anything not published by
the person or their organization for a professional audience.

Anyone listed can ask for correction or removal by opening an issue or contacting the maintainer.
Removal deletes the record, removes references to it, and adds the SHA-256 hash of its id to
`suppression.json` so it is not re-added. Removal requests are handled before any other data work.

## How OpenCharter uses it

`packages/investor-db` loads `records/` and seeds the instance's `investors` tables on install and on
upgrade. Founders' private notes, pipeline stages, emails and deck analytics live only in the
instance database. Nothing flows from an instance back to this folder.

## Licence

The investor dataset is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](LICENSE).

The schemas, tools and documentation are licensed under [AGPL-3.0-or-later](../../LICENSE).
