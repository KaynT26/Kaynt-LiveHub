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

    def test_room_label_color_is_normalized_and_removed_with_room(self) -> None:
        store.set_room_color(" Creator ", "#AABBCC")

        self.assertEqual(store.get()["room_colors"], {"creator": "#aabbcc"})

        store.forget_room("CREATOR")

        self.assertEqual(store.get()["room_colors"], {})

    def test_trusted_user_and_block_status_are_persisted(self) -> None:
        store.save_trusted_user({
            "id": "12345", "nickname": "Person", "unique_id": "@person",
            "category": "staff", "note": "Support",
        })
        store.record_block("12345", "creator", {"unique_id": "@person", "nickname": "Person"})
        store.record_block("12345", "creator")
        store.record_block("12345", "second")
        store.record_unblock("12345", "CREATOR")

        saved = json.loads(self.settings_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["trusted_users"], [{
            "id": "12345", "nickname": "Person", "unique_id": "person",
            "category": "family", "note": "Support", "country": "",
        }])
        self.assertEqual(saved["blocked_users"], {"12345": ["second"]})
        self.assertEqual(saved["blocked_user_details"], {
            "12345": {"unique_id": "person", "nickname": "Person"},
        })

        store.record_unblock("12345", "second")
        self.assertEqual(store.get()["blocked_users"], {})
        self.assertEqual(store.get()["blocked_user_details"], {})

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

    def test_user_room_visits_keep_first_and_latest_join_time(self) -> None:
        user = {"id": "12345", "unique_id": "person", "nickname": "Person"}
        store.record_user_room_visit(user, "Creator", 1000)
        store.record_user_room_visit(user, "creator", 1200)
        store.record_user_room_visit(user, "second", 1100)

        self.assertEqual(store.user_history("12345")["room_visits"], {
            "creator": {"first_seen": 1000, "last_seen": 1200, "visits": 2},
            "second": {"first_seen": 1100, "last_seen": 1100, "visits": 1},
        })

    def test_user_history_saves_avatar_and_level_details_from_later_events(self) -> None:
        store.record_seen_user({"id": "12345", "unique_id": "person"})
        store.record_seen_user({
            "id": "12345",
            "avatar": "https://example.test/avatar.jpg",
            "gift_level": 25,
            "gift_icon": "https://example.test/level.png",
            "fan": {"name": "Club", "level": 12, "icon": "https://example.test/club.png", "ignored": "value"},
        })

        user = store.user_history("12345")
        self.assertEqual(user["avatar"], "https://example.test/avatar.jpg")
        self.assertEqual(user["gift_level"], 25)
        self.assertEqual(user["gift_icon"], "https://example.test/level.png")
        self.assertEqual(user["fan"], {
            "name": "Club", "level": 12, "icon": "https://example.test/club.png",
        })

    def test_user_id_lookup_and_refresh_follow_unique_id(self) -> None:
        store.record_seen_user({"id": "12345", "unique_id": "@person", "nickname": "Person"})
        store.save_trusted_user({"id": "12345"})

        self.assertEqual(store.user_id_for_unique_id("PERSON"), "12345")
        updated = store.refresh_user_history_id("12345", "67890", "person")

        self.assertEqual(updated["id"], "67890")
        self.assertEqual(updated["unique_id"], "person")
        self.assertIsNone(store.user_history("12345"))
        self.assertEqual(store.get()["trusted_users"][0]["id"], "67890")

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
