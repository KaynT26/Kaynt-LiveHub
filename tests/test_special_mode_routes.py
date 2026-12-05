from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

import app as web
import store


class SpecialModeRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.path_patch = patch.object(store, "PATH", str(Path(self.temp_dir.name) / "settings.json"))
        self.path_patch.start()
        self.old_data = store._data
        store._data = {}
        self.client = web.app.test_client()

    def tearDown(self) -> None:
        store._data = self.old_data
        self.path_patch.stop()
        self.temp_dir.cleanup()

    def test_frontend_auth_api_logs_in_and_logs_out_with_csrf(self) -> None:
        with patch.object(web, "_password", return_value="secret"):
            auth_response = self.client.get("/api/auth")
            self.assertEqual(auth_response.status_code, 200)
            csrf_token = auth_response.get_json()["csrf_token"]

            rejected = self.client.post(
                "/api/login",
                json={"password": "wrong", "csrf_token": csrf_token},
            )
            self.assertEqual(rejected.status_code, 401)
            self.assertIn("Mật khẩu", rejected.get_json()["error"])

            login_response = self.client.post(
                "/api/login",
                json={"password": "secret", "csrf_token": csrf_token, "next": "/"},
            )
            self.assertEqual(login_response.status_code, 200)
            self.assertTrue(login_response.get_json()["authenticated"])
            logout_response = self.client.post(
                "/api/logout",
                json={"csrf_token": login_response.get_json()["csrf_token"]},
            )

        self.assertEqual(logout_response.status_code, 200)
        with self.client.session_transaction() as current_session:
            self.assertNotIn("authenticated", current_session)

    def test_block_sync_targets_only_selected_rooms_and_reports_partial_failure(self) -> None:
        store.set_special_rooms(["alpha", "beta", "gamma"])
        room_ids = {"alpha": "room-a", "beta": "room-b", "gamma": "room-c"}

        def run_block(request: tuple[str, str], _timeout: int) -> None:
            if request[0] == "room-b":
                raise web.moderation.ModError("Room unavailable")

        with (
            patch.object(web, "_block_allowed", return_value=True),
            patch.object(web.hub, "room_names", return_value={"alpha", "beta", "gamma"}),
            patch.object(web.hub, "room_ids", side_effect=lambda uid: {"room_id": room_ids[uid]}) as get_room,
            patch.object(web.hub, "_call", side_effect=run_block) as run_call,
            patch.object(web.moderation, "block_user", new=lambda room_id, user_id: (room_id, user_id)),
        ):
            response = self.client.post("/api/special-mode/block-user", json={"user_id": "98765"})

        self.assertEqual(response.status_code, 200)
        result = response.get_json()
        self.assertEqual([item["room"] for item in result["statuses"]], ["alpha", "beta", "gamma"])
        self.assertEqual([item["ok"] for item in result["statuses"]], [True, False, True])
        self.assertEqual(get_room.call_args_list, [call("alpha"), call("beta"), call("gamma")])
        self.assertEqual(run_call.call_count, 3)
        self.assertEqual(store.get()["blocked_users"], {"98765": ["alpha", "gamma"]})

    def test_room_block_returns_persisted_user_details(self) -> None:
        with (
            patch.object(web, "_block_allowed", return_value=True),
            patch.object(web.hub, "room_ids", return_value={"room_id": "room-a"}),
            patch.object(web.hub, "_call"),
            patch.object(web.moderation, "block_user", new=lambda *_args: None),
        ):
            response = self.client.post(
                "/api/rooms/alpha/block-user",
                json={"user_id": "98765", "unique_id": "@person"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["blocked_user_details"], {
            "98765": {"unique_id": "person"},
        })

    def test_explicit_block_room_works_without_special_selection(self) -> None:
        with (
            patch.object(web, "_block_allowed", return_value=True),
            patch.object(web.hub, "room_names", return_value={"alpha"}),
            patch.object(web.hub, "room_ids", return_value={"room_id": "room-a"}),
            patch.object(web.hub, "_call"),
            patch.object(web.moderation, "block_user", new=lambda *_args: None),
        ):
            response = self.client.post(
                "/api/special-mode/block-user",
                json={"user_id": "98765", "rooms": ["alpha"]},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["statuses"], [{"room": "alpha", "ok": True}])

    def test_block_uses_provided_id_even_when_unique_id_has_a_saved_id(self) -> None:
        store.set_special_rooms(["alpha"])
        store.record_seen_user({"id": "45678", "unique_id": "person"})

        with (
            patch.object(web, "_block_allowed", return_value=True),
            patch.object(web.hub, "room_names", return_value={"alpha"}),
            patch.object(web.hub, "room_ids", return_value={"room_id": "room-a"}),
            patch.object(web.hub, "_call") as run_call,
            patch.object(web.moderation, "block_user", new=lambda room_id, user_id: (room_id, user_id)),
        ):
            response = self.client.post(
                "/api/special-mode/block-user",
                json={"user_id": "98765", "unique_id": "@person"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(run_call.call_args.args[0], ("room-a", "98765"))
        self.assertEqual(response.get_json()["user_id"], "98765")
        self.assertEqual(store.get()["blocked_users"], {"98765": ["alpha"]})

    def test_refresh_user_id_fetches_numeric_id_and_updates_user_history(self) -> None:
        store.record_seen_user({"id": "12345", "unique_id": "person", "nickname": "Person"})
        store.update_seen_user("12345", {"country": "VN"})
        response_data = Mock()
        response_data.is_error = False
        response_data.json.return_value = {
            "code": 200,
            "numeric_user_id": "67890",
        }

        with patch.object(web.httpx, "get", return_value=response_data) as euler:
            response = self.client.post(
                "/api/user-history/12345/refresh-id",
                json={"unique_id": "@person"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["user_id"], "67890")
        self.assertEqual(euler.call_args.args[0], "https://api.eulerstream.com/webcast/anchors/person/user_id")
        self.assertEqual(euler.call_args.kwargs["timeout"], 10.0)
        self.assertIsNone(store.user_history("12345"))
        self.assertEqual(store.user_history("67890")["country"], "VN")

    def test_manual_unique_id_lookup_resolves_and_saves_numeric_id(self) -> None:
        response_data = Mock()
        response_data.is_error = False
        response_data.json.return_value = {
            "code": 200,
            "numeric_user_id": "67890",
        }

        with patch.object(web.httpx, "get", return_value=response_data) as euler:
            response = self.client.post("/api/user-id/lookup", json={"unique_id": "@person"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["user_id"], "67890")
        euler.assert_called_once()
        self.assertEqual(euler.call_args.args[0], "https://api.eulerstream.com/webcast/anchors/person/user_id")
        self.assertEqual(store.user_history("67890")["unique_id"], "person")

    def test_unblock_sync_targets_selected_rooms_and_clears_successful_records(self) -> None:
        store.set_special_rooms(["alpha", "beta"])
        store.record_block("98765", "alpha")
        store.record_block("98765", "beta")
        room_ids = {"alpha": "room-a", "beta": "room-b"}

        def run_unblock(request: tuple[str, str], _timeout: int) -> None:
            if request[0] == "room-b":
                raise web.moderation.ModError("Room unavailable")

        with (
            patch.object(web, "_block_allowed", return_value=True),
            patch.object(web.hub, "room_names", return_value={"alpha", "beta"}),
            patch.object(web.hub, "room_ids", side_effect=lambda uid: {"room_id": room_ids[uid]}) as get_room,
            patch.object(web.hub, "_call", side_effect=run_unblock) as run_call,
            patch.object(web.moderation, "unblock_user", new=lambda room_id, user_id: (room_id, user_id)),
        ):
            response = self.client.post("/api/special-mode/unblock-user", json={"user_id": "98765"})

        self.assertEqual(response.status_code, 200)
        result = response.get_json()
        self.assertEqual([item["room"] for item in result["statuses"]], ["alpha", "beta"])
        self.assertEqual([item["ok"] for item in result["statuses"]], [True, False])
        self.assertEqual(get_room.call_args_list, [call("alpha"), call("beta")])
        self.assertEqual(run_call.call_count, 2)
        self.assertEqual(result["blocked_users"], {"98765": ["beta"]})

    def test_unblock_room_endpoint_updates_only_that_rooms_record(self) -> None:
        store.record_block("98765", "alpha")
        store.record_block("98765", "beta")

        with (
            patch.object(web, "_block_allowed", return_value=True),
            patch.object(web.hub, "room_ids", return_value={"room_id": "room-a"}) as get_room,
            patch.object(web.hub, "_call") as run_call,
            patch.object(web.moderation, "unblock_user", new=lambda room_id, user_id: (room_id, user_id)),
        ):
            response = self.client.post("/api/rooms/alpha/unblock-user", json={"user_id": "98765"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["blocked_users"], {"98765": ["beta"]})
        get_room.assert_called_once_with("alpha")
        run_call.assert_called_once()

    def test_room_selection_rejects_rooms_not_in_livehub(self) -> None:
        with (
            patch.object(web.hub, "room_names", return_value={"alpha"}),
            patch.object(web.hub, "snapshot", side_effect=AssertionError("Room selection must not build a full snapshot")),
        ):
            response = self.client.post("/api/special-mode", json={"rooms": ["alpha", "unknown"]})

        self.assertEqual(response.status_code, 400)
        self.assertIn("unknown", response.get_json()["error"])
        self.assertEqual(store.get()["special_rooms"], [])

    def test_room_label_color_response_preserves_special_mode_state(self) -> None:
        store.save_room("alpha", auto_reconnect=True, auto_record=False)
        store.set_special_rooms(["alpha"])

        response = self.client.post("/api/rooms/ALPHA/label-color", json={"color": "#12AB34"})

        self.assertEqual(response.status_code, 200)
        result = response.get_json()
        self.assertEqual(result["rooms"], ["alpha"])
        self.assertEqual(result["room_colors"], {"alpha": "#12ab34"})
        self.assertEqual(store.get()["room_colors"], {"alpha": "#12ab34"})

    def test_user_history_route_applies_country_and_family_filters(self) -> None:
        store.record_seen_user({"id": "12345", "unique_id": "person"})
        store.update_seen_user("12345", {"country": "VN"})
        store.record_seen_user({"id": "67890", "unique_id": "other"})
        store.save_trusted_user({"id": "12345"})

        response = self.client.get("/api/user-history?country=known&family=only")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["total"], 1)
        self.assertEqual([user["id"] for user in response.get_json()["users"]], ["12345"])

    def test_country_lookup_uses_new_route_then_legacy_alias_and_saves_country(self) -> None:
        store.record_seen_user({"id": "98765", "unique_id": "person", "nickname": "Person"})
        not_found = Mock(status_code=404, is_error=True)
        not_found.json.return_value = {"message": "Not Found"}
        profile_response = Mock(status_code=200, is_error=False)
        profile_response.json.return_value = {
            "success": True,
            "profile": {"unique_id": "person", "nickname": "Person", "country": "VN"},
        }

        with patch.dict(os.environ, {
            "KAYNT_API_URL": "https://api.kaynt.cloud",
            "KAYNT_KEY": "test-key",
            "KAYNT_DEVICE_ID": "device-1",
        }), patch.object(web.httpx, "post", side_effect=[not_found, profile_response]) as kaynt:
            response = self.client.post("/api/user-history/98765/country", json={"unique_id": "person"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["user"]["country"], "VN")
        self.assertEqual(kaynt.call_args_list[0].args[0], "https://api.kaynt.cloud/api/user-basic")
        self.assertEqual(kaynt.call_args_list[1].args[0], "https://api.kaynt.cloud/api/joinwatch/user-basic")
        self.assertEqual(kaynt.call_args_list[1].kwargs["headers"], {
            "x-api-key": "test-key", "X-Device-Id": "device-1",
        })
        self.assertEqual(store.user_history("98765")["country"], "VN")

    def test_user_check_calls_key_endpoint(self) -> None:
        result = Mock(status_code=200, is_error=False)
        result.json.return_value = {
            "filter": {"unique_id": "person"},
            "rooms": [],
            "details": [],
            "profile": {"unique_id": "person", "nickname": "Person", "country": "VN"},
        }

        with patch.dict(os.environ, {"KAYNT_KEY": "test-key"}), \
                patch.object(web.httpx, "post", return_value=result) as kaynt:
            response = self.client.post(
                "/api/user-history/98765/check",
                json={"unique_id": "person"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(kaynt.call_args.args[0], "https://api.kaynt.cloud/api/check-user/api-key")
        self.assertEqual(kaynt.call_args.kwargs["headers"], {"x-api-key": "test-key"})
        self.assertEqual(kaynt.call_args.kwargs["json"], {"unique_id": "person", "include_profile": True})
        self.assertEqual(response.get_json()["check"]["filter"]["unique_id"], "person")
        self.assertEqual(store.user_history("98765")["country"], "VN")

    def test_user_check_skips_profile_lookup_when_country_is_already_saved(self) -> None:
        store.record_seen_user({"id": "98765", "unique_id": "person", "nickname": "Person"})
        store.update_seen_user("98765", {"country": "VN"})
        result = Mock(status_code=200, is_error=False)
        result.json.return_value = {"filter": {"unique_id": "person"}, "rooms": [], "details": []}

        with patch.dict(os.environ, {"KAYNT_KEY": "test-key"}), \
                patch.object(web.httpx, "post", return_value=result) as kaynt:
            response = self.client.post(
                "/api/user-history/98765/check",
                json={"unique_id": "person"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(kaynt.call_args.kwargs["json"], {"unique_id": "person", "include_profile": False})

    def test_kaynt_api_reports_missing_key_without_exposing_credentials(self) -> None:
        with patch.dict(os.environ, {"KAYNT_KEY": ""}, clear=False):
            response = self.client.post("/api/user-history/98765/check", json={"unique_id": "person"})

        self.assertEqual(response.status_code, 503)
        self.assertIn("KAYNT_KEY", response.get_json()["error"])


if __name__ == "__main__":
    unittest.main()
