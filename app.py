"""
Kaynt - Live Observer
Web app (Flask) để theo dõi NHIỀU phiên TikTok LIVE cùng lúc theo thời gian thực.

Chạy:  python app.py   rồi mở http://127.0.0.1:5000
"""
from __future__ import annotations

import atexit
import hmac
import logging
import math
import os
import queue
import secrets
import socket
import threading
import time
from datetime import timedelta
from urllib.parse import quote, urlsplit

import httpx
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, redirect, render_template, request, session, stream_with_context, url_for
from flask_sock import Sock
from werkzeug.middleware.proxy_fix import ProxyFix

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_FILE = os.path.join(BASE_DIR, ".env")
RELOADABLE_KEYS = ("TIKTOK_SESSIONID", "TIKTOK_TARGET_IDC", "TIKTOK_SESSION_MODE",
                   "SIGN_API_KEY", "SIGN_API_URL",
                   "ACCESS_PASSWORD", "TIKTOK_PROXY", "KAYNT_API_URL", "KAYNT_KEY",
                   "KAYNT_DEVICE_ID")
load_dotenv(ENV_FILE)  # đọc .env trước khi import live_manager (MAX_ROOMS, SIGN_API_KEY, sessionid…)

import store  # noqa: E402

store.load()
store.snapshot_env()
store.apply_env()   # cấu hình nhập trên giao diện (data/settings.json) được ưu tiên hơn .env

import moderation  # noqa: E402
from live_manager import VIDEO_HEADERS, LiveHub, _mask, session_public, sign_public  # noqa: E402
from proxy_config import tiktok_proxy  # noqa: E402

logging.getLogger("werkzeug").setLevel(logging.WARNING)  # bỏ log từng request cho đỡ rối
app = Flask(__name__)
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
secret_key = os.environ.get("SECRET_KEY", "").strip()
if not secret_key:
    secret_key = secrets.token_hex(32)
    if store.effective_password():
        app.logger.warning("SECRET_KEY chưa được đặt; phiên đăng nhập sẽ hết hiệu lực khi khởi động lại.")
app.config.update(
    SECRET_KEY=secret_key,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("SESSION_COOKIE_SECURE", "").strip().lower() in {"1", "true", "yes"},
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
)
sock = Sock(app)
hub = LiveHub()
atexit.register(hub.shutdown)

HOST = os.environ.get("HOST", "0.0.0.0").strip() or "0.0.0.0"
PORT = int(os.environ.get("PORT", "5000"))
LOCAL_ADDRS = {"127.0.0.1", "::1", "localhost"}


def lan_ips() -> list:
    """Các địa chỉ IP trong mạng WiFi/LAN của máy này."""
    ips = []
    try:  # IP của card mạng đang ra internet (không gửi gói tin nào thật)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.append(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    return [ip for ip in ips if not ip.startswith("127.") and not ip.startswith("169.254.")]


def lan_urls() -> list:
    if HOST in LOCAL_ADDRS:
        return []
    return [f"http://{ip}:{PORT}" for ip in lan_ips()]


def _password() -> str:
    return store.effective_password()


def _is_local() -> bool:
    return request.remote_addr in LOCAL_ADDRS


@app.before_request
def require_password():
    """Require a browser login whenever ACCESS_PASSWORD is configured."""
    if request.method == "OPTIONS":
        return Response(status=204)
    pw = _password()
    if not pw or request.endpoint in {"login", "api_auth", "api_login", "static"}:
        return None
    if session.get("authenticated") is True:
        return None
    if request.path.startswith("/api/"):
        return jsonify({"ok": False, "error": "Vui lòng đăng nhập lại."}), 401
    if request.path.startswith(("/video/", "/ws/")):
        return Response("Vui lòng đăng nhập lại.", 401)
    return redirect(url_for("login", next=request.full_path.rstrip("?")))


@app.after_request
def allow_frontend_origin(response: Response):
    origin = request.headers.get("Origin", "")
    allowed_origins = {
        value.strip().rstrip("/")
        for value in os.environ.get("FRONTEND_ORIGINS", "").split(",")
        if value.strip()
    }
    if origin and origin.rstrip("/") in allowed_origins:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
        response.headers.add("Vary", "Origin")
    return response


def _csrf_token() -> str:
    token = session.get("_csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["_csrf_token"] = token
    return token


def _safe_next_url(value: str | None) -> str:
    if not value:
        return "/"
    parsed = urlsplit(value)
    if (parsed.scheme or parsed.netloc or not value.startswith("/") or value.startswith("//")
            or "\\" in value or any(ord(char) < 32 for char in value)):
        return "/"
    return value


@app.route("/login", methods=["GET", "POST"])
def login():
    if not _password():
        return redirect(url_for("index"))
    target = _safe_next_url(request.args.get("next") or request.form.get("next"))
    if session.get("authenticated") is True:
        return redirect(target)
    error = ""
    status = 200
    if request.method == "POST":
        token = session.get("_csrf_token", "")
        submitted = request.form.get("csrf_token", "")
        if not token or not hmac.compare_digest(str(token), submitted):
            error, status = "Phiên đăng nhập đã hết hạn. Vui lòng thử lại.", 400
        elif hmac.compare_digest(request.form.get("password", "").encode(), _password().encode()):
            session.clear()
            session["authenticated"] = True
            session.permanent = True
            return redirect(target)
        else:
            error, status = "Mật khẩu không chính xác. Vui lòng thử lại.", 401
    return render_template("login.html", csrf_token=_csrf_token(), next_url=target, error=error), status


@app.post("/logout")
def logout():
    token = session.get("_csrf_token", "")
    submitted = request.form.get("csrf_token", "")
    if not token or not hmac.compare_digest(str(token), submitted):
        return "Phiên đăng xuất không hợp lệ. Tải lại trang và thử lại.", 400
    session.clear()
    return redirect(url_for("login") if _password() else url_for("index"))


@app.get("/api/auth")
def api_auth():
    return jsonify({
        "ok": True,
        "required": bool(_password()),
        "authenticated": session.get("authenticated") is True,
        "csrf_token": _csrf_token(),
    })


@app.post("/api/login")
def api_login():
    password = _password()
    if not password:
        return jsonify({"ok": False, "error": "Đăng nhập bằng mật khẩu chưa được bật."}), 400
    body = _body()
    token = session.get("_csrf_token", "")
    submitted = str(body.get("csrf_token") or "")
    if not token or not hmac.compare_digest(str(token), submitted):
        return jsonify({"ok": False, "error": "Phiên đăng nhập đã hết hạn. Vui lòng tải lại trang."}), 400
    if not hmac.compare_digest(str(body.get("password") or "").encode(), password.encode()):
        return jsonify({"ok": False, "error": "Mật khẩu không chính xác. Vui lòng thử lại."}), 401
    target = _safe_next_url(str(body.get("next") or ""))
    session.clear()
    session["authenticated"] = True
    session.permanent = True
    return jsonify({
        "ok": True,
        "authenticated": True,
        "csrf_token": _csrf_token(),
        "next": target,
    })


@app.post("/api/logout")
def api_logout():
    body = _body()
    token = session.get("_csrf_token", "")
    submitted = str(body.get("csrf_token") or "")
    if not token or not hmac.compare_digest(str(token), submitted):
        return jsonify({"ok": False, "error": "Phiên đăng xuất không hợp lệ. Tải lại trang và thử lại."}), 400
    session.clear()
    return jsonify({"ok": True, "authenticated": False})


def _err(ex: Exception, code: int = 400):
    msg = ex.args[0] if isinstance(ex, KeyError) and ex.args else str(ex)
    return jsonify({"ok": False, "error": msg or type(ex).__name__}), (404 if isinstance(ex, KeyError) else code)


def _body() -> dict:
    return request.get_json(silent=True) or {}


class KayntApiError(RuntimeError):
    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


_country_locks = {}
_country_locks_guard = threading.Lock()


def _kaynt_post(path: str, payload: dict) -> dict:
    key = os.environ.get("KAYNT_KEY", "").strip()
    if not key:
        raise KayntApiError("Chưa cấu hình KAYNT_KEY trên máy chạy LiveHub.", 503)
    base_url = os.environ.get("KAYNT_API_URL", "https://api.kaynt.cloud").strip().rstrip("/")
    headers = {"x-api-key": key}
    device_id = os.environ.get("KAYNT_DEVICE_ID", "").strip()
    if device_id:
        headers["X-Device-Id"] = device_id
    try:
        response = httpx.post(f"{base_url}/{path.lstrip('/')}", json=payload, headers=headers, timeout=10.0)
    except httpx.RequestError as ex:
        raise KayntApiError("Không thể kết nối API Kaynt.") from ex
    try:
        data = response.json()
    except ValueError:
        data = {}
    if response.is_error or (isinstance(data, dict) and data.get("success") is False):
        message = data.get("message") or data.get("error") if isinstance(data, dict) else ""
        status = response.status_code if response.is_error else 502
        raise KayntApiError(str(message or f"API Kaynt trả HTTP {response.status_code}."), status)
    if not isinstance(data, dict):
        raise KayntApiError("API Kaynt trả dữ liệu không hợp lệ.")
    return data


def _kaynt_user_basic(unique_id: str) -> dict:
    try:
        return _kaynt_post("/api/user-basic", {"unique_id": unique_id})
    except KayntApiError as ex:
        if ex.status_code != 404:
            raise
        return _kaynt_post("/api/joinwatch/user-basic", {"unique_id": unique_id})


def _euler_numeric_user_id(unique_id: str) -> str:
    unique_id = str(unique_id or "").strip().lstrip("@")
    if not unique_id:
        raise ValueError("Thiếu unique_id của user")
    try:
        response = httpx.get(
            f"https://api.eulerstream.com/webcast/anchors/{quote(unique_id, safe='')}/user_id",
            timeout=10.0,
        )
    except httpx.RequestError as ex:
        raise RuntimeError("Không thể kết nối API Euler Stream để lấy user ID mới.") from ex
    if response.is_error:
        raise RuntimeError(f"API Euler Stream trả HTTP {response.status_code} khi lấy user ID.")
    try:
        data = response.json()
    except ValueError as ex:
        raise RuntimeError("API Euler Stream trả dữ liệu không hợp lệ.") from ex
    def numeric_id(node: object) -> str:
        if isinstance(node, dict):
            candidate = str(node.get("numeric_user_id") or "").strip()
            if candidate.isdigit():
                return candidate
            for key in ("data", "user", "profile", "extra_info"):
                found = numeric_id(node.get(key))
                if found:
                    return found
        elif isinstance(node, list):
            for item in node:
                found = numeric_id(item)
                if found:
                    return found
        return ""

    user_id = numeric_id(data)
    if not user_id.isdigit():
        code = str(data.get("code") or "") if isinstance(data, dict) else ""
        message = data.get("message") if isinstance(data, dict) and code != "200" else ""
        raise RuntimeError(str(message or "API Euler Stream không trả numeric_user_id hợp lệ cho unique_id này."))
    return user_id


def _kaynt_check_user(
    unique_id: str,
    include_profile: bool = True,
    from_time: Optional[int] = None,
    to_time: Optional[int] = None,
) -> dict:
    payload = {
        "unique_id": unique_id,
        "include_profile": include_profile,
    }
    if from_time is not None:
        payload["from_time"] = from_time
    if to_time is not None:
        payload["to_time"] = to_time
    try:
        return _kaynt_post("/api/check-user/api-key", payload)
    except KayntApiError as ex:
        if ex.status_code != 404:
            raise
        return _kaynt_post("/api/special-user-check/api-key", payload)


def _choice(b: dict) -> str:
    c = str(b.get("choice") or "auto").lower()
    return c if c in ("auto", "resume", "new") else "auto"


@app.get("/")
def index():
    frontend_url = os.environ.get("FRONTEND_URL", "").strip()
    if frontend_url:
        return redirect(frontend_url)
    return jsonify({
        "ok": True,
        "service": "Kaynt LiveHub API",
        "message": "Serve the React build with Nginx or run the frontend in frontend/.",
    })


@app.get("/api/state")
def api_state():
    return jsonify({**hub.snapshot(),
                    "special_mode": _special_public(),
                    "auth": {
                        "required": bool(_password()),
                        "authenticated": session.get("authenticated") is True,
                        "csrf_token": _csrf_token(),
                    },
                    "lan": {"urls": lan_urls(), "password": bool(_password()),
                            "is_local": request.remote_addr in LOCAL_ADDRS}})


@app.post("/api/rooms")
def api_add_room():
    b = _body()
    try:
        res = hub.add(b.get("unique_id", ""), bool(b.get("auto_reconnect", True)), _choice(b))
    except Exception as ex:
        return _err(ex)
    return jsonify({"ok": True, **res})


@app.delete("/api/rooms/<uid>")
def api_remove_room(uid: str):
    try:
        hub.remove(uid)
    except Exception as ex:
        return _err(ex)
    return jsonify({"ok": True})


@app.post("/api/rooms/<uid>/reconnect")
def api_reconnect(uid: str):
    try:
        res = hub.reconnect(uid, _choice(_body()))
    except Exception as ex:
        return _err(ex)
    return jsonify({"ok": True, **res})


@app.get("/api/rooms/<uid>/snapshot")
def api_room_snapshot(uid: str):
    """Toàn bộ dữ liệu hiện tại của 1 phòng (dùng khi phòng vừa nối tiếp phiên cũ)."""
    try:
        return jsonify({"ok": True, **hub.room_snapshot(uid)})
    except Exception as ex:
        return _err(ex)


@app.post("/api/rooms/<uid>/disconnect")
def api_disconnect(uid: str):
    try:
        hub.disconnect(uid)
    except Exception as ex:
        return _err(ex)
    return jsonify({"ok": True})


@app.get("/api/rooms/<uid>/users/<user_id>")
def api_user_detail(uid: str, user_id: str):
    """Thông tin 1 người xem trong phiên hiện tại của phòng (level, badge, thống kê, hoạt động gần đây)."""
    try:
        d = hub.user_detail(uid, user_id)
    except Exception as ex:
        return _err(ex)
    if d is None:
        return jsonify({"ok": False, "error": "Chưa có dữ liệu người này trong phiên"}), 404
    return jsonify({"ok": True, **d})


# ---------------------------------------------------------------- chặn user
def _block_allowed() -> bool:
    """Chỉ máy này, hoặc máy trong WiFi khi đã đặt mật khẩu truy cập, mới được chặn user."""
    return _is_local() or bool(_password())


@app.post("/api/user-id/lookup")
def api_user_id_lookup():
    unique_id = str(_body().get("unique_id") or "").strip().lstrip("@")
    if not unique_id:
        return jsonify({"ok": False, "error": "Nhập unique_id của user"}), 400
    try:
        user_id = _euler_numeric_user_id(unique_id)
        previous_id = store.user_id_for_unique_id(unique_id) or user_id
        user = store.refresh_user_history_id(previous_id, user_id, unique_id)
    except Exception as ex:
        app.logger.warning("Không thể tra user ID cho @%s: %s", unique_id, ex)
        return _err(ex)
    return jsonify({"ok": True, "user_id": user_id, "user": user})


@app.post("/api/user-history/<user_id>/refresh-id")
def api_user_history_refresh_id(user_id: str):
    if not user_id.isdigit():
        return jsonify({"ok": False, "error": "ID người dùng không hợp lệ"}), 400
    body = _body()
    current = store.user_history(user_id) or {}
    unique_id = str(body.get("unique_id") or current.get("unique_id") or "").strip().lstrip("@")
    if not unique_id:
        return jsonify({"ok": False, "error": "Thiếu unique_id của user"}), 400
    try:
        new_id = _euler_numeric_user_id(unique_id)
        user = store.refresh_user_history_id(user_id, new_id, unique_id)
    except Exception as ex:
        app.logger.warning("Không thể làm mới user ID cho @%s: %s", unique_id, ex)
        return _err(ex)
    return jsonify({"ok": True, "user_id": new_id, "user": user})


@app.post("/api/rooms/<uid>/block-user")
def api_block_user(uid: str):
    if not _block_allowed():
        return jsonify({"ok": False, "error": "Chỉ máy chạy app (hoặc máy WiFi khi đã đặt mật khẩu) được quản trị phòng"}), 403
    body = _body()
    user_id = str(body.get("user_id") or "").strip()
    if not user_id.isdigit():
        return jsonify({"ok": False, "error": "Thiếu user_id"}), 400
    try:
        room_info = hub.room_ids(uid)
        room_id = room_info["room_id"]
        if not room_id:
            raise moderation.ModError("Phòng chưa kết nối – chưa có room_id")
        if str(room_info.get("owner_id") or "") == user_id:
            raise moderation.ModError("Không thể chặn chủ phòng")
        hub._call(moderation.block_user(room_id, user_id), 30)
        store.record_block(user_id, uid, body)
    except Exception as ex:
        app.logger.warning("Không thể chặn user %s trong phòng @%s: %s", user_id, uid, ex)
        return _err(ex)
    return jsonify({
        "ok": True,
        "user_id": user_id,
        "blocked_users": store.get().get("blocked_users", {}),
        "blocked_user_details": _blocked_user_details(),
    })


@app.post("/api/rooms/<uid>/unblock-user")
def api_unblock_user(uid: str):
    if not _block_allowed():
        return jsonify({"ok": False, "error": "Chỉ máy chạy app (hoặc máy WiFi khi đã đặt mật khẩu) được quản trị phòng"}), 403
    user_id = str(_body().get("user_id") or "").strip()
    if not user_id.isdigit():
        return jsonify({"ok": False, "error": "Thiếu user_id"}), 400
    try:
        room_info = hub.room_ids(uid)
        room_id = room_info["room_id"]
        if not room_id:
            raise moderation.ModError("Phòng chưa kết nối – chưa có room_id")
        hub._call(moderation.unblock_user(room_id, user_id), 30)
        store.record_unblock(user_id, uid)
    except Exception as ex:
        app.logger.warning("Không thể gỡ chặn user %s trong phòng @%s: %s", user_id, uid, ex)
        return _err(ex)
    return jsonify({
        "ok": True,
        "blocked_users": store.get().get("blocked_users", {}),
        "blocked_user_details": _blocked_user_details(),
    })


def _blocked_user_details() -> dict:
    blocked_users = store.get_value("blocked_users", {})
    details = store.get_value("blocked_user_details", {})
    if not isinstance(blocked_users, dict) or not isinstance(details, dict):
        return {}
    return {
        str(user_id): user_details
        for user_id, user_details in details.items()
        if str(user_id) in blocked_users and isinstance(user_details, dict)
    }


def _special_public() -> dict:
    available_rooms = {
        str(room.get("unique_id") or "").strip().lower()
        for room in store.rooms()
    }
    configured_colors = store.get_value("room_colors", {})
    if not isinstance(configured_colors, dict):
        configured_colors = {}
    configured_rooms = store.get_value("special_rooms", [])
    selected_rooms = []
    for value in configured_rooms:
        room_uid = str(value or "").strip().lower()
        if room_uid in available_rooms and room_uid not in selected_rooms:
            selected_rooms.append(room_uid)
    if selected_rooms != configured_rooms:
        store.set_special_rooms(selected_rooms)
    return {
        "rooms": selected_rooms,
        "room_colors": {
            str(room_uid).lower(): color
            for room_uid, color in configured_colors.items()
            if str(room_uid).lower() in available_rooms
        },
        "trusted_users": store.get_value("trusted_users", []),
        "blocked_users": store.get_value("blocked_users", {}),
        "blocked_user_details": _blocked_user_details(),
    }


@app.get("/api/user-history")
def api_user_history_list():
    query = request.args.get("q", "")
    country = request.args.get("country", "all")
    family = request.args.get("family", "all")
    if country not in ("all", "known", "unknown") or family not in ("all", "only"):
        return jsonify({"ok": False, "error": "Bộ lọc lịch sử không hợp lệ"}), 400
    try:
        offset = max(0, int(request.args.get("offset", "0")))
        limit = min(200, max(1, int(request.args.get("limit", "100"))))
    except ValueError:
        return jsonify({"ok": False, "error": "Phân trang không hợp lệ"}), 400
    users, total = store.search_user_history(query, offset, limit, country, family)
    return jsonify({"ok": True, "users": users, "total": total, "offset": offset, "limit": limit})


@app.get("/api/user-history/<user_id>")
def api_user_history_get(user_id: str):
    user = store.user_history(user_id)
    if user is None:
        return jsonify({"ok": False, "error": "Chưa lưu user này vào lịch sử"}), 404
    return jsonify({"ok": True, "user": user})


@app.post("/api/user-history/<user_id>/country")
def api_user_history_country(user_id: str):
    body = _body()
    unique_id = str(body.get("unique_id") or "").strip().lstrip("@")[:80]
    nickname = str(body.get("nickname") or "").strip()[:80]
    if unique_id:
        user_data = {
            "id": user_id,
            "unique_id": unique_id,
            "nickname": nickname,
        }
        for key in (
            "avatar", "gift_level", "gift_icon", "gift_bg", "fan", "rank",
            "rank_icon", "rank_bg", "followers", "following",
        ):
            if key in body:
                user_data[key] = body[key]
        store.record_seen_user(user_data)

    with _country_locks_guard:
        lock = _country_locks.setdefault(user_id, threading.Lock())
    with lock:
        current = store.user_history(user_id)
        if current is None:
            return jsonify({"ok": False, "error": "Thiếu thông tin unique_id của user"}), 400
        if current.get("country") and not body.get("force"):
            return jsonify({"ok": True, "user": current, "cached": True})
        unique_id = unique_id or str(current.get("unique_id") or "")
        if not unique_id:
            return jsonify({"ok": False, "error": "Thiếu unique_id của user"}), 400
        try:
            result = _kaynt_user_basic(unique_id)
        except KayntApiError as ex:
            store.update_seen_user(user_id, {"country_error": str(ex)})
            return jsonify({"ok": False, "error": str(ex)}), ex.status_code
        profile = result.get("profile") if isinstance(result.get("profile"), dict) else {}
        saved = store.update_seen_user(user_id, {
            "unique_id": profile.get("unique_id") or unique_id,
            "nickname": profile.get("nickname") or nickname or current.get("nickname") or "",
            "country": profile.get("country") or "",
            "country_checked_at": time.time(),
            "country_error": "",
        })
        return jsonify({"ok": True, "user": saved, "cached": False})


@app.post("/api/user-history/<user_id>/check")
def api_user_history_check(user_id: str):
    body = _body()
    user = store.user_history(user_id)
    unique_id = str(body.get("unique_id") or (user or {}).get("unique_id") or "").strip().lstrip("@")
    if not unique_id:
        return jsonify({"ok": False, "error": "Thiếu unique_id của user"}), 400
    def optional_timestamp_ms(field: str) -> Optional[int]:
        value = body.get(field)
        if value is None or value == "":
            return None
        if isinstance(value, bool):
            raise ValueError(f"{field} phải là timestamp milliseconds hợp lệ")
        try:
            timestamp = float(value)
        except (TypeError, ValueError) as ex:
            raise ValueError(f"{field} phải là timestamp milliseconds hợp lệ") from ex
        if not math.isfinite(timestamp) or not timestamp.is_integer():
            raise ValueError(f"{field} phải là timestamp milliseconds hợp lệ")
        return int(timestamp)

    try:
        from_time = optional_timestamp_ms("from_time")
        to_time = optional_timestamp_ms("to_time")
    except ValueError as ex:
        return jsonify({"ok": False, "error": str(ex)}), 400
    if from_time is not None and to_time is not None and from_time > to_time:
        return jsonify({"ok": False, "error": "from_time phải nhỏ hơn hoặc bằng to_time"}), 400
    if user is None:
        store.record_seen_user({"id": user_id, "unique_id": unique_id, "nickname": body.get("nickname") or ""})
    else:
        store.update_seen_user(user_id, {"unique_id": unique_id})
    try:
        result = _kaynt_check_user(
            unique_id,
            include_profile=not bool((user or {}).get("country")),
            from_time=from_time,
            to_time=to_time,
        )
    except KayntApiError as ex:
        return jsonify({"ok": False, "error": str(ex)}), ex.status_code
    profile = result.get("profile") if isinstance(result.get("profile"), dict) else {}
    if profile.get("country"):
        store.update_seen_user(user_id, {
            "unique_id": profile.get("unique_id") or unique_id,
            "nickname": profile.get("nickname") or (user or {}).get("nickname") or body.get("nickname") or "",
            "country": profile["country"],
            "country_checked_at": time.time(),
            "country_error": "",
        })
    return jsonify({"ok": True, "check": result})


@app.get("/api/special-mode")
def api_special_mode_get():
    return jsonify({"ok": True, **_special_public()})


@app.post("/api/special-mode")
def api_special_mode_post():
    room_uids = _body().get("rooms")
    if not isinstance(room_uids, list) or any(not isinstance(uid, str) for uid in room_uids):
        return jsonify({"ok": False, "error": "Danh sách room không hợp lệ"}), 400
    available = hub.room_names()
    requested = list(dict.fromkeys(uid.strip().lower() for uid in room_uids if uid.strip()))
    unknown = [uid for uid in requested if uid not in available]
    if unknown:
        return jsonify({"ok": False, "error": "Room không còn trong danh sách: " + ", ".join(unknown)}), 400
    store.set_special_rooms(requested)
    return jsonify({"ok": True, **_special_public()})


@app.post("/api/rooms/<uid>/label-color")
def api_room_label_color(uid: str):
    normalized_uid = uid.strip().lower()
    available = {
        str(room.get("unique_id") or "").strip().lower()
        for room in store.get().get("rooms", [])
    }
    if normalized_uid not in available:
        return jsonify({"ok": False, "error": "Room không còn trong danh sách"}), 404
    color = str(_body().get("color") or "").strip().lower()
    if len(color) != 7 or color[0] != "#" or any(char not in "0123456789abcdef" for char in color[1:]):
        return jsonify({"ok": False, "error": "Mã màu không hợp lệ"}), 400
    store.set_room_color(normalized_uid, color)
    return jsonify({"ok": True, **_special_public()})


@app.post("/api/trusted-users")
def api_trusted_user_add():
    try:
        store.save_trusted_user(_body())
    except ValueError as ex:
        return _err(ex)
    return jsonify({"ok": True, **_special_public()})


@app.delete("/api/trusted-users/<user_id>")
def api_trusted_user_remove(user_id: str):
    if not user_id.isdigit():
        return jsonify({"ok": False, "error": "ID người dùng không hợp lệ"}), 400
    store.remove_trusted_user(user_id)
    return jsonify({"ok": True, **_special_public()})


@app.post("/api/special-mode/block-user")
def api_special_block_user():
    if not _block_allowed():
        return jsonify({"ok": False, "error": "Chỉ máy chạy app (hoặc máy WiFi khi đã đặt mật khẩu) được quản trị phòng"}), 403
    body = _body()
    user_id = str(body.get("user_id") or "").strip()
    if not user_id.isdigit():
        return jsonify({"ok": False, "error": "Thiếu user_id"}), 400

    try:
        selected = _moderation_room_targets(body)
    except ValueError as ex:
        return jsonify({"ok": False, "error": str(ex)}), 400
    statuses = []
    for uid in selected:
        try:
            room_info = hub.room_ids(uid)
            room_id = room_info["room_id"]
            if not room_id:
                raise moderation.ModError("Phòng chưa kết nối hoặc chưa có room_id")
            if str(room_info.get("owner_id") or "") == user_id:
                raise moderation.ModError("Không thể chặn chủ phòng")
            hub._call(moderation.block_user(room_id, user_id), 30)
            store.record_block(user_id, uid, body)
            statuses.append({"room": uid, "ok": True})
        except Exception as ex:
            app.logger.warning("Không thể chặn user %s trong phòng @%s: %s", user_id, uid, ex)
            statuses.append({"room": uid, "ok": False, "error": str(ex)})
    return jsonify({"ok": True, "user_id": user_id, "statuses": statuses, **_special_public()})


@app.post("/api/special-mode/unblock-user")
def api_special_unblock_user():
    if not _block_allowed():
        return jsonify({"ok": False, "error": "Chỉ máy chạy app (hoặc máy WiFi khi đã đặt mật khẩu) được quản trị phòng"}), 403
    body = _body()
    user_id = str(body.get("user_id") or "").strip()
    if not user_id.isdigit():
        return jsonify({"ok": False, "error": "Thiếu user_id"}), 400

    try:
        selected = _moderation_room_targets(body)
    except ValueError as ex:
        return jsonify({"ok": False, "error": str(ex)}), 400
    statuses = []
    for uid in selected:
        try:
            room_info = hub.room_ids(uid)
            room_id = room_info["room_id"]
            if not room_id:
                raise moderation.ModError("Phòng chưa kết nối hoặc chưa có room_id")
            hub._call(moderation.unblock_user(room_id, user_id), 30)
            store.record_unblock(user_id, uid)
            statuses.append({"room": uid, "ok": True})
        except Exception as ex:
            app.logger.warning("Không thể gỡ chặn user %s trong phòng @%s: %s", user_id, uid, ex)
            statuses.append({"room": uid, "ok": False, "error": str(ex)})
    return jsonify({"ok": True, "statuses": statuses, **_special_public()})


def _moderation_room_targets(body: dict) -> list[str]:
    requested_rooms = body.get("rooms")
    if requested_rooms is None:
        requested_rooms = store.get().get("special_rooms", [])
        if not requested_rooms:
            raise ValueError("Chưa chọn room nào. Hãy chọn room để kiểm duyệt.")
    if not isinstance(requested_rooms, list) or any(not isinstance(uid, str) for uid in requested_rooms):
        raise ValueError("Danh sách room cần kiểm duyệt không hợp lệ.")
    selected = list(dict.fromkeys(uid.strip().lower() for uid in requested_rooms if uid.strip()))
    if not selected:
        raise ValueError("Chưa chọn room nào để kiểm duyệt.")
    allowed = {str(uid).strip().lower() for uid in hub.room_names()}
    unknown = [uid for uid in selected if uid not in allowed]
    if unknown:
        raise ValueError("Room không còn trong danh sách: " + ", ".join(unknown))
    return selected


@app.post("/api/config/reload")
@app.post("/api/session/reload")
def api_config_reload():
    """Đọc lại sessionid + SIGN_API_KEY trong .env (không cần khởi động lại app).
    Áp dụng cho các lần kết nối sau – phòng đang xem thì bấm "Kết nối lại"."""
    for k in RELOADABLE_KEYS:
        os.environ.pop(k, None)
    load_dotenv(ENV_FILE, override=True)
    store.snapshot_env()
    store.apply_env()
    info = {"session": session_public(), "sign": sign_public()}
    hub.publish("config", None, info)
    return jsonify({"ok": True, **info})


# ----------------------------------------------------------------- Bắt đầu / Dừng tất cả
@app.post("/api/start_all")
def api_start_all():
    n = hub.start_all()
    return jsonify({"ok": True, "count": n})


@app.post("/api/stop_all")
def api_stop_all():
    try:
        n = hub.stop_all()
    except Exception as ex:
        return _err(ex)
    return jsonify({"ok": True, "count": n})


# ----------------------------------------------------------------- cài đặt (nhập từ giao diện)
def _settings_public() -> dict:
    cfg = store.get()
    s = cfg["session"]
    sess = session_public()
    return {
        "autostart": bool(cfg.get("autostart")),
        "session": {
            **sess,
            "target_idc": (s.get("target_idc") or "").strip() or ("" if sess.get("source") == "ui" else os.environ.get("TIKTOK_TARGET_IDC", "")),
            "mode_ui": s.get("mode") or "auto",
            "ui_set": bool((s.get("sessionid") or "").strip()),
        },
        "sign": {**sign_public(), "ui_set": bool((cfg.get("sign_api_key") or "").strip())},
        "access_password": {"set": bool(_password()), "ui_set": bool((cfg.get("access_password") or "").strip()),
                            "masked": "••••••" if _password() else ""},
        "rooms_saved": len(cfg["rooms"]),
    }


@app.get("/api/settings")
def api_settings_get():
    return jsonify({"ok": True, **_settings_public(), "can_edit": _is_local() or bool(_password())})


@app.post("/api/settings")
def api_settings_post():
    """Lưu cài đặt – chỉ cửa sổ Kaynt LiveHub (chạy trên chính máy này) được gọi."""
    if not _is_local():
        return jsonify({"ok": False, "error": "Cài đặt chỉ sửa được trong cửa sổ Kaynt LiveHub trên máy chạy app"}), 403
    store.apply_patch(_body())
    store.apply_env()
    info = _settings_public()
    hub.publish("config", None, {"session": info["session"], "sign": info["sign"],
                                 "lan_password": info["access_password"]["set"], "autostart": info["autostart"]})
    return jsonify({"ok": True, **info, "can_edit": True})


@app.get("/api/rooms")
def api_rooms_list():
    """Danh sách phòng gọn (cho cửa sổ Kaynt LiveHub)."""
    with hub._lock:
        sessions = list(hub.sessions.values())
    return jsonify({"ok": True, "rooms": [{"unique_id": s.unique_id, "status": s.status, "message": s.message,
                                           "room_id": (s.room or {}).get("room_id", ""),
                                           "auto_reconnect": s.auto_reconnect,
                                           "nickname": (s.room or {}).get("nickname"),
                                           "viewers": s.stats.get("viewers", 0)} for s in sessions]})


@app.post("/api/shutdown")
def api_shutdown():
    """Tắt app gọn gàng (ngắt các phòng). Chỉ gọi được từ chính máy này (cửa sổ app dùng)."""
    if not _is_local():
        return jsonify({"ok": False, "error": "Chỉ tắt được từ máy chạy app"}), 403

    def bye():
        time.sleep(0.3)
        try:
            hub.shutdown()
        finally:
            os._exit(0)

    threading.Thread(target=bye, daemon=True).start()
    return jsonify({"ok": True})


@app.get("/api/ping")
def api_ping():
    return jsonify({"ok": True, "rooms": len(hub.sessions), "autostart": bool(store.get_value("autostart", True))})


@app.get("/api/events")
def api_events():
    """Server-Sent Events: đẩy sự kiện của mọi phòng xuống trình duyệt."""
    q = hub.subscribe()

    def gen():
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    msg = q.get(timeout=15)
                    yield f"data: {msg}\n\n"
                except queue.Empty:
                    yield ": ping\n\n"
        finally:
            hub.unsubscribe(q)

    return Response(stream_with_context(gen()), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.get("/video/<uid>/<quality>.flv")
def video_proxy(uid: str, quality: str):
    """Chuyển tiếp luồng FLV từ CDN TikTok về trình duyệt (tránh lỗi CORS/Referer). Không lưu gì."""
    url = hub.stream_url(uid, quality)
    if not url:
        return "Không có luồng video", 404

    try:
        proxy = tiktok_proxy()
    except ValueError as ex:
        return str(ex), 500
    client = httpx.Client(headers=VIDEO_HEADERS, timeout=httpx.Timeout(15, read=30),
                          follow_redirects=True, proxy=proxy)
    try:
        r = client.send(client.build_request("GET", url), stream=True)
    except Exception as ex:
        client.close()
        return f"Không mở được luồng: {ex}", 502
    if r.status_code != 200:
        r.close()
        client.close()
        return f"CDN trả về {r.status_code}", 502

    def gen():
        try:
            for chunk in r.iter_bytes(64 * 1024):
                yield chunk
        finally:
            r.close()
            client.close()

    return Response(stream_with_context(gen()), mimetype="video/x-flv",
                    headers={"Cache-Control": "no-cache"})


@sock.route("/ws/video/<uid>/<quality>")
def video_ws(ws, uid: str, quality: str):
    """Video qua WebSocket: trình duyệt chỉ cho 6 kết nối HTTP / địa chỉ, WebSocket thì không bị giới hạn này
    -> mở được video cho nhiều phòng cùng lúc trong lưới."""
    url = hub.stream_url(uid, quality)
    if not url:
        ws.close(reason=1008, message="Không có luồng video")
        return
    try:
        proxy = tiktok_proxy()
    except ValueError as ex:
        ws.close(reason=1011, message=str(ex))
        return
    try:
        with httpx.Client(headers=VIDEO_HEADERS, timeout=httpx.Timeout(15, read=30),
                          follow_redirects=True, proxy=proxy) as c:
            with c.stream("GET", url) as r:
                if r.status_code != 200:
                    ws.close(reason=1011, message=f"CDN trả về {r.status_code}")
                    return
                for chunk in r.iter_bytes(64 * 1024):
                    ws.send(chunk)   # trình duyệt đóng -> ném lỗi -> thoát, đóng kết nối CDN
    except Exception:
        pass


if __name__ == "__main__":
    print("\n  Kaynt Live Observer")
    print(f"  • Trên máy này : http://127.0.0.1:{PORT}")
    urls = lan_urls()
    for u in urls:
        print(f"  • Qua WiFi/LAN : {u}")
    if HOST not in LOCAL_ADDRS and not urls:
        print("  • Qua WiFi/LAN : (không tìm thấy IP mạng – máy đã kết nối WiFi chưa?)")
    if HOST not in LOCAL_ADDRS:
        if _password():
            print("  • Máy khác cần nhập mật khẩu truy cập – tên đăng nhập gõ gì cũng được")
        else:
            print("  ⚠ CHƯA ĐẶT MẬT KHẨU TRUY CẬP: ai cùng WiFi cũng xem & điều khiển được app! (đặt trong Cài đặt)")
            if store.effective_session()["sid"]:
                print("  ⚠ Đang cấu hình sessionid – RẤT NÊN đặt mật khẩu truy cập trong Cài đặt")
        print("  • Máy khác không vào được? Bấm \"Mở tường lửa cho WiFi\" trong cửa sổ Kaynt LiveHub")
    saved = len(store.rooms())
    if saved:
        print(f"  • Đã nạp {saved} phòng đã lưu" + (" – đang tự kết nối…" if store.get_value("autostart", True) else ""))
    print(flush=True)
    try:
        app.run(host=HOST, port=PORT, threaded=True, debug=False, use_reloader=False)
    finally:
        hub.shutdown()
