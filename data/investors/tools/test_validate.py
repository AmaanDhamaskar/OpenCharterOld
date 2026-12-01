#!/usr/bin/env python3
"""Self-test for validate.py: the shipped data passes, and each rule rejects a broken record."""

from __future__ import annotations

import copy
import hashlib
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate as v  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def load(rel):
    return json.loads((ROOT / rel).read_text(encoding="utf-8"))


FIRM = load("examples/firms/example-northlight-ventures.json")
PERSON = load("examples/people/example-avery-quill.json")
FUND = load("examples/funds/example-northlight-fund-ii.json")


class ValidatorTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        for name in ("schema", "taxonomy"):
            shutil.copytree(ROOT / name, self.tmp / name)
        shutil.copy(ROOT / "suppression.json", self.tmp / "suppression.json")
        (self.tmp / "records").mkdir()
        (self.tmp / "examples").mkdir()

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def put(self, record, example=True, path=None):
        folder = v.ENTITY_DIRS[record["entity_type"]]
        if path is None:
            if example:
                path = f"examples/{folder}/{record['id']}.json"
            else:
                path = f"records/{folder}/{record['id'][0]}/{record['id']}.json"
        target = self.tmp / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(record), encoding="utf-8")

    def errors(self):
        found, _ = v.validate(self.tmp, include_examples=True)
        return found

    def assert_rejected(self, needle):
        found = self.errors()
        self.assertTrue(any(needle in line for line in found), f"expected {needle!r} in {found}")

    def real_firm(self):
        firm = copy.deepcopy(FIRM)
        firm["id"] = "northlight-ventures"
        return firm

    # --- passing cases ---------------------------------------------------------

    def test_shipped_data_is_valid(self):
        found, counts = v.validate(ROOT, include_examples=True)
        self.assertEqual(found, [])
        self.assertEqual(sum(counts.values()), 5)

    def test_shipped_records_folder_is_valid_and_empty(self):
        found, counts = v.validate(ROOT, include_examples=False)
        self.assertEqual(found, [])
        self.assertEqual(sum(counts.values()), 0)

    def test_valid_set_passes(self):
        self.put(FIRM)
        self.put(PERSON)
        self.put(FUND)
        self.assertEqual(self.errors(), [])

    def test_real_record_in_shard_passes(self):
        self.put(self.real_firm(), example=False)
        self.assertEqual(self.errors(), [])

    # --- rejections --------------------------------------------------------------

    def test_schema_violation(self):
        firm = copy.deepcopy(FIRM)
        firm["firm_type"] = "hedge_fund"
        self.put(firm)
        self.assert_rejected("schema: firm_type")

    def test_unknown_property(self):
        person = copy.deepcopy(PERSON)
        person["phone"] = "n/a"
        self.put(FIRM)
        self.put(person)
        self.assert_rejected("schema: (root)")

    def test_missing_provenance(self):
        firm = copy.deepcopy(FIRM)
        del firm["provenance"]["check_size"]
        self.put(firm)
        self.assert_rejected("field 'check_size' has no provenance entry")

    def test_unknown_source_reference(self):
        firm = copy.deepcopy(FIRM)
        firm["provenance"]["name"] = ["s9"]
        self.put(firm)
        self.assert_rejected("cites unknown source 's9'")

    def test_disallowed_source_domain(self):
        firm = copy.deepcopy(FIRM)
        firm["sources"][0]["url"] = "https://www.linkedin.com/company/northlight"
        self.put(firm)
        self.assert_rejected("source domain is not allowed")

    def test_future_retrieval_date(self):
        firm = copy.deepcopy(FIRM)
        firm["sources"][0]["retrieved_at"] = "2999-01-01"
        self.put(firm)
        self.assert_rejected("retrieval date in the future")

    def test_email_in_person_record(self):
        person = copy.deepcopy(PERSON)
        person["bio"] = "Reach Avery at avery@example.com."
        self.put(FIRM)
        self.put(person)
        self.assert_rejected("person records must not contain email addresses")

    def test_phone_in_free_text(self):
        firm = copy.deepcopy(FIRM)
        firm["description"] = "Call +1 (555) 010-9999 to pitch."
        self.put(firm)
        self.assert_rejected("possible phone number")

    def test_years_and_dates_are_not_phone_numbers(self):
        firm = copy.deepcopy(FIRM)
        firm["description"] = "Fictional firm active 2018-2024; Fund II closed on 2024-06-30."
        self.put(firm)
        self.assertEqual(self.errors(), [])

    def test_personal_address_as_role_email(self):
        firm = copy.deepcopy(FIRM)
        firm["contact_preference"]["role_email"] = "avery.quill@example.com"
        self.put(firm)
        self.assert_rejected("does not look like a shared role address")

    def test_unknown_sector(self):
        firm = copy.deepcopy(FIRM)
        firm["focus"]["sectors"] = ["underwater_basket_weaving"]
        self.put(firm)
        self.assert_rejected("unknown sector")

    def test_unknown_region(self):
        firm = copy.deepcopy(FIRM)
        firm["focus"]["geographies"] = ["atlantis"]
        self.put(firm)
        self.assert_rejected("unknown region")

    def test_dangling_reference(self):
        self.put(FUND)
        self.assert_rejected("firm_id 'example-northlight-ventures' does not exist")

    def test_real_record_cannot_reference_example(self):
        fund = copy.deepcopy(FUND)
        fund["id"] = "northlight-fund-ii"
        self.put(FIRM)
        self.put(fund, example=False)
        self.assert_rejected("points to an example record")

    def test_wrong_location(self):
        self.put(self.real_firm(), path="records/firms/northlight-ventures.json")
        self.assert_rejected("wrong location")

    def test_file_name_must_match_id(self):
        self.put(FIRM, path="examples/firms/something-else.json")
        self.assert_rejected("file name must be")

    def test_example_prefix_rules(self):
        firm = copy.deepcopy(FIRM)
        self.put(firm, example=False)
        self.assert_rejected('real record ids must not start with "example-"')

    def test_duplicate_id(self):
        self.put(FIRM)
        self.put(FIRM, path="examples/firms/copy/example-northlight-ventures.json")
        self.assert_rejected("duplicate id")

    def test_min_greater_than_max(self):
        firm = copy.deepcopy(FIRM)
        firm["check_size"] = {"currency": "USD", "min": 10, "max": 5}
        self.put(firm)
        self.assert_rejected("min greater than max")

    def test_suppressed_id(self):
        firm = self.real_firm()
        digest = hashlib.sha256(firm["id"].encode()).hexdigest()
        (self.tmp / "suppression.json").write_text(json.dumps({"version": "1.0", "sha256": [digest]}))
        self.put(firm, example=False)
        self.assert_rejected("suppression list")

    def test_invalid_json(self):
        target = self.tmp / "examples/firms/example-broken.json"
        target.parent.mkdir(parents=True)
        target.write_text("{not json", encoding="utf-8")
        self.assert_rejected("not valid JSON")


if __name__ == "__main__":
    unittest.main(verbosity=1)
