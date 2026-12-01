# Contributing to the investor database

Outside contributions are not open yet. These rules apply to maintainers now and to contributors
later.

## What belongs here

- Organizations and programs that fund or support startups, and the people who make or lead those
  investment decisions, described from public professional sources.
- Facts a founder needs to decide whether to approach: stage, sector and geography focus, typical
  check size, whether they lead, how they prefer to be approached, application cycles.

## What never belongs here

- Personal contact details: personal email, phone, home address, private social accounts.
- Anything about a person's private life, health, family, politics, religion or finances.
- Private individuals who have not publicly presented themselves as investors.
- Opinions, ratings, rumours or founder gossip about an investor.
- Text copied from a firm's marketing or from another database. Write short neutral summaries.
- Data from a founder's own OpenCharter instance, inbox or LinkedIn export.

## Acceptable sources

| Source type | Examples |
| --- | --- |
| `public_filing` | SEC Form D and Form ADV data sets and filings |
| `official_website` | The firm's or program's own site, including team and "how to pitch" pages |
| `press_release` | The organization's own announcements |
| `public_announcement` | A public post by the organization or the person about their own investing |
| `government_site` | Grant program pages on government sites |
| `self_submitted` | A record or correction submitted by the organization or person it describes |

Not acceptable as sources: LinkedIn, paid or scraped investor databases, contact-finding services, or
any site whose terms prohibit reuse. The validator blocks the common ones; the rule covers all of
them. Do not scrape. Do not automate collection against a site that disallows it.

## Adding or changing a record

1. Pick an id: lowercase slug of the name (`acme-ventures`, `jane-doe-acme`). Keep ids stable.
2. Create `records/<type>/<first character of id>/<id>.json`.
3. Fill only the fields you can source. Leave the rest out; do not guess.
4. List every source with the date you retrieved it, and map every field in `provenance`.
5. Set `record_status` to `draft`. A second maintainer who re-checks the sources sets `verified`.
6. Run the validator and the self-test.
7. One pull request per small batch, with the sources easy to check.

## Keeping records current

- A record whose `last_verified` is older than 12 months is marked `stale` by a maintenance job and
  shown as such in the product.
- When a person leaves a firm, set `current: false` and add `end_year` to that affiliation instead of
  deleting it.

## Taxonomy changes

Add a sector or region slug to `taxonomy/` in the same pull request that first uses it, and only when
no existing slug fits.

## Removal requests

See `README.md`. Handle them first, and never argue with the requester in public.
