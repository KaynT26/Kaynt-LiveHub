from __future__ import annotations

import asyncio
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import live_manager
import store


class FakeResponse:
    status_code = 200

    def json(self) -> dict:
        return {"data": {"id": "123", "stream_url": {}}}

    def raise_for_status(self) -> None:
        pass


class FakeAsyncClient:
    calls = []

    def __init__(self, **kwargs) -> None:
        self.kwargs = kwargs
        self.__class__.calls.append(self)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args) -> None:
        pass

    async def get(self, url: str, *, params: dict) -> FakeResponse:
        self.url = url
        self.params = params
        return FakeResponse()


class RoomInfoRequestTests(unittest.TestCase):
    def setUp(self) -> None:
        FakeAsyncClient.calls = []
        self.client = SimpleNamespace(web=SimpleNamespace(params={"aid": 1988}, headers={}))
        self.config = {"_sid": "session-cookie", "_idc": "alisg"}

    def test_cookie_is_sent_on_direct_tiktok_request_not_client_web(self) -> None:
        with patch.object(live_manager.httpx, "AsyncClient", FakeAsyncClient):
            room_info = asyncio.run(
                live_manager._fetch_room_info(
                    self.client, "123", self.config, None, authenticated=True
                )
            )

        request = FakeAsyncClient.calls[0]
        self.assertEqual(room_info["id"], "123")
        self.assertEqual(request.url, "https://webcast.tiktok.com/webcast/room/info/")
        self.assertEqual(request.params["room_id"], "123")
        self.assertEqual(
            request.kwargs["cookies"],
            {
                "sessionid": "session-cookie",
                "sessionid_ss": "session-cookie",
                "sid_tt": "session-cookie",
                "tt-target-idc": "alisg",
            },
        )
        self.assertNotIn("cookies", self.client.web.__dict__)
        self.assertNotIn("set_session", self.client.web.__dict__)

    def test_public_room_info_request_has_no_session_cookie(self) -> None:
        with patch.object(live_manager.httpx, "AsyncClient", FakeAsyncClient):
            asyncio.run(
                live_manager._fetch_room_info(
                    self.client, "123", self.config, None, authenticated=False
                )
            )

        self.assertEqual(FakeAsyncClient.calls[0].kwargs["cookies"], {})

    def test_auto_mode_retries_room_info_directly_with_cookie_after_age_gate(self) -> None:
        config = {
            "mode": "auto",
            "configured": True,
            "problem": "",
            "_sid": "session-cookie",
            "_idc": "alisg",
        }
        with patch.object(
            live_manager,
            "_fetch_room_info",
            side_effect=[live_manager.AgeRestrictedError("restricted"), {"id": "123"}],
        ) as fetch:
            result = asyncio.run(
                live_manager._fetch_room_info_for_connection(
                    self.client, "123", config, None
                )
            )

        self.assertEqual(result, ({"id": "123"}, True))
        self.assertEqual(fetch.call_args_list[0].kwargs["authenticated"], False)
        self.assertEqual(fetch.call_args_list[1].kwargs["authenticated"], True)

    def test_signing_allowlist_is_cleared(self) -> None:
        with (
            patch.dict(os.environ, {"WHITELIST_AUTHENTICATED_SESSION_ID_HOST": "api.eulerstream.com"}),
            patch.object(store, "effective_sign_key", return_value="sign-key"),
        ):
            store.apply_env()
            self.assertNotIn("WHITELIST_AUTHENTICATED_SESSION_ID_HOST", os.environ)


class ResumeChoiceTests(unittest.TestCase):
    def test_recent_previous_session_resumes_automatically(self) -> None:
        live_session = live_manager.LiveSession(object(), "creator")
        previous = {
            "last_active": live_manager.time.time() - 599,
            "log_path": "/tmp/creator.jsonl",
            "stats": {"comments": 4},
        }
        with (
            patch.object(live_session, "previous", return_value=previous),
        ):
            result = live_session.plan_start()

        self.assertEqual(result["mode"], "resume")
        self.assertEqual(result["info"]["stats"]["comments"], 4)

    def test_previous_session_at_ten_minutes_requires_choice(self) -> None:
        live_session = live_manager.LiveSession(object(), "creator")
        previous = {
            "last_active": 400,
            "log_path": "/tmp/creator.jsonl",
            "stats": {"comments": 4},
        }
        with (
            patch.object(live_session, "previous", return_value=previous),
            patch.object(live_manager.time, "time", return_value=1000),
        ):
            result = live_session.plan_start()

        self.assertEqual(result["mode"], "ask")


class LiveCheckTests(unittest.IsolatedAsyncioTestCase):
    async def test_offline_room_is_checked_before_connection(self) -> None:
        client = SimpleNamespace(start=AsyncMock(side_effect=live_manager.UserOfflineError()))
        hub = SimpleNamespace(publish=lambda *_args: None)
        live_session = live_manager.LiveSession(hub, "offline_creator")

        with (
            patch.object(live_manager, "TikTokLiveClient", return_value=client),
            patch.object(live_manager.LiveSession, "_bind"),
            patch.object(live_manager, "session_config", return_value={}),
            patch.object(live_manager, "tiktok_proxy", return_value=None),
        ):
            await live_session._run()

        client.start.assert_awaited_once_with(fetch_room_info=False, fetch_live_check=True)
        self.assertEqual(live_session.status, "offline")

    async def test_offline_room_does_not_prompt_to_resume_previous_session(self) -> None:
        web = SimpleNamespace(
            fetch_is_live=AsyncMock(return_value=False),
            close=AsyncMock(),
        )
        client = SimpleNamespace(web=web)
        hub = SimpleNamespace(publish=lambda *_args: None)
        live_session = live_manager.LiveSession(hub, "offline_creator")

        with (
            patch.object(live_manager, "TikTokLiveClient", return_value=client),
            patch.object(live_manager, "tiktok_proxy", return_value=None),
            patch.object(live_session, "plan_start") as plan_start,
        ):
            result = await live_session.start()

        web.fetch_is_live.assert_awaited_once_with(unique_id="offline_creator")
        web.close.assert_awaited_once()
        plan_start.assert_not_called()
        self.assertTrue(result["offline"])
        self.assertEqual(live_session.status, "offline")

    async def test_live_room_is_checked_before_prompting_to_resume(self) -> None:
        web = SimpleNamespace(
            fetch_is_live=AsyncMock(return_value=True),
            close=AsyncMock(),
        )
        client = SimpleNamespace(web=web)
        hub = SimpleNamespace(publish=lambda *_args: None)
        live_session = live_manager.LiveSession(hub, "live_creator")
        info = {"gap_text": "30 giây", "stats": {}}

        def plan_start(choice: str) -> dict:
            self.assertEqual(choice, "auto")
            web.fetch_is_live.assert_awaited_once_with(unique_id="live_creator")
            return {"mode": "ask", "prev": {}, "info": info}

        with (
            patch.object(live_manager, "TikTokLiveClient", return_value=client),
            patch.object(live_manager, "tiktok_proxy", return_value=None),
            patch.object(live_session, "plan_start", side_effect=plan_start),
        ):
            result = await live_session.start()

        self.assertTrue(result["need_choice"])
        self.assertEqual(live_session.status, "choose")
        web.close.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
