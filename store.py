"""
Lưu cấu hình nhập từ giao diện vào data/settings.json (chỉ nằm trên máy này, đã có trong .gitignore):
  - danh sách phòng đã thêm (để mở lại app là tự kết nối)
  - sessionid / tt-target-idc / chế độ dùng
  - API key Euler Stream, mật khẩu truy cập qua WiFi
  - tự kết nối khi mở app

Giá trị nhập trên giao diện được ưu tiên hơn file .env; ô nào để trống thì dùng .env.
"""
from __future__ import annotations

import copy
import json
import os
import threading
import time
from typing import Any, Callable, Dict, List

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
PATH = os.path.join(DATA_DIR, "settings.json")
DEFAULTS: Dict[str, Any] = {
    "version": 1,
    "autostart": True,          # mở app là tự kết nối các phòng đã lưu
    "rooms": [],                # [{"unique_id", "auto_reconnect", "auto_record", "room_id"}]
    "special_rooms": [],
    "room_colors": {},
    "trusted_users": [],
    "user_history": {},
    "blocked_users": {},
    "blocked_user_details": {},
    "session": {"sessionid": "", "target_idc": "", "mode": "auto"},
    "sign_api_key": "",
    "access_password": "",
}

_lock = threading.RLock()
_data: Dict[str, Any] = {}


def _merge(base: Dict[str, Any], extra: Dict[str, Any]) -> Dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in (extra or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def load() -> Dict[str, Any]:
    global _data
    with _lock:
        raw: Dict[str, Any] = {}
        try:
            with open(PATH, encoding="utf-8") as f:
                raw = json.load(f)
        except FileNotFoundError:
            pass
        except Exception:
            # file hỏng: giữ bản sao để không mất dữ liệu, dùng mặc định
            try:
                os.replace(PATH, PATH + ".broken")
            except Exception:
                pass
        _data = _merge(DEFAULTS, raw)
        return copy.deepcopy(_data)


def get() -> Dict[str, Any]:
    with _lock:
        if not _data:
            load()
        return copy.deepcopy(_data)


def get_value(key: str, default: Any = None) -> Any:
    with _lock:
        if not _data:
            load()
        return copy.deepcopy(_data.get(key, default))


def update(fn: Callable[[Dict[str, Any]], None]) -> Dict[str, Any]:
    """Sửa cấu hình trong lock rồi ghi file (ghi file tạm rồi đổi tên để không hỏng file khi mất điện)."""
    with _lock:
        if not _data:
            load()
        fn(_data)
        _write_locked()
        return copy.deepcopy(_data)


def _write_locked() -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(_data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, PATH)


# ----------------------------------------------------------------- phòng
def rooms() -> List[Dict[str, Any]]:
    return get_value("rooms", [])


def save_room(uid: str, auto_reconnect: bool, auto_record: bool) -> None:
    def fn(d: Dict[str, Any]) -> None:
        for r in d["rooms"]:
            if r["unique_id"] == uid:
                r.update(auto_reconnect=auto_reconnect, auto_record=auto_record)
                return
        d["rooms"].append({"unique_id": uid, "auto_reconnect": auto_reconnect, "auto_record": auto_record})
    update(fn)


def save_room_id(uid: str, room_id: str | int) -> None:
    """Persist TikTok's authoritative room ID after a successful connection."""
    resolved_room_id = str(room_id).strip()
    if not resolved_room_id.isdigit():
        raise ValueError("TikTok room_id must contain digits only")

    def fn(d: Dict[str, Any]) -> None:
        for room in d["rooms"]:
            if str(room.get("unique_id", "")).lower() == uid.lower():
                room["room_id"] = resolved_room_id
                return
        d["rooms"].append({
            "unique_id": uid,
            "auto_reconnect": True,
            "auto_record": False,
            "room_id": resolved_room_id,
        })

    update(fn)


def forget_room(uid: str) -> None:
    def fn(d: Dict[str, Any]) -> None:
        d["rooms"] = [r for r in d["rooms"] if str(r.get("unique_id", "")).lower() != uid.lower()]
        d["special_rooms"] = [room for room in d.get("special_rooms", []) if str(room).lower() != uid.lower()]
        colors = d.get("room_colors")
        if not isinstance(colors, dict):
            colors = {}
        d["room_colors"] = {
            room_uid: color for room_uid, color in colors.items()
            if str(room_uid).lower() != uid.lower()
        }
    update(fn)


def set_special_rooms(room_uids: List[str]) -> None:
    normalized = list(dict.fromkeys(str(uid).strip().lower() for uid in room_uids if str(uid).strip()))
    update(lambda d: d.__setitem__("special_rooms", normalized))


def set_room_color(uid: str, color: str) -> None:
    room_uid = str(uid).strip().lower()
    update(lambda d: d.setdefault("room_colors", {}).__setitem__(room_uid, color.lower()))


def save_trusted_user(user: Dict[str, str]) -> None:
    user_id = str(user.get("id") or "").strip()
    if not user_id.isdigit():
        raise ValueError("ID người dùng phải là số")
    entry = {
        "id": user_id,
        "nickname": str(user.get("nickname") or "").strip()[:80],
        "unique_id": str(user.get("unique_id") or "").strip().lstrip("@")[:80],
        "category": "family",
        "note": str(user.get("note") or "").strip()[:200],
        "country": str(user.get("country") or "").strip()[:80],
    }

    def fn(d: Dict[str, Any]) -> None:
        history = d.get("user_history", {}).get(user_id, {})
        entry["nickname"] = entry["nickname"] or str(history.get("nickname") or "")
        entry["unique_id"] = entry["unique_id"] or str(history.get("unique_id") or "")
        entry["country"] = entry["country"] or str(history.get("country") or "")
        users = d.setdefault("trusted_users", [])
        users[:] = [item for item in users if str(item.get("id")) != user_id]
        users.append(entry)
    update(fn)


def remove_trusted_user(user_id: str) -> None:
    update(lambda d: d.__setitem__(
        "trusted_users", [user for user in d.get("trusted_users", []) if str(user.get("id")) != user_id]
    ))


def record_seen_user(user: Dict[str, Any]) -> bool:
    user_id = str(user.get("id") or "").strip()[:80]
    if not user_id:
        return False
    unique_id = str(user.get("unique_id") or "").strip().lstrip("@")[:80]
    nickname = str(user.get("nickname") or "").strip()[:80]
    profile = {}
    for key in ("avatar", "gift_icon", "gift_bg", "rank_icon", "rank_bg"):
        value = user.get(key)
        if value:
            profile[key] = str(value).strip()[:1200]
    for key in ("gift_level", "rank", "followers", "following"):
        value = user.get(key)
        if value is not None:
            try:
                profile[key] = int(value)
            except (TypeError, ValueError):
                pass
    fan = user.get("fan")
    if isinstance(fan, dict):
        fan_profile = {}
        for key in ("name", "icon", "bg"):
            if fan.get(key):
                fan_profile[key] = str(fan[key]).strip()[:1200]
        if fan.get("level") is not None:
            try:
                fan_profile["level"] = int(fan["level"])
            except (TypeError, ValueError):
                pass
        if fan_profile:
            profile["fan"] = fan_profile
    now = time.time()
    with _lock:
        if not _data:
            load()
        history = _data.setdefault("user_history", {})
        existing = history.get(user_id)
        if existing:
            changed = False
            for key, value in (("unique_id", unique_id), ("nickname", nickname)):
                if value and not existing.get(key):
                    existing[key] = value
                    changed = True
            for key, value in profile.items():
                if existing.get(key) != value:
                    existing[key] = value
                    changed = True
            if changed:
                _write_locked()
            return False
        history[user_id] = {
            "id": user_id,
            "unique_id": unique_id,
            "nickname": nickname,
            "country": "",
            "first_seen": now,
            "country_checked_at": None,
            "country_error": "",
            **profile,
        }
        _write_locked()
        return True


def record_user_room_visit(user: Dict[str, Any], room_uid: str, timestamp: float) -> None:
    user_id = str(user.get("id") or "").strip()[:80]
    normalized_room_uid = str(room_uid or "").strip().lstrip("@").lower()[:80]
    if not user_id or not normalized_room_uid:
        return
    try:
        visit_time = float(timestamp)
    except (TypeError, ValueError):
        visit_time = time.time()
    record_seen_user(user)

    def fn(d: Dict[str, Any]) -> None:
        history = d.setdefault("user_history", {})
        user_entry = history.get(user_id)
        if not isinstance(user_entry, dict):
            return
        visits = user_entry.setdefault("room_visits", {})
        room_visit = visits.get(normalized_room_uid)
        if not isinstance(room_visit, dict):
            visits[normalized_room_uid] = {
                "first_seen": visit_time,
                "last_seen": visit_time,
                "visits": 1,
            }
            return
        room_visit["first_seen"] = min(float(room_visit.get("first_seen") or visit_time), visit_time)
        room_visit["last_seen"] = max(float(room_visit.get("last_seen") or visit_time), visit_time)
        room_visit["visits"] = int(room_visit.get("visits") or 0) + 1

    update(fn)


def update_seen_user(user_id: str, values: Dict[str, Any]) -> Dict[str, Any]:
    user_id = str(user_id or "").strip()[:80]
    if not user_id:
        raise ValueError("ID người dùng không hợp lệ")
    allowed = {"unique_id", "nickname", "country", "country_checked_at", "country_error"}
    updates = {key: value for key, value in values.items() if key in allowed}

    def fn(d: Dict[str, Any]) -> None:
        history = d.setdefault("user_history", {})
        user = history.setdefault(user_id, {
            "id": user_id,
            "unique_id": "",
            "nickname": "",
            "country": "",
            "first_seen": time.time(),
            "country_checked_at": None,
            "country_error": "",
        })
        for key, value in updates.items():
            if key in ("unique_id", "nickname", "country"):
                value = str(value or "").strip()
            user[key] = value
        if user_id:
            for trusted in d.get("trusted_users", []):
                if str(trusted.get("id")) == user_id:
                    for key in ("unique_id", "nickname", "country"):
                        if user.get(key):
                            trusted[key] = user[key]

    update(fn)
    return get()["user_history"][user_id]


def user_history(user_id: str = "") -> Dict[str, Any] | None:
    history = get().get("user_history", {})
    return history.get(str(user_id)) if user_id else history


def user_id_for_unique_id(unique_id: str) -> str:
    normalized = str(unique_id or "").strip().lstrip("@").lower()
    if not normalized:
        return ""
    matches = [
        user for user in get().get("user_history", {}).values()
        if (str(user.get("id") or "").isdigit()
            and str(user.get("unique_id") or "").strip().lstrip("@").lower() == normalized)
    ]
    if not matches:
        return ""
    user = max(matches, key=lambda item: float(item.get("first_seen") or 0))
    return str(user.get("id") or "")


def refresh_user_history_id(old_id: str, new_id: str, unique_id: str) -> Dict[str, Any]:
    old_id = str(old_id or "").strip()
    new_id = str(new_id or "").strip()
    normalized = str(unique_id or "").strip().lstrip("@")[:80]
    if not new_id.isdigit() or not normalized:
        raise ValueError("ID hoặc unique_id người dùng không hợp lệ")

    def fn(d: Dict[str, Any]) -> None:
        history = d.setdefault("user_history", {})
        matching_ids = [
            user_id for user_id, user in history.items()
            if user_id == old_id
            or str(user.get("unique_id") or "").strip().lstrip("@").lower() == normalized.lower()
        ]
        user = history.get(new_id) or {
            "id": new_id,
            "unique_id": normalized,
            "nickname": "",
            "country": "",
            "first_seen": time.time(),
            "country_checked_at": None,
            "country_error": "",
        }
        for user_id in matching_ids:
            previous = history.pop(user_id, {})
            for key, value in previous.items():
                if key not in user or not user[key]:
                    user[key] = value
        user.update({"id": new_id, "unique_id": normalized})
        history[new_id] = user

        for trusted in d.get("trusted_users", []):
            if (str(trusted.get("id") or "") in matching_ids
                    or str(trusted.get("unique_id") or "").strip().lstrip("@").lower() == normalized.lower()):
                trusted["id"] = new_id
                trusted["unique_id"] = normalized
                for key in ("nickname", "country"):
                    if user.get(key):
                        trusted[key] = user[key]

    update(fn)
    return get()["user_history"][new_id]


def search_user_history(
    query: str = "", offset: int = 0, limit: int = 100,
    country: str = "all", family: str = "all",
) -> tuple[List[Dict[str, Any]], int]:
    q = str(query or "").strip().lower().lstrip("@")
    data = get()
    users = list(data.get("user_history", {}).values())
    if q:
        users = [
            user for user in users
            if q in " ".join(str(user.get(key) or "") for key in ("id", "unique_id", "nickname", "country")).lower()
        ]
    if country == "known":
        users = [user for user in users if user.get("country")]
    elif country == "unknown":
        users = [user for user in users if not user.get("country")]
    if family == "only":
        trusted_ids = {str(user.get("id") or "") for user in data.get("trusted_users", [])}
        users = [user for user in users if str(user.get("id") or "") in trusted_ids]
    users.sort(key=lambda user: float(user.get("first_seen") or 0), reverse=True)
    return users[offset:offset + limit], len(users)


def record_block(user_id: str, room_uid: str, user_details: Dict[str, Any] | None = None) -> None:
    def fn(d: Dict[str, Any]) -> None:
        blocked = d.setdefault("blocked_users", {})
        rooms_for_user = blocked.setdefault(user_id, [])
        if room_uid not in rooms_for_user:
            rooms_for_user.append(room_uid)
        details = {
            key: str((user_details or {}).get(key) or "").strip().lstrip("@")[:80]
            for key in ("unique_id", "nickname")
        }
        details = {key: value for key, value in details.items() if value}
        if details:
            d.setdefault("blocked_user_details", {}).setdefault(user_id, {}).update(details)
    update(fn)


def record_unblock(user_id: str, room_uid: str) -> None:
    def fn(d: Dict[str, Any]) -> None:
        blocked = d.setdefault("blocked_users", {})
        rooms_for_user = blocked.get(user_id, [])
        rooms_for_user[:] = [uid for uid in rooms_for_user if str(uid).lower() != room_uid.lower()]
        if not rooms_for_user:
            blocked.pop(user_id, None)
            d.setdefault("blocked_user_details", {}).pop(user_id, None)
    update(fn)


# ----------------------------------------------------------------- giá trị hiệu lực (giao diện > .env)
# Giá trị gốc từ .env (chụp lại lần đầu) để khi xoá ô trên giao diện thì quay về .env
_ENV_KEYS = ("TIKTOK_SESSIONID", "TIKTOK_TARGET_IDC", "TIKTOK_SESSION_MODE",
             "SIGN_API_KEY", "ACCESS_PASSWORD")
_env_orig: Dict[str, str] = {}


def snapshot_env() -> None:
    """Gọi sau khi load_dotenv (lúc khởi động hoặc khi đọc lại .env)."""
    _env_orig.clear()
    for k in _ENV_KEYS:
        _env_orig[k] = os.environ.get(k, "").strip()


def _env(k: str) -> str:
    if not _env_orig:
        snapshot_env()
    return _env_orig.get(k, "")


def effective_session() -> Dict[str, Any]:
    s = get_value("session", DEFAULTS["session"])
    ui_sid = (s.get("sessionid") or "").strip()
    sid = ui_sid or _env("TIKTOK_SESSIONID")
    idc = (s.get("target_idc") or "").strip() or _env("TIKTOK_TARGET_IDC")
    mode = (s.get("mode") if ui_sid else (_env("TIKTOK_SESSION_MODE") or s.get("mode"))) or "auto"
    return {"sid": sid, "idc": idc, "mode": str(mode).strip().lower(), "from_ui": bool(ui_sid)}


def effective_sign_key() -> str:
    return (get_value("sign_api_key", "") or "").strip() or _env("SIGN_API_KEY")


def effective_password() -> str:
    return (get_value("access_password", "") or "").strip() or _env("ACCESS_PASSWORD")


def _set_env(k: str, v: str) -> None:
    if v:
        os.environ[k] = v
    else:
        os.environ.pop(k, None)


def apply_env() -> None:
    """Keep signing credentials separate from TikTok session cookies."""
    _set_env("SIGN_API_KEY", effective_sign_key())
    _set_env("WHITELIST_AUTHENTICATED_SESSION_ID_HOST", "")


# ----------------------------------------------------------------- dùng chung cho app.py và cửa sổ launcher
def mask(v: str) -> str:
    v = v or ""
    return (v[:4] + "…" + v[-4:]) if len(v) > 10 else ("***" if v else "")


def apply_patch(b: Dict[str, Any]) -> Dict[str, Any]:
    """Lưu thay đổi cài đặt. Ô bí mật để trống = giữ nguyên; muốn xoá thì gửi clear_*."""
    def fn(d: Dict[str, Any]) -> None:
        if "autostart" in b:
            d["autostart"] = bool(b["autostart"])
        sess = b.get("session") or {}
        ds = d["session"]
        if sess.get("clear_sessionid"):
            ds["sessionid"] = ""
        elif (sess.get("sessionid") or "").strip():
            ds["sessionid"] = sess["sessionid"].strip().strip('"').strip("'")
        if "target_idc" in sess:
            ds["target_idc"] = str(sess.get("target_idc") or "").strip()
        if sess.get("mode") in ("auto", "always", "off"):
            ds["mode"] = sess["mode"]
        if b.get("clear_sign_api_key"):
            d["sign_api_key"] = ""
        elif (b.get("sign_api_key") or "").strip():
            d["sign_api_key"] = b["sign_api_key"].strip()
        if b.get("clear_access_password"):
            d["access_password"] = ""
        elif (b.get("access_password") or "").strip():
            d["access_password"] = b["access_password"].strip()
    return update(fn)


def public_view() -> Dict[str, Any]:
    """Cài đặt đã che bí mật (để hiển thị)."""
    d = get()
    s = d["session"]
    e = effective_session()
    problem = ""
    if e["sid"] and not e["idc"]:
        problem = "Thiếu tt-target-idc"
    key = effective_sign_key()
    pw = effective_password()
    return {
        "autostart": bool(d.get("autostart")),
        "rooms": d["rooms"],
        "session": {"configured": bool(e["sid"]), "masked": mask(e["sid"]), "ui_set": bool((s.get("sessionid") or "").strip()),
                    "target_idc": e["idc"], "mode": s.get("mode") or "auto",
                    "problem": problem, "source": "ui" if e["from_ui"] else ("env" if e["sid"] else "")},
        "sign": {"configured": bool(key), "masked": mask(key), "ui_set": bool((d.get("sign_api_key") or "").strip())},
        "access_password": {"set": bool(pw), "ui_set": bool((d.get("access_password") or "").strip())},
    }
