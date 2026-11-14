from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import store


class SpecialModeStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.settings_path = Path(self.temp_dir.name) / "settings.json"
        self.patch_path = patch.object(store, "PATH", str(self.settings_path))
        self.patch_path.start()
        self.old_data = store._data
        store._data = {}

    def tearDown(self) -> None:
        store._data = self.old_data
        self.patch_path.stop()
        self.temp_dir.cleanup()

    def test_special_rooms_are_normalized_and_removed_with_room(self) -> None:
        store.set_special_rooms([" Creator ", "creator", "second"])
        self.assertEqual(store.get()["special_rooms"], ["creator", "second"])

        store.forget_room("CREATOR")

        self.assertEqual(store.get()["special_rooms"], ["second"])

    def test_trusted_user_and_block_status_are_persisted(self) -> None:
        store.save_trusted_user({
            "id": "12345", "nickname": "Person", "unique_id": "@person",
            "category": "staff", "note": "Support",
        })
        store.record_block("12345", "creator")
        store.record_block("12345", "creator")
        store.record_block("12345", "second")
        store.record_unblock("12345", "CREATOR")

        saved = json.loads(self.settings_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["trusted_users"], [{
            "id": "12345", "nickname": "Person", "unique_id": "person",
            "category": "family", "note": "Support", "country": "",
        }])
        self.assertEqual(saved["blocked_users"], {"12345": ["second"]})

        store.record_unblock("12345", "second")
        self.assertEqual(store.get()["blocked_users"], {})

    def test_trusted_user_requires_numeric_id(self) -> None:
        with self.assertRaisesRegex(ValueError, "phải là số"):
            store.save_trusted_user({"id": "not-an-id"})

    def test_user_history_deduplicates_and_fills_missing_profile_fields(self) -> None:
        self.assertTrue(store.record_seen_user({"id": "12345", "unique_id": "@person", "nickname": "Person"}))
        self.assertFalse(store.record_seen_user({"id": "12345", "unique_id": "person", "nickname": "Person"}))

        user = store.update_seen_user("12345", {"country": "VN", "country_error": ""})
        self.assertEqual(user["unique_id"], "person")
        self.assertEqual(user["country"], "VN")
        users, total = store.search_user_history("person")
        self.assertEqual(total, 1)
        self.assertEqual(users[0]["id"], "12345")

    def test_trusted_user_uses_unique_id_and_country_from_history(self) -> None:
        store.record_seen_user({"id": "12345", "unique_id": "person", "nickname": "Person"})
        store.update_seen_user("12345", {"country": "VN"})

        store.save_trusted_user({"id": "12345"})

        trusted = store.get()["trusted_users"][0]
        self.assertEqual(trusted["unique_id"], "person")
        self.assertEqual(trusted["country"], "VN")

    def test_user_history_filters_by_country_and_family(self) -> None:
        store.record_seen_user({"id": "12345", "unique_id": "person"})
        store.update_seen_user("12345", {"country": "VN"})
        store.record_seen_user({"id": "67890", "unique_id": "other"})
        store.save_trusted_user({"id": "12345"})

        users, total = store.search_user_history(country="known", family="only")

        self.assertEqual(total, 1)
        self.assertEqual([user["id"] for user in users], ["12345"])

        users, total = store.search_user_history(country="unknown")
        self.assertEqual(total, 1)
        self.assertEqual([user["id"] for user in users], ["67890"])


if __name__ == "__main__":
    unittest.main()
