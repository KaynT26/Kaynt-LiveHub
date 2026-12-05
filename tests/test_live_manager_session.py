from __future__ import annotations

import asyncio
import os
import unittest
from types import SimpleNamespace
from typing import Optional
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

    async def get(self, url: str, *, params: Optional[dict] = None) -> FakeResponse:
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

    def test_euler_room_info_uses_api_key_and_room_id(self) -> None:
        with (
            patch.object(live_manager.httpx, "AsyncClient", FakeAsyncClient),
            patch.object(store, "effective_sign_key", return_value="euler-key"),
        ):
            room_info = asyncio.run(live_manager._fetch_euler_room_info("room/123"))

        request = FakeAsyncClient.calls[0]
        self.assertEqual(
            request.url,
            "https://api.eulerstream.com/webcast/rooms/room%2F123/room_info",
        )
        self.assertEqual(request.kwargs["headers"], {"x-api-key": "euler-key"})
        self.assertNotIn("cookies", request.kwargs)
        self.assertEqual(room_info["id"], "123")

    def test_room_info_falls_back_to_euler_after_tiktok_timeout(self) -> None:
        expected = {"id": "123", "stream_url": {}}
        with (
            patch.object(
                live_manager,
                "_fetch_room_info_for_connection",
                new=AsyncMock(side_effect=live_manager.httpx.ConnectTimeout("TikTok timeout")),
            ),
            patch.object(
                live_manager,
                "_fetch_euler_room_info",
                new=AsyncMock(return_value=expected),
            ) as euler_fetch,
        ):
            result = asyncio.run(
                live_manager._fetch_room_info_with_fallback(
                    self.client, "123", {}, None
                )
            )

        self.assertEqual(result, (expected, False))
        euler_fetch.assert_awaited_once_with("123")

    def test_room_info_fallback_reports_both_sources_when_both_fail(self) -> None:
        with (
            patch.object(
                live_manager,
                "_fetch_room_info_for_connection",
                new=AsyncMock(side_effect=live_manager.httpx.ConnectTimeout("TikTok timeout")),
            ),
            patch.object(
                live_manager,
                "_fetch_euler_room_info",
                new=AsyncMock(side_effect=RuntimeError("Euler timeout")),
            ),
        ):
            with self.assertRaisesRegex(RuntimeError, "TikTok timeout.*Euler timeout"):
                asyncio.run(
                    live_manager._fetch_room_info_with_fallback(
                        self.client, "123", {}, None
                    )
                )

    def test_signing_allowlist_is_cleared(self) -> None:
        with (
            patch.dict(os.environ, {"WHITELIST_AUTHENTICATED_SESSION_ID_HOST": "api.eulerstream.com"}),
            patch.object(store, "effective_sign_key", return_value="sign-key"),
        ):
            store.apply_env()
            self.assertNotIn("WHITELIST_AUTHENTICATED_SESSION_ID_HOST", os.environ)


class EventIOTests(unittest.TestCase):
    def test_seen_user_history_is_not_written_on_event_loop(self) -> None:
        calls = []

        class Hub:
            def publish(self, *_args) -> None:
                calls.append(("publish",))

            def run_in_executor(self, fn, *args) -> None:
                calls.append(("io", fn, args))

        live_session = live_manager.LiveSession(Hub(), "creator")
        live_session._push(
            "comment",
            {"id": "123", "nickname": "Creator"},
            {"text": "xin chào"},
        )

        io_calls = [call for call in calls if call[0] == "io"]
        self.assertEqual(len(io_calls), 1)
        self.assertIs(io_calls[0][1], store.record_seen_user)
        self.assertTrue(any(call[0] == "publish" for call in calls))

    def test_join_event_persists_room_visit(self) -> None:
        calls = []

        class Hub:
            def publish(self, *_args) -> None:
                pass

            def run_in_executor(self, fn, *args) -> None:
                calls.append((fn, args))

        live_session = live_manager.LiveSession(Hub(), "creator")
        live_session._push("join", {"id": "123", "unique_id": "viewer"}, {})

        self.assertEqual(len(calls), 1)
        self.assertIs(calls[0][0], store.record_user_room_visit)
        self.assertEqual(calls[0][1][:2], ({"id": "123", "unique_id": "viewer"}, "creator"))
        self.assertIsInstance(calls[0][1][2], float)


class ReconnectTests(unittest.IsolatedAsyncioTestCase):
    async def test_normal_websocket_disconnect_uses_backoff(self) -> None:
        class FakeClient:
            def __init__(self) -> None:
                self.web = SimpleNamespace(close=AsyncMock())

            async def start(self, **_kwargs):
                task = asyncio.get_running_loop().create_future()
                task.set_result(None)
                return task

        hub = SimpleNamespace(publish=lambda *_args: None)
        live_session = live_manager.LiveSession(hub, "creator")
        wait_times = []

        async def stop_after_second_retry(wait: float) -> None:
            wait_times.append(wait)
            if len(wait_times) == 2:
                live_session._stop_requested = True

        with (
            patch.object(live_manager, "TikTokLiveClient", side_effect=lambda **_kwargs: FakeClient()),
            patch.object(live_manager.LiveSession, "_bind"),
            patch.object(live_manager, "session_config", return_value={}),
            patch.object(live_manager, "tiktok_proxy", return_value=None),
            patch.object(live_manager.asyncio, "sleep", side_effect=stop_after_second_retry) as sleep,
        ):
            await live_session._run(skip_initial_live_check=True)

        self.assertEqual(wait_times, [5, 10])
        self.assertEqual(sleep.await_count, 2)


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
