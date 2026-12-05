import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, Ban, Bell, Check, ChevronLeft, CircleHelp, Diamond, Eye, Grid2X2, Heart,
  LoaderCircle, LogOut, MessageCircle, Play, Plus, Radio, RefreshCw, Search, Shield,
  Settings2, StopCircle, Trash2, Video, X,
} from "lucide-react";
import ReactCountryFlag from "react-country-flag";
import { Virtuoso } from "react-virtuoso";
import { api, apiUrl } from "./api.js";
import { aggregateRoomEvents, appendRoomEvent, MAX_EVENTS } from "./activity-events.js";

const SPECIAL = "__special__";
const EVENT_FILTERS = [
  { key: "all", label: "Tất cả" },
  { key: "comment", label: "Bình luận" },
  { key: "gift", label: "Quà" },
  { key: "arrival", label: "Vào/ra" },
  { key: "follow", label: "Theo dõi" },
  { key: "share", label: "Chia sẻ" },
  { key: "like", label: "Thích" },
];
const GIFT_LEVEL_TIERS = [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const TEAM_LEVEL_TIERS = [1, 10, 20, 30, 40, 50];
const KAYNT_DATE_PRESETS = [
  { key: "3d", label: "3 ngày", days: 2 },
  { key: "7d", label: "7 ngày", days: 6 },
  { key: "14d", label: "2 tuần", days: 13 },
  { key: "1m", label: "1 tháng", months: 1 },
  { key: "3m", label: "3 tháng", months: 3 },
];
const GIFT_LEVEL_ICONS = {
  1: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv1_v1.png~tplv-obj.image",
  5: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv5_v1.png~tplv-obj.image",
  10: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv10_v1.png~tplv-obj.image",
  15: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv15_v2.png~tplv-obj.image",
  20: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv20_v1.png~tplv-obj.image",
  25: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv25_v1.png~tplv-obj.image",
  30: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv30_v1.png~tplv-obj.image",
  35: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv35_v3.png~tplv-obj.image",
  40: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv40_v2.png~tplv-obj.image",
  45: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv45_v1.png~tplv-obj.image",
  50: "https://p16-webcast.tiktokcdn.com/webcast-va/grade_badge_icon_lite_lv50_v1.png~tplv-obj.image",
};
const TEAM_LEVEL_ICONS = {
  1: "https://p16-webcast.tiktokcdn.com/webcast-va/webcast-va-fans_badge_icon_lv1_v2.png~tplv-obj.image",
  10: "https://p16-webcast.tiktokcdn.com/webcast-va/webcast-va-fans_badge_icon_lv10_v2.png~tplv-obj.image",
  20: "https://p16-webcast.tiktokcdn.com/webcast-va/webcast-va-fans_badge_icon_lv20_v2.png~tplv-obj.image",
  30: "https://p16-webcast.tiktokcdn.com/webcast-va/webcast-va-fans_badge_icon_lv30_v2.png~tplv-obj.image",
  40: "https://p16-webcast.tiktokcdn.com/webcast-va/webcast-va-fans_badge_icon_lv40_v2.png~tplv-obj.image",
  50: "https://p16-webcast.tiktokcdn.com/webcast-va/webcast-va-fans_badge_icon_lv50_v2.png~tplv-obj.image",
};
const STATUS = {
  idle: "Chưa kết nối", connecting: "Đang kết nối", connected: "Đang live",
  reconnecting: "Đang kết nối lại", disconnected: "Mất kết nối", offline: "Offline",
  ended: "Live đã kết thúc", stopped: "Đã dừng", error: "Lỗi", choose: "Chờ chọn phiên",
};

function roomFromSnapshot(snapshot) {
  return {
    ...snapshot,
    events: aggregateRoomEvents(snapshot.recent || []),
    stats: snapshot.stats || {},
    top_gifters: snapshot.top_gifters || [],
    live_rank: snapshot.live_rank || [],
  };
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("vi-VN");
}

function vietnamDateString(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function subtractCalendarRange(dateString, { days = 0, months = 0 }) {
  const date = new Date(`${dateString}T00:00:00.000Z`);
  const originalDay = date.getUTCDate();
  if (months) {
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - months);
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(originalDay, lastDay));
  }
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function levelTier(value, tiers) {
  const level = Number(value);
  return [...tiers].reverse().find((tier) => level >= tier) || tiers[0];
}

function eventText(event) {
  switch (event.kind) {
    case "comment": return event.text || "Bình luận";
    case "gift": return `Đã tặng ${event.gift || "Quà"} ×${event.count || 1}`;
    case "follow": return "đã theo dõi";
    case "share": return "đã chia sẻ";
    case "join": return "đã tham gia";
    case "leave": return "đã rời phòng";
    case "like": return `đã thả tim +${formatNumber(event.count || 1)}`;
    case "barrage": return event.text || "đã Tham Gia";
    default: return event.text || "Hoạt động";
  }
}

function eventMatchesFilter(event, filters) {
  if (!Array.isArray(filters) || filters.includes("all")) return true;
  return filters.some((filter) => {
    if (filter === "arrival") {
      return event.kind === "join"
        || event.kind === "leave"
        || (event.kind === "barrage" && ["entrance", "fan_entrance", "enigma_entrance"].includes(event.sub))
        || (event.kind === "system" && /vào|rời|ra khỏi/i.test(event.text || ""));
    }
    return event.kind === filter;
  });
}

function FeedFilters({ value, onChange }) {
  const selected = Array.isArray(value) ? value : ["all"];
  const filterKeys = EVENT_FILTERS.filter(({ key }) => key !== "all").map(({ key }) => key);
  const allSelected = selected.includes("all") || filterKeys.every((key) => selected.includes(key));
  return (
    <div className="feed-filters">
      {EVENT_FILTERS.map((filter) => (
        <button key={filter.key} type="button"
          className={(filter.key === "all" ? allSelected : selected.includes("all") || selected.includes(filter.key)) ? "is-active" : ""}
          aria-pressed={filter.key === "all" ? allSelected : selected.includes("all") || selected.includes(filter.key)}
          onClick={() => {
            if (filter.key === "all") {
              onChange(allSelected ? [] : ["all"]);
            } else {
              const current = selected.includes("all") ? filterKeys : selected;
              onChange(current.includes(filter.key)
                ? current.filter((key) => key !== filter.key)
                : [...current, filter.key]);
            }
          }}>{filter.label}</button>
      ))}
    </div>
  );
}

function AutoScrollToggle({ enabled, onChange }) {
  return (
    <button type="button" className="auto-scroll-toggle" role="switch"
      aria-checked={enabled} onClick={() => onChange(!enabled)}>
      <span className="auto-scroll-switch" aria-hidden="true"><i /></span>
      <span>Tự cuộn</span>
    </button>
  );
}

function CountryFlag({ country }) {
  const code = String(country || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code)
    ? <ReactCountryFlag className="country-flag" countryCode={code} svg title={code} />
    : null;
}

function isFamilyUser(user, trustedUsers) {
  const userId = String(user?.id || "");
  const uniqueId = String(user?.unique_id || "").trim().replace(/^@/, "").toLowerCase();
  return (trustedUsers || []).some((entry) => (
    (userId && String(entry.id || "") === userId)
    || (uniqueId && String(entry.unique_id || "").trim().replace(/^@/, "").toLowerCase() === uniqueId)
  ));
}

function familyUserForIdentifier(identifier, knownUniqueId, trustedUsers) {
  const normalize = (value) => String(value || "").trim().replace(/^@/, "").toLowerCase();
  const id = normalize(identifier);
  const uniqueId = normalize(knownUniqueId);
  return (trustedUsers || []).find((entry) => (
    (id && normalize(entry.id) === id)
    || (id && normalize(entry.unique_id) === id)
    || (uniqueId && normalize(entry.id) === uniqueId)
    || (uniqueId && normalize(entry.unique_id) === uniqueId)
  ));
}

function blockedUsersForRoom(special, roomUid) {
  const blockedUsers = special.blocked_users || {};
  const blockedUserDetails = special.blocked_user_details || {};
  return Object.entries(blockedUsers)
    .filter(([, roomUids]) => Array.isArray(roomUids) && roomUids.some(
      (uid) => String(uid).toLowerCase() === String(roomUid).toLowerCase(),
    ))
    .map(([id]) => ({ id, ...(blockedUserDetails[id] || {}) }));
}

function FamilyBlockConfirmDialog({ user, scopeLabel, onCancel, onConfirm }) {
  const [acknowledged, setAcknowledged] = useState(false);
  const name = user.nickname || `@${user.unique_id || user.id}`;
  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget) onCancel();
  };
  return (
    <div className="family-confirm-backdrop" role="presentation" onMouseDown={handleBackdropClick}>
      <section className="family-confirm-dialog" role="dialog" aria-modal="true"
        aria-labelledby="family-confirm-title" aria-describedby="family-confirm-description">
        <div className="family-confirm-icon"><Shield size={23} /><Ban size={17} /></div>
        <span className="eyebrow">XÁC NHẬN KIỂM DUYỆT</span>
        <h2 id="family-confirm-title">Chặn người nhà này?</h2>
        <p id="family-confirm-description">
          Tài khoản dưới đây đã được đánh dấu là <b>Người nhà</b>. Nếu tiếp tục, họ sẽ bị chặn
          {scopeLabel ? <> trong <strong>{scopeLabel}</strong></> : ""}.
        </p>
        <div className="family-confirm-user">
          <span>{name.slice(0, 1).toUpperCase()}</span>
          <div><b>{name}</b><small>{user.unique_id ? `@${user.unique_id} · ` : ""}ID {user.id}</small></div>
          <i><Shield size={13} />Người nhà</i>
        </div>
        <label className="family-confirm-ack">
          <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
          <span>Tôi hiểu đây là người nhà và vẫn muốn chặn tài khoản này.</span>
        </label>
        <div className="family-confirm-actions">
          <button type="button" className="button button-muted" onClick={onCancel}>Không, giữ nguyên</button>
          <button type="button" className="button button-danger" disabled={!acknowledged} onClick={onConfirm}>
            <Ban size={15} /> Vẫn chặn người nhà
          </button>
        </div>
      </section>
    </div>
  );
}

function LoginPage() {
  const [auth, setAuth] = useState(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    api("/api/auth")
      .then((result) => {
        if (!active) return;
        if (!result.required || result.authenticated) {
          window.location.replace("/");
          return;
        }
        setAuth(result);
      })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (!auth || !password) return;
    setSubmitting(true);
    setError("");
    try {
      const next = new URLSearchParams(window.location.search).get("next") || "/";
      const result = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ password, csrf_token: auth.csrf_token, next }),
      });
      window.location.assign(result.next || "/");
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="brand-panel" aria-label="Giới thiệu Kaynt LiveHub">
        <a className="brand" href="/" aria-label="Kaynt LiveHub">
          <span className="brand-mark" aria-hidden="true"><img src="/kaynt-logo.png" alt="" /></span>
          <span><b>Kaynt</b><small>LIVEHUB</small></span>
        </a>
        <div className="showcase-content">
          <div className="brand-copy">
            <span className="eyebrow"><i /> LIVE CONTROL ROOM</span>
            <h1>Toàn bộ phiên live<br /><em>trong tầm kiểm soát.</em></h1>
            <p>Theo dõi nhiều phòng, hoạt động và kiểm duyệt tập trung trong một không gian riêng.</p>
          </div>
          <div className="dashboard-preview" aria-hidden="true">
            <div className="preview-topbar">
              <span className="preview-window-dots"><i /><i /><i /></span>
              <span>LIVEHUB <b>/</b> MONITOR</span>
              <span className="preview-live"><i /> REALTIME</span>
            </div>
            <div className="preview-content">
              <div className="preview-stream">
                <span className="stream-label">LIVE PREVIEW</span>
                <div className="stream-center"><span className="stream-play">▶</span></div>
                <div className="stream-lines"><i /><i /><i /></div>
              </div>
              <div className="preview-activity">
                <div className="activity-heading"><span>ROOM ACTIVITY</span><i /></div>
                {[0, 1, 2, 3].map((item) => <div className="activity-sample" key={item}>
                  <i /><span><b /><small /></span>
                </div>)}
              </div>
            </div>
            <div className="preview-foot"><span>ROOMS</span><span>ACTIVITY</span><span>MODERATION</span></div>
          </div>
        </div>
        <div className="showcase-bottom">
          <span className="secure-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></svg>
          </span>
          <span><b>Không gian riêng tư</b><small>Chỉ tài khoản được cấp quyền mới truy cập.</small></span>
          <span className="showcase-code">LIVEHUB · PRIVATE ACCESS</span>
        </div>
      </section>
      <section className="form-panel" aria-labelledby="login-title">
        <div className="form-wrap">
          <div className="mobile-brand">
            <span className="brand-mark" aria-hidden="true"><img src="/kaynt-logo.png" alt="" /></span>
            <span><b>Kaynt</b><small>LIVEHUB</small></span>
          </div>
          <div className="form-heading">
            <span className="eyebrow">SECURE ACCESS</span>
            <h2 id="login-title">Chào mừng<br />trở lại.</h2>
            <p>Nhập mật khẩu để tiếp tục vào LiveHub.</p>
          </div>
          {error && <div className="form-error" role="alert">{error}</div>}
          <form className="login-form" onSubmit={submit}>
            <label htmlFor="password">Mật khẩu truy cập</label>
            <div className="password-field">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
              <input id="password" type="password" value={password}
                onChange={(event) => setPassword(event.target.value)} placeholder="Nhập mật khẩu"
                autoComplete="current-password" required autoFocus disabled={loading || !auth} />
            </div>
            <button type="submit" disabled={loading || submitting || !auth || !password}>
              {loading ? "Đang kiểm tra…" : submitting ? "Đang đăng nhập…" : "Đăng nhập vào LiveHub"}
              <span aria-hidden="true">→</span>
            </button>
          </form>
          <div className="secure-note">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></svg>
            <span>Kết nối được bảo vệ bằng phiên đăng nhập riêng tư.</span>
          </div>
          <footer><span>© Kaynt LiveHub</span><span>Quyền truy cập riêng tư</span></footer>
        </div>
      </section>
    </main>
  );
}

function IconButton({ icon: Icon, label, onClick, disabled, danger = false, small = false }) {
  return (
    <button className={`icon-button ${danger ? "is-danger" : ""} ${small ? "is-small" : ""}`}
      type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon size={16} strokeWidth={1.8} />
    </button>
  );
}

function RoomCard({ room, active, selected, blockedUsers, onOpen, onSelect, onViewUser }) {
  const recentEvents = (room.events || []).slice(-5);

  return (
    <article className={`room-card ${active ? "is-active" : ""}`}>
      <div className="room-card-top">
        <button className="room-open" type="button" onClick={onOpen}>
          <span className={`room-avatar ${room.status === "connected" ? "is-live" : ""}`}>
            {room.room?.avatar ? <img src={room.room.avatar} alt="" /> : <Radio size={19} />}
          </span>
          <span className="room-heading">
            <strong>{room.room?.nickname || `@${room.unique_id}`}</strong>
            <small>@{room.unique_id}</small>
          </span>
        </button>
        <span className={`status-pill status-${room.status || "idle"}`}>
          <i />{STATUS[room.status] || room.status}
        </span>
      </div>
      {room.room?.title && <p className="room-title">{room.room.title}</p>}
      <RoomLiveFrame room={room} blockedUsers={blockedUsers} />
      <div className="room-metrics">
        <Metric icon={Eye} label="Đang xem" value={room.stats?.viewers} />
        <Metric icon={Heart} label="Kim cương" value={room.stats?.diamonds} />
      </div>
      <div className="room-event-feed">
        <div className="room-event-rows">
          {recentEvents.map((event, index) => (
            <ActivityRow key={`${event.ts || "e"}-${index}`} event={event} compact
              onViewUser={(user) => onViewUser(room.unique_id, user)} />
          ))}
          {!recentEvents.length && <div className="empty-feed">Chưa có hoạt động ở mục này.</div>}
        </div>
      </div>
      <div className="room-card-bottom">
        <span><Activity size={14} /> {formatNumber(room.stats?.likes)} lượt thích</span>
        <button className={`select-room ${selected ? "is-selected" : ""}`} type="button" onClick={onSelect}>
          {selected ? <Check size={14} /> : <Plus size={14} />}
          {selected ? "Đã chọn" : "Chọn"}
        </button>
      </div>
    </article>
  );
}

function Metric({ icon: Icon, label, value }) {
  return <div className="metric"><Icon size={15} /><span>{label}</span><b>{formatNumber(value)}</b></div>;
}

function RoomLiveFrame({ room, blockedUsers }) {
  const available = room.status === "connected" && room.qualities?.length > 0;
  return (
    <div className={`overview-live-frame ${available ? "is-playing" : ""}`}>
      {available ? <VideoPlayer room={room} compact blockedUsers={blockedUsers} /> : (
        <>
          {room.room?.avatar && <img className="preview-cover" src={room.room.avatar} alt="" />}
          <div className="preview-overlay">
            <span className="eyebrow"><i /> {STATUS[room.status] || "OFFLINE"}</span>
          </div>
        </>
      )}
    </div>
  );
}

function VideoPlayer({ room, compact = false, blockedUsers = [] }) {
  const videoRef = useRef(null);
  const playerPanelRef = useRef(null);
  const getDefaultQuality = (availableQualities) => (
    availableQualities.includes("hd")
      ? "hd"
      : availableQualities.includes("hd1")
        ? "hd1"
        : availableQualities[0] || ""
  );
  const [quality, setQuality] = useState(() => getDefaultQuality(room.qualities || []));
  const [error, setError] = useState("");
  const [hasEnteredViewport, setHasEnteredViewport] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const playbackRetries = useRef(0);
  const [showBlockedUsers, setShowBlockedUsers] = useState(false);
  const qualities = room.qualities || [];
  const selectedQuality = qualities.includes(quality) ? quality : getDefaultQuality(qualities);
  const shouldLoad = !compact || hasEnteredViewport;
  const videoElement = <video ref={videoRef} muted playsInline controls />;
  const handleQualityChange = (event) => {
    playbackRetries.current = 0;
    setError("");
    setQuality(event.target.value);
  };
  const qualitySelect = (
    <select aria-label="Chất lượng video" value={selectedQuality || ""} onChange={handleQualityChange}>
      {qualities.map((item) => <option value={item} key={item}>{item.toUpperCase()}</option>)}
    </select>
  );

  useEffect(() => {
    const panel = playerPanelRef.current;
    if (!panel) return undefined;
    if (!("IntersectionObserver" in window)) {
      setHasEnteredViewport(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setHasEnteredViewport(true);
    }, { rootMargin: "120px", threshold: 0.01 });
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !selectedQuality || !shouldLoad) return undefined;
    let player;
    let cancelled = false;
    let stallTimer;
    let retryTimer;
    const clearStallTimer = () => {
      window.clearTimeout(stallTimer);
      stallTimer = undefined;
    };
    const clearRetryTimer = () => {
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
    };
    const retryPlayback = (message) => {
      if (cancelled || retryTimer) return;
      if (playbackRetries.current >= 3) {
        setError(`${message} Hãy bấm “Tải lại video” để thử lại.`);
        return;
      }
      playbackRetries.current += 1;
      setError(`${message} Đang thử lại (${playbackRetries.current}/3)…`);
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        if (cancelled || !player) return;
        player.unload();
        player.load();
        player.play().catch(() => {
          if (!cancelled) setError("Không thể phát video. Hãy bấm “Tải lại video” để thử lại.");
        });
      }, playbackRetries.current * 1000);
    };
    const handlePlaying = () => {
      clearStallTimer();
      clearRetryTimer();
      playbackRetries.current = 0;
      setError("");
    };
    const handleStall = () => {
      if (video.paused || stallTimer) return;
      stallTimer = window.setTimeout(() => {
        stallTimer = undefined;
        retryPlayback("Luồng video bị gián đoạn.");
      }, 8000);
    };
    video.addEventListener("playing", handlePlaying);
    video.addEventListener("waiting", handleStall);
    video.addEventListener("stalled", handleStall);
    import("mpegts.js").then(({ default: mpegts }) => {
      if (cancelled) return;
      if (!mpegts.isSupported()) {
        setError("Trình duyệt không hỗ trợ phát video FLV.");
        return;
      }
      player = mpegts.createPlayer({
        type: "flv",
        url: apiUrl(
          `/video/${encodeURIComponent(room.unique_id)}/${encodeURIComponent(selectedQuality)}.flv`,
        ),
        isLive: true,
      }, {
        enableStashBuffer: false,
        stashInitialSize: 128,
        liveBufferLatencyChasing: true,
        liveBufferLatencyMaxLatency: 1.5,
        liveBufferLatencyMinRemain: 0.2,
      });
      player.attachMediaElement(video);
      player.on(mpegts.Events.ERROR, (_type, detail) => {
        retryPlayback(String(detail || "Không mở được video."));
      });
      player.load();
      player.play().catch(() => {
        if (!cancelled) setError("Trình duyệt chưa cho phép phát video. Hãy bấm “Tải lại video” để thử lại.");
      });
    }).catch((err) => {
      if (!cancelled) setError(`Không tải được trình phát video: ${err.message}`);
    });
    return () => {
      cancelled = true;
      clearStallTimer();
      clearRetryTimer();
      video.removeEventListener("playing", handlePlaying);
      video.removeEventListener("waiting", handleStall);
      video.removeEventListener("stalled", handleStall);
      if (player) {
        player.pause();
        player.unload();
        player.detachMediaElement();
        player.destroy();
      }
    };
  }, [reloadKey, room.unique_id, selectedQuality, shouldLoad]);

  return (
    <section ref={playerPanelRef} className={`video-panel ${compact ? "video-panel-compact" : ""}`}>
      <div className="section-heading">
        <div><span className="eyebrow">LIVE PLAYER</span><h2>Phát trực tiếp</h2></div>
        {!compact && qualitySelect}
      </div>
      <div className="video-frame">
        {blockedUsers.length > 0 && (
          <div className={`video-blocked-overlay ${showBlockedUsers ? "is-open" : ""}`}>
            <button type="button" className="video-blocked-toggle" aria-expanded={showBlockedUsers}
              onClick={() => setShowBlockedUsers((current) => !current)}>
              <Ban size={13} /> <span>Đã chặn</span><b>{blockedUsers.length}</b>
            </button>
            {showBlockedUsers && (
              <ul aria-label="Người đã bị chặn trong room">{blockedUsers.map((user) => (
                <li key={user.id}>{user.unique_id ? `@${user.unique_id}` : user.nickname || `ID ${user.id}`}</li>
              ))}</ul>
            )}
          </div>
        )}
        {compact && qualities.length > 1 && (
          <div className="video-quality-compact">{qualitySelect}</div>
        )}
        {selectedQuality
          ? compact
            ? <div className="portrait-video">{videoElement}</div>
            : <div className="live-video-stage">{videoElement}</div>
          : <div className="video-placeholder"><Video size={26} /><span>Chưa có luồng video</span></div>}
        {error && <div className="video-error" role="status">
          <span>{error}</span>
          <button type="button" onClick={() => {
            playbackRetries.current = 0;
            setError("");
            setReloadKey((current) => current + 1);
          }}>Tải lại video</button>
        </div>}
      </div>
    </section>
  );
}

function ResumeChoiceDialog({ roomUid, choice, remaining, busy, error, onChoose }) {
  const stats = choice?.stats || {};
  return (
    <div className="resume-choice-backdrop" role="presentation">
      <section className="resume-choice-dialog" role="dialog" aria-modal="true"
        aria-labelledby="resume-choice-title" aria-describedby="resume-choice-description">
        <span className="eyebrow">PHIÊN LIVE TRƯỚC ĐÓ</span>
        <h2 id="resume-choice-title">Ghép dữ liệu phiên cũ?</h2>
        <p id="resume-choice-description">
          @{roomUid} có phiên trước hoạt động {choice?.gap_text || "trước đây"}. Chọn ghép dữ liệu cũ
          hoặc bắt đầu phiên thống kê mới.
        </p>
        <div className="resume-choice-stats">
          <span><b>{formatNumber(stats.comments)}</b><small>Bình luận</small></span>
          <span><b>{formatNumber(stats.gifts)}</b><small>Quà</small></span>
          <span><b>{formatNumber(stats.diamonds)}</b><small>Kim cương</small></span>
          <span><b>{formatNumber(stats.likes)}</b><small>Lượt thích</small></span>
        </div>
        {remaining > 0 && <small className="resume-choice-remaining">Còn {remaining} room đang chờ chọn.</small>}
        {error && <p className="resume-choice-error" role="alert">{error}</p>}
        <div className="resume-choice-actions">
          <button type="button" className="button button-muted" disabled={busy}
            onClick={() => onChoose("new")}>
            {busy ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}
            Tạo phiên mới
          </button>
          <button type="button" className="button button-primary" disabled={busy}
            onClick={() => onChoose("resume")}>
            {busy ? <LoaderCircle size={14} className="spin" /> : <Activity size={14} />}
            Ghép phiên cũ
          </button>
        </div>
      </section>
    </div>
  );
}

function RoomDeleteDialog({ room, busy, onCancel, onConfirm }) {
  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget && !busy) onCancel();
  };
  const nickname = room.room?.nickname || `@${room.unique_id}`;
  return (
    <div className="room-delete-backdrop" role="presentation" onMouseDown={handleBackdropClick}>
      <section className="room-delete-dialog" role="dialog" aria-modal="true"
        aria-labelledby="room-delete-title" aria-describedby="room-delete-description">
        <div className="room-delete-heading">
          <span className="room-delete-icon"><Trash2 size={21} /></span>
          <button type="button" className="room-delete-close" onClick={onCancel}
            disabled={busy} aria-label="Đóng"><X size={16} /></button>
        </div>
        <span className="eyebrow">XÓA ROOM</span>
        <h2 id="room-delete-title">Gỡ room khỏi LiveHub?</h2>
        <p id="room-delete-description">
          Room sẽ bị ngắt kết nối và bỏ khỏi danh sách quản lý. Lịch sử đã lưu vẫn được giữ lại.
        </p>
        <div className="room-delete-preview">
          {room.room?.avatar
            ? <img src={room.room.avatar} alt="" />
            : <span>{nickname.slice(0, 1).toUpperCase()}</span>}
          <div><b>{nickname}</b><small>@{room.unique_id}</small></div>
        </div>
        <div className="room-delete-actions">
          <button type="button" className="button button-muted" onClick={onCancel} disabled={busy}>Hủy</button>
          <button type="button" className="button button-danger" onClick={onConfirm} disabled={busy}>
            {busy ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />}
            Xóa room
          </button>
        </div>
      </section>
    </div>
  );
}

function ModerationRoomDialog({ action, rooms, selectedRoomUids, onToggle, onCancel, onConfirm }) {
  const isBlocking = action === "block";
  return (
    <div className="moderation-room-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <section className="moderation-room-dialog" role="dialog" aria-modal="true"
        aria-labelledby="moderation-room-title">
        <div className="moderation-room-heading">
          <span className="room-moderation-icon"><Ban size={20} /></span>
          <button type="button" className="room-moderation-close" aria-label="Đóng hộp thoại"
            onClick={onCancel}><X size={17} /></button>
        </div>
        <span className="eyebrow">CHỌN PHẠM VI KIỂM DUYỆT</span>
        <h2 id="moderation-room-title">{isBlocking ? "Chặn trong room nào?" : "Gỡ chặn ở room nào?"}</h2>
        <p>Chọn một hoặc nhiều room. Thao tác sẽ chỉ áp dụng trong các room được chọn.</p>
        <div className="moderation-room-list">
          {rooms.map((room) => {
            const roomUid = room.unique_id.toLowerCase();
            return <label className="moderation-room-option" key={roomUid}>
              <input type="checkbox" checked={selectedRoomUids.includes(roomUid)}
                onChange={() => onToggle(roomUid)} />
              <span><b>@{room.unique_id}</b><small>{STATUS[room.status] || room.status}</small></span>
            </label>;
          })}
          {!rooms.length && <div className="empty-feed">Chưa có room nào trong LiveHub.</div>}
        </div>
        <div className="moderation-room-actions">
          <button type="button" className="button button-muted" onClick={onCancel}>Hủy</button>
          <button type="button" className={`button ${isBlocking ? "button-danger" : "button-primary"}`}
            disabled={!selectedRoomUids.length} onClick={onConfirm}>
            {isBlocking ? <Ban size={14} /> : <X size={14} />}
            {isBlocking ? `Chặn trong ${selectedRoomUids.length} room` : `Gỡ chặn trong ${selectedRoomUids.length} room`}
          </button>
        </div>
      </section>
    </div>
  );
}

function DashboardApp() {
  const [rooms, setRooms] = useState([]);
  const [special, setSpecial] = useState({
    rooms: [], room_colors: {}, blocked_users: {}, blocked_user_details: {}, trusted_users: [],
  });
  const [auth, setAuth] = useState({ required: false, authenticated: false, csrfToken: "" });
  const [activeRoom, setActiveRoom] = useState("");
  const [page, setPage] = useState("rooms");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [roomInput, setRoomInput] = useState("");
  const [autoReconnect, setAutoReconnect] = useState(true);
  const [search, setSearch] = useState("");
  const [overviewColumns, setOverviewColumns] = useState(3);
  const [events, setEvents] = useState([]);
  const [history, setHistory] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historySearch, setHistorySearch] = useState("");
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyMoreBusy, setHistoryMoreBusy] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [profile, setProfile] = useState(null);
  const [pendingRoomRemoval, setPendingRoomRemoval] = useState(null);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const [settings, setSettings] = useState(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [settingsSessionId, setSettingsSessionId] = useState("");
  const [clearSessionId, setClearSessionId] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [familyBlockDialog, setFamilyBlockDialog] = useState(null);
  const [pendingModeration, setPendingModeration] = useState(null);
  const [moderationRoomSelection, setModerationRoomSelection] = useState([]);
  const [resumeQueue, setResumeQueue] = useState([]);
  const [resumeChoiceBusy, setResumeChoiceBusy] = useState(false);
  const [resumeChoiceError, setResumeChoiceError] = useState("");
  const eventSource = useRef(null);
  const notifyTimer = useRef(null);
  const familyBlockResolver = useRef(null);
  const historyQueryRef = useRef(historySearch);
  const historyMoreRef = useRef(false);
  const specialSelectionRequest = useRef(0);

  const updateResumeQueue = useCallback((uniqueId, choice) => {
    setResumeQueue((current) => {
      const index = current.findIndex((item) => item.unique_id === uniqueId);
      if (!choice) return current.filter((item) => item.unique_id !== uniqueId);
      const item = { unique_id: uniqueId, choice };
      if (index < 0) return [...current, item];
      return current.map((existing, i) => i === index ? item : existing);
    });
  }, []);

  const notify = useCallback((message, isError = false) => {
    setNotice(message);
    if (isError) setError(message);
    window.clearTimeout(notifyTimer.current);
    notifyTimer.current = window.setTimeout(() => {
      setNotice("");
      if (isError) setError("");
    }, 5500);
  }, []);

  function askFamilyBlockConfirmation(identifier, knownUniqueId, scopeLabel) {
    const user = familyUserForIdentifier(identifier, knownUniqueId, special.trusted_users);
    if (!user) return Promise.resolve(true);
    return new Promise((resolve) => {
      familyBlockResolver.current = resolve;
      setFamilyBlockDialog({ user, scopeLabel });
    });
  }

  function resolveFamilyBlockConfirmation(confirmed) {
    const resolve = familyBlockResolver.current;
    familyBlockResolver.current = null;
    setFamilyBlockDialog(null);
    resolve?.(confirmed);
  }

  const mergeSnapshot = useCallback((snapshot) => {
    const nextRooms = (snapshot.rooms || []).map(roomFromSnapshot);
    setRooms(nextRooms);
    setSpecial(snapshot.special_mode || {
      rooms: [], room_colors: {}, blocked_users: {}, blocked_user_details: {}, trusted_users: [],
    });
    setResumeQueue((snapshot.rooms || [])
      .filter((room) => room.status === "choose" && room.choice)
      .map((room) => ({ unique_id: room.unique_id, choice: room.choice })));
    setAuth({
      required: Boolean(snapshot.auth?.required),
      authenticated: Boolean(snapshot.auth?.authenticated),
      csrfToken: snapshot.auth?.csrf_token || "",
    });
    setActiveRoom((current) => current && nextRooms.some((room) => room.unique_id === current)
      ? current : "");
  }, []);

  const loadSnapshot = useCallback(async () => {
    const snapshot = await api("/api/state");
    mergeSnapshot(snapshot);
  }, [mergeSnapshot]);

  useEffect(() => {
    let active = true;
    const connect = () => {
      const source = new EventSource(apiUrl("/api/events"), { withCredentials: true });
      eventSource.current = source;
      source.onopen = () => {
        if (active) {
          setError("");
          loadSnapshot().then(() => setLoading(false))
            .catch((err) => { setLoading(false); notify(err.message, true); });
        }
      };
      source.onmessage = (message) => {
        if (!active) return;
        try {
          const event = JSON.parse(message.data);
          const { type, room: uid, data } = event;
          if (type === "added") {
            setRooms((current) => current.some((item) => item.unique_id === uid)
              ? current : [...current, roomFromSnapshot(data)]);
          } else if (type === "removed") {
            setRooms((current) => current.filter((item) => item.unique_id !== uid));
            updateResumeQueue(uid, null);
            setSpecial((current) => ({ ...current, rooms: current.rooms.filter((name) => name !== uid.toLowerCase()) }));
            setActiveRoom((current) => current === uid ? "" : current);
          } else if (type === "config") {
            return;
          } else if (type === "event") {
            setRooms((current) => current.map((item) => item.unique_id === uid
              ? { ...item, events: appendRoomEvent(item.events, data) } : item));
          } else if (type === "stats") {
            setRooms((current) => current.map((item) => item.unique_id === uid
              ? { ...item, stats: data.stats || item.stats, top_gifters: data.top_gifters || [], live_rank: data.live_rank || [] }
              : item));
          } else if (type === "status") {
            setRooms((current) => current.map((item) => item.unique_id === uid
              ? { ...item, ...data, room: data.room || item.room, events: item.events } : item));
            updateResumeQueue(uid, data.status === "choose" ? data.choice : null);
          }
        } catch {
          notify("Nhận được sự kiện realtime không hợp lệ.", true);
        }
      };
      source.onerror = () => {
        if (active) {
          setLoading(false);
          setError("Đang nối lại realtime…");
        }
      };
    };
    connect();
    return () => {
      active = false;
      eventSource.current?.close();
      window.clearTimeout(notifyTimer.current);
    };
  }, [loadSnapshot, notify, updateResumeQueue]);

  useEffect(() => {
    if (page !== "special") return;
    let cancelled = false;
    historyQueryRef.current = historySearch;
    historyMoreRef.current = false;
    setHistory([]);
    setHistoryTotal(0);
    setHistoryMoreBusy(false);
    setHistoryBusy(true);
    const params = new URLSearchParams({ q: historySearch, limit: "200", offset: "0" });
    api(`/api/user-history?${params}`)
      .then((result) => {
        if (!cancelled) {
          setHistory(result.users || []);
          setHistoryTotal(Number(result.total || 0));
        }
      })
      .catch((err) => { if (!cancelled) notify(err.message, true); })
      .finally(() => { if (!cancelled) setHistoryBusy(false); });
    return () => { cancelled = true; };
  }, [page, historySearch, notify]);

  async function loadMoreHistory() {
    if (historyMoreRef.current || historyBusy || history.length >= historyTotal) return;
    historyMoreRef.current = true;
    setHistoryMoreBusy(true);
    const query = historySearch;
    try {
      const params = new URLSearchParams({
        q: query,
        limit: "200",
        offset: String(history.length),
      });
      const result = await api(`/api/user-history?${params}`);
      if (historyQueryRef.current === query) {
        setHistory((current) => {
          const currentIds = new Set(current.map((user) => String(user.id)));
          return [...current, ...(result.users || []).filter((user) => !currentIds.has(String(user.id)))];
        });
        setHistoryTotal(Number(result.total || 0));
      }
    } catch (err) {
      notify(err.message, true);
    } finally {
      historyMoreRef.current = false;
      setHistoryMoreBusy(false);
    }
  }

  useEffect(() => {
    if (page !== "settings") return undefined;
    let active = true;
    setSettingsLoading(true);
    setSettingsError("");
    api("/api/settings")
      .then((result) => {
        if (active) {
          setSettings(result);
          setSettingsSessionId("");
          setClearSessionId(false);
        }
      })
      .catch((err) => { if (active) setSettingsError(err.message); })
      .finally(() => { if (active) setSettingsLoading(false); });
    return () => { active = false; };
  }, [page]);

  const filteredRooms = useMemo(() => {
    const query = search.trim().toLowerCase().replace(/^@/, "");
    return rooms.filter((room) => room.status === "connected").filter((room) => !query || [
      room.unique_id, room.room?.nickname, room.room?.title,
    ].some((value) => String(value || "").toLowerCase().includes(query)));
  }, [rooms, search]);
  const selected = rooms.find((room) => room.unique_id === activeRoom);
  const running = rooms.filter((room) => ["connecting", "connected", "reconnecting"].includes(room.status)).length;
  const live = rooms.filter((room) => room.status === "connected").length;

  function openUserProfile(roomUid, user) {
    if (!user?.id) return;
    setProfile({ roomUid, user });
  }

  async function trustUser(user) {
    const result = await api("/api/trusted-users", {
      method: "POST",
      body: JSON.stringify({
        id: String(user.id),
        unique_id: user.unique_id || "",
        nickname: user.nickname || "",
        country: user.country || "",
      }),
    });
    setSpecial((current) => ({ ...current, trusted_users: result.trusted_users || [] }));
    notify(`Đã thêm @${user.unique_id || user.nickname || user.id} vào danh sách tin cậy.`);
  }

  async function untrustUser(user) {
    const result = await api(`/api/trusted-users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
    setSpecial((current) => ({ ...current, trusted_users: result.trusted_users || [] }));
    notify(`Đã xóa @${user.unique_id || user.nickname || user.id} khỏi danh sách tin cậy.`);
  }

  async function submitRooms(event) {
    event.preventDefault();
    const names = roomInput.split(/[\s,;]+/).map((name) => name.trim().replace(/^@/, "")).filter(Boolean);
    if (!names.length) return;
    setBusyAction("add");
    try {
      for (const unique_id of names) {
        const result = await api("/api/rooms", {
          method: "POST",
          body: JSON.stringify({ unique_id, auto_reconnect: autoReconnect }),
        });
        if (result.need_choice) updateResumeQueue(unique_id, result);
      }
      setRoomInput("");
      notify(names.length > 1 ? `Đã thêm ${names.length} room.` : `Đang thêm @${names[0]}.`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusyAction("");
    }
  }

  async function chooseResumeMode(choice) {
    const pending = resumeQueue[0];
    if (!pending || resumeChoiceBusy) return;
    setResumeChoiceBusy(true);
    setResumeChoiceError("");
    try {
      await api(`/api/rooms/${encodeURIComponent(pending.unique_id)}/reconnect`, {
        method: "POST",
        body: JSON.stringify({ choice }),
      });
      updateResumeQueue(pending.unique_id, null);
      notify(choice === "resume"
        ? `Đang ghép @${pending.unique_id} vào phiên cũ.`
        : `Đang tạo phiên mới cho @${pending.unique_id}.`);
    } catch (err) {
      setResumeChoiceError(err.message);
    } finally {
      setResumeChoiceBusy(false);
    }
  }

  async function runAll(action) {
    setBusyAction(action);
    try {
      await api(action === "start" ? "/api/start_all" : "/api/stop_all", { method: "POST" });
      notify(action === "start" ? "Đã yêu cầu bắt đầu các room." : "Đã yêu cầu dừng tất cả room.");
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusyAction("");
    }
  }

  async function signOut() {
    setBusyAction("logout");
    try {
      const currentAuth = await api("/api/auth");
      if (!currentAuth.authenticated) {
        window.location.assign("/login");
        return;
      }
      await api("/api/logout", {
        method: "POST",
        body: JSON.stringify({ csrf_token: currentAuth.csrf_token }),
      });
      window.location.assign("/login");
    } catch (err) {
      notify(err.message, true);
      setBusyAction("");
    }
  }

  async function reconnectRooms() {
    if (!rooms.length) {
      notify("Chưa có room nào để kết nối lại.", true);
      return;
    }
    setBusyAction("reconnect");
    try {
      for (const room of rooms) {
        await api(`/api/rooms/${encodeURIComponent(room.unique_id)}/reconnect`, { method: "POST" });
      }
      notify(`Đã yêu cầu kết nối lại ${rooms.length} room với cài đặt mới.`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusyAction("");
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    if (!settings) return;
    setSettingsSaving(true);
    setSettingsError("");
    try {
      const result = await api("/api/settings", {
        method: "POST",
        body: JSON.stringify({
          session: {
            sessionid: settingsSessionId,
            target_idc: settings.session.target_idc || "",
            mode: settings.session.mode_ui || "auto",
            clear_sessionid: clearSessionId,
          },
        }),
      });
      setSettings(result);
      setSettingsSessionId("");
      setClearSessionId(false);
      notify("Đã lưu cài đặt session. Hãy kết nối lại room để áp dụng.");
    } catch (err) {
      setSettingsError(err.message);
    } finally {
      setSettingsSaving(false);
    }
  }

  async function moderate(roomUid, action, entered, knownUniqueId = "") {
    let userId = entered;
    let uniqueId = knownUniqueId;
    const lookupByUniqueId = !/^\d+$/.test(entered);
    if (lookupByUniqueId) {
      const found = await api("/api/user-id/lookup", {
        method: "POST", body: JSON.stringify({ unique_id: entered }),
      });
      userId = String(found.user_id);
      uniqueId = found.user?.unique_id || entered.replace(/^@/, "");
    }
    if (action === "block"
        && !await askFamilyBlockConfirmation(userId, uniqueId, roomUid ? `@${roomUid}` : "")) return false;
    const endpoint = `/api/rooms/${encodeURIComponent(roomUid)}/${action}-user`;
    const payload = { user_id: userId, unique_id: uniqueId };
    try {
      const result = await api(endpoint, { method: "POST", body: JSON.stringify(payload) });
      if (result.blocked_users) setSpecial((current) => ({
        ...current,
        blocked_users: result.blocked_users,
        blocked_user_details: result.blocked_user_details || current.blocked_user_details,
      }));
      notify(`${action === "block" ? "Đã chặn" : "Đã gỡ chặn"} ${uniqueId ? `@${uniqueId}` : `ID ${userId}`} trong @${roomUid}.`);
      return true;
    } catch (initialError) {
      if (action !== "block" || !lookupByUniqueId || !uniqueId
          || !window.confirm(`Block thất bại. Lấy numeric_user_id mới cho @${uniqueId} rồi thử lại?`)) {
        throw initialError;
      }
      const fresh = await api("/api/user-id/lookup", {
        method: "POST", body: JSON.stringify({ unique_id: uniqueId }),
      });
      const retried = await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ user_id: String(fresh.user_id), unique_id: uniqueId }),
      });
      if (retried.blocked_users) setSpecial((current) => ({
        ...current,
        blocked_users: retried.blocked_users,
        blocked_user_details: retried.blocked_user_details || current.blocked_user_details,
      }));
      notify(`Đã chặn @${uniqueId} bằng ID mới trong @${roomUid}.`);
      return true;
    }
  }

  async function toggleSpecialRoom(roomUid) {
    const roomsNext = special.rooms.includes(roomUid.toLowerCase())
      ? special.rooms.filter((name) => name !== roomUid.toLowerCase())
      : [...special.rooms, roomUid.toLowerCase()];
    const requestId = ++specialSelectionRequest.current;
    setSpecial((current) => ({ ...current, rooms: roomsNext }));
    try {
      const result = await api("/api/special-mode", {
        method: "POST", body: JSON.stringify({ rooms: roomsNext }),
      });
      if (requestId === specialSelectionRequest.current) setSpecial(result);
    } catch (err) {
      notify(err.message, true);
      if (requestId === specialSelectionRequest.current) {
        try {
          setSpecial(await api("/api/special-mode"));
        } catch (refreshError) {
          notify(refreshError.message, true);
        }
      }
    }
  }

  function draftRoomColor(roomUid, color) {
    const key = roomUid.toLowerCase();
    setSpecial((current) => ({
      ...current,
      room_colors: { ...(current.room_colors || {}), [key]: color },
    }));
  }

  async function saveRoomColor(roomUid, color) {
    try {
      const result = await api(`/api/rooms/${encodeURIComponent(roomUid)}/label-color`, {
        method: "POST",
        body: JSON.stringify({ color }),
      });
      setSpecial(result);
    } catch (err) {
      notify(err.message, true);
      try {
        setSpecial(await api("/api/special-mode"));
      } catch (refreshError) {
        notify(refreshError.message, true);
      }
    }
  }

  async function removePendingRoom() {
    if (!pendingRoomRemoval || deletingRoom) return;
    const removedUid = pendingRoomRemoval.unique_id.toLowerCase();
    setDeletingRoom(true);
    try {
      await api(`/api/rooms/${encodeURIComponent(pendingRoomRemoval.unique_id)}`, { method: "DELETE" });
      setRooms((current) => current.filter((room) => room.unique_id.toLowerCase() !== removedUid));
      setSpecial((current) => ({
        ...current,
        rooms: current.rooms.filter((roomUid) => roomUid.toLowerCase() !== removedUid),
        room_colors: Object.fromEntries(
          Object.entries(current.room_colors || {}).filter(([roomUid]) => roomUid.toLowerCase() !== removedUid),
        ),
      }));
      setActiveRoom("");
      setPendingRoomRemoval(null);
      notify(`Đã xóa @${pendingRoomRemoval.unique_id} khỏi danh sách.`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setDeletingRoom(false);
    }
  }

  async function moderateSelected(action, entered, knownUniqueId = "", targetRooms = null) {
    let roomTargets = targetRooms || special.rooms;
    if (!roomTargets.length) {
      const availableRoomIds = new Set(rooms.map((room) => room.unique_id.toLowerCase()));
      const blockedRooms = special.blocked_users?.[String(entered).trim()] || [];
      setModerationRoomSelection(action === "unblock"
        ? blockedRooms.filter((uid) => availableRoomIds.has(String(uid).toLowerCase()))
        : []);
      setPendingModeration({ action, entered, knownUniqueId });
      return false;
    }
    let userId = entered.trim();
    let uniqueId = knownUniqueId;
    const lookupByUniqueId = !/^\d+$/.test(userId);
    if (lookupByUniqueId) {
      const found = await api("/api/user-id/lookup", {
        method: "POST", body: JSON.stringify({ unique_id: userId }),
      });
      userId = String(found.user_id);
      uniqueId = found.user?.unique_id || entered.replace(/^@/, "");
    }
    if (action === "block"
        && !await askFamilyBlockConfirmation(userId, uniqueId, `${roomTargets.length} room đã chọn`)) return false;
    let result = await api(`/api/special-mode/${action}-user`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId, unique_id: uniqueId, rooms: roomTargets }),
    });
    const failedInitially = action === "block"
      ? (result.statuses || []).filter((status) => !status.ok) : [];
    if (failedInitially.length && lookupByUniqueId && uniqueId
        && window.confirm(`Block thất bại ở ${failedInitially.length} room. Lấy numeric_user_id mới cho @${uniqueId} rồi thử lại?`)) {
      const fresh = await api("/api/user-id/lookup", {
        method: "POST", body: JSON.stringify({ unique_id: uniqueId }),
      });
      const retried = await api("/api/special-mode/block-user", {
        method: "POST",
        body: JSON.stringify({
          user_id: String(fresh.user_id),
          unique_id: uniqueId,
          rooms: failedInitially.map((status) => status.room),
        }),
      });
      const merged = new Map((result.statuses || []).map((status) => [status.room, status]));
      (retried.statuses || []).forEach((status) => merged.set(status.room, status));
      result = { ...retried, statuses: [...merged.values()] };
    }
    setSpecial(result);
    const failed = (result.statuses || []).filter((status) => !status.ok);
    notify(failed.length
      ? `${action === "block" ? "Chặn" : "Gỡ chặn"} lỗi tại: ${failed.map((item) => `@${item.room}`).join(", ")}`
      : `${action === "block" ? "Đã chặn" : "Đã gỡ chặn"} trong ${result.statuses?.length || 0} room được chọn.`,
    failed.length > 0);
    return true;
  }

  async function confirmPendingModeration() {
    if (!pendingModeration || !moderationRoomSelection.length) return;
    const request = pendingModeration;
    const targetRooms = moderationRoomSelection;
    setPendingModeration(null);
    try {
      await moderateSelected(request.action, request.entered, request.knownUniqueId, targetRooms);
    } catch (err) {
      notify(err.message, true);
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage("rooms"); setActiveRoom(""); }}>
          <span className="brand-mark"><img src="/kaynt-logo.png" alt="" /></span>
          <span><b>Kaynt</b><small>LIVEHUB</small></span>
        </a>
        <form className="add-room" onSubmit={submitRooms}>
          <label htmlFor="room-names">Thêm room</label>
          <div className="add-room-row">
            <input id="room-names" value={roomInput} onChange={(event) => setRoomInput(event.target.value)}
              placeholder="@username hoặc link" />
            <button type="submit" aria-label="Thêm room" disabled={busyAction === "add" || !roomInput.trim()}>
              {busyAction === "add" ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />}
            </button>
          </div>
          <label className="check-row"><input type="checkbox" checked={autoReconnect}
            onChange={(event) => setAutoReconnect(event.target.checked)} /> Tự kết nối lại</label>
        </form>
        <div className="side-nav">
          <button className={page === "rooms" && !activeRoom ? "is-current" : ""}
            onClick={() => { setPage("rooms"); setActiveRoom(""); }}><Grid2X2 size={17} /> Tổng quan</button>
          <button className={page === "special" ? "is-current" : ""}
            onClick={() => { setPage("special"); setActiveRoom(""); }}><Shield size={17} /> Quản lý</button>
          <button className={page === "settings" ? "is-current" : ""}
            onClick={() => { setPage("settings"); setActiveRoom(""); }}><Settings2 size={17} /> Cài đặt</button>
        </div>
        <div className="sidebar-divider"><span>ROOM ĐANG THEO DÕI</span><b>{rooms.length}</b></div>
        <div className="room-nav">
          {rooms.map((room) => (
            <button key={room.unique_id} className={activeRoom === room.unique_id ? "is-current" : ""}
              onClick={() => { setPage("rooms"); setActiveRoom(room.unique_id); }}>
              <span className={`room-avatar nav-room-avatar ${room.status === "connected" ? "is-live" : ""}`}>
                {room.room?.avatar ? <img src={room.room.avatar} alt="" /> : <Radio size={15} />}
              </span>
              <span className="nav-room-name" title={room.room?.nickname || `@${room.unique_id}`}>
                {room.room?.nickname || `@${room.unique_id}`}
              </span>
              <small>{STATUS[room.status] || room.status}</small>
            </button>
          ))}
          {!rooms.length && <p className="empty-sidebar">Thêm room để bắt đầu theo dõi.</p>}
        </div>
        <div className="sidebar-bottom">
          <div className="connection-state"><span className="connection-dot" /> API realtime</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>LiveHub</span><span>/</span><b>{page === "special" ? "Quản lý" : page === "settings" ? "Cài đặt" : selected ? `@${selected.unique_id}` : "Tổng quan"}</b></div>
          <div className="top-actions">
            <span className="live-count"><i /> {live} LIVE <span>·</span> {running} đang chạy</span>
            <button className="button button-muted" type="button" onClick={() => loadSnapshot().catch((err) => notify(err.message, true))}>
              <RefreshCw size={15} /> Làm mới
            </button>
            {auth.required && auth.authenticated ? (
              <button className="button button-quiet" type="button" onClick={signOut} disabled={busyAction === "logout"}>
                {busyAction === "logout" ? <LoaderCircle size={14} className="spin" /> : <LogOut size={14} />}
                Đăng xuất
              </button>
            ) : auth.required ? <a className="button button-quiet" href="/login">Đăng nhập</a> : null}
          </div>
        </header>

        <div className={`page-content ${page === "rooms" && !selected ? "overview-content" : "standard-content"}`}>
          {loading && <div className="loading-screen"><LoaderCircle className="spin" size={24} /> Đang tải LiveHub…</div>}
          {!loading && error && <div className="error-banner"><CircleHelp size={17} /> {error}</div>}
          {!loading && page === "special" && (
            <SpecialPage rooms={rooms} special={special} history={history} historyTotal={historyTotal}
              historySearch={historySearch} setHistorySearch={setHistorySearch}
              historyBusy={historyBusy} historyMoreBusy={historyMoreBusy} onLoadMoreHistory={loadMoreHistory}
              onToggleRoom={toggleSpecialRoom} onSetRoomColor={draftRoomColor} onSaveRoomColor={saveRoomColor}
              onModerate={moderateSelected} onNotify={notify}
              onTrust={trustUser} onUntrust={untrustUser}
              onViewUser={(roomUid, user) => openUserProfile(roomUid, user)} />
          )}
          {!loading && page === "settings" && (
            <SettingsPage settings={settings} loading={settingsLoading} error={settingsError}
              sessionId={settingsSessionId} setSessionId={setSettingsSessionId}
              clearSessionId={clearSessionId} setClearSessionId={setClearSessionId}
              setSettings={setSettings} saving={settingsSaving} onSave={saveSettings}
              onReconnect={reconnectRooms} reconnecting={busyAction === "reconnect"} hasRooms={rooms.length > 0} />
          )}
          {!loading && page === "rooms" && selected && (
            <RoomDetail room={selected} blockedUsers={blockedUsersForRoom(special, selected.unique_id)}
              onModerate={moderate} onViewUser={openUserProfile}
              onNotify={notify} onReconnect={async (roomUid) => {
                await api(`/api/rooms/${encodeURIComponent(roomUid)}/reconnect`, { method: "POST" });
                notify(`Đã yêu cầu kết nối lại @${roomUid}.`);
              }} onDisconnect={async (roomUid) => {
                 await api(`/api/rooms/${encodeURIComponent(roomUid)}/disconnect`, { method: "POST" });
                 notify(`Đã ngắt kết nối @${roomUid}. Bấm “Kết nối lại” khi muốn thử lại.`);
              }}
              onBack={() => setActiveRoom("")}
              onRemove={() => setPendingRoomRemoval(selected)} />
          )}
          {!loading && page === "rooms" && !selected && (
            <section className="overview">
              <div className="page-title">
                <div><span className="eyebrow">REALTIME MONITOR</span><h1>Tổng quan phòng live</h1>
                  <p>Theo dõi trạng thái và số liệu mới nhất của các room.</p></div>
                <div className="overview-actions">
                  <button className="button button-primary" type="button" disabled={!rooms.length || !!busyAction}
                    onClick={() => runAll("start")}><Play size={15} /> Bắt đầu tất cả</button>
                  <button className="button button-muted" type="button" disabled={!running || !!busyAction}
                    onClick={() => runAll("stop")}><StopCircle size={15} /> Dừng tất cả</button>
                </div>
              </div>
              <div className="overview-stats">
                <SummaryCard icon={Radio} label="Tổng room" value={rooms.length} detail="Đã thêm vào LiveHub" />
                <SummaryCard icon={Activity} label="Đang kết nối" value={running} detail="Bao gồm đang nối lại" />
                <SummaryCard icon={Eye} label="Đang live" value={live} detail="Số room online hiện tại" />
              </div>
              <div className="section-heading room-list-heading">
                <div><span className="eyebrow">ROOMS</span><h2>Danh sách room</h2></div>
                <div className="overview-list-controls">
                  <div className="overview-layout-control" role="group" aria-label="Số room trên mỗi hàng">
                    <span>Thẻ / hàng</span>
                    {[3, 4, 5].map((columns) => <button key={columns} type="button"
                      title={`${columns} room mỗi hàng`}
                      aria-pressed={overviewColumns === columns}
                      className={overviewColumns === columns ? "is-active" : ""}
                      onClick={() => setOverviewColumns(columns)}>{columns}</button>)}
                  </div>
                <label className="search-box"><Search size={16} /><input value={search}
                  onChange={(event) => setSearch(event.target.value)} placeholder="Tìm username hoặc tên room" /></label>
                </div>
              </div>
              {filteredRooms.length
                ? <div className={`room-grid columns-${overviewColumns}`}>{filteredRooms.map((room) => (
                  <RoomCard key={room.unique_id} room={room} active={false}
                    selected={special.rooms.includes(room.unique_id.toLowerCase())}
                    blockedUsers={blockedUsersForRoom(special, room.unique_id)}
                    onOpen={() => setActiveRoom(room.unique_id)}
                    onSelect={() => toggleSpecialRoom(room.unique_id)}
                    onViewUser={openUserProfile} />
                ))}</div>
                : <div className="empty-state"><Radio size={28} />
                    <b>{!rooms.length ? "Chưa có room nào"
                      : rooms.some((room) => room.status === "connected") ? "Không tìm thấy room" : "Chưa có room đang kết nối"}</b>
                    <span>{!rooms.length ? "Nhập username ở thanh bên để thêm room."
                      : rooms.some((room) => room.status === "connected")
                        ? "Thử từ khóa khác." : "Room chỉ hiện ở Tổng quan khi đã kết nối và đang live."}</span></div>}
            </section>
          )}
        </div>
      </main>
      {profile && <UserProfileCard roomUid={profile.roomUid} user={profile.user}
        special={special} moderationRoomUids={page === "special" ? special.rooms : null}
        onClose={() => setProfile(null)}
        onModerate={page === "special"
          ? (_roomUid, action, entered, knownUniqueId) => moderateSelected(action, entered, knownUniqueId)
          : moderate}
        onTrust={trustUser} onUntrust={untrustUser} notify={notify} />}
      {pendingModeration && <ModerationRoomDialog
        action={pendingModeration.action}
        rooms={rooms}
        selectedRoomUids={moderationRoomSelection}
        onToggle={(roomUid) => setModerationRoomSelection((current) => (
          current.includes(roomUid)
            ? current.filter((uid) => uid !== roomUid)
            : [...current, roomUid]
        ))}
        onCancel={() => setPendingModeration(null)}
        onConfirm={confirmPendingModeration} />}
      {pendingRoomRemoval && <RoomDeleteDialog room={pendingRoomRemoval} busy={deletingRoom}
        onCancel={() => setPendingRoomRemoval(null)} onConfirm={removePendingRoom} />}
      {resumeQueue[0] && <ResumeChoiceDialog
        roomUid={resumeQueue[0].unique_id}
        choice={resumeQueue[0].choice}
        remaining={resumeQueue.length - 1}
        busy={resumeChoiceBusy}
        error={resumeChoiceError}
        onChoose={chooseResumeMode} />}
      {familyBlockDialog && <FamilyBlockConfirmDialog
        user={familyBlockDialog.user} scopeLabel={familyBlockDialog.scopeLabel}
        onCancel={() => resolveFamilyBlockConfirmation(false)}
        onConfirm={() => resolveFamilyBlockConfirmation(true)} />}
      {notice && <div className={`toast ${error === notice ? "toast-error" : ""}`} role="status">{notice}</div>}
    </div>
  );
}

function SummaryCard({ icon: Icon, label, value, detail }) {
  return <article className="summary-card"><span className="summary-icon"><Icon size={18} /></span>
    <div><small>{label}</small><b>{formatNumber(value)}</b><span>{detail}</span></div></article>;
}

function SettingsPage({ settings, loading, error, sessionId, setSessionId, clearSessionId, setClearSessionId, setSettings, saving, onSave, onReconnect, reconnecting, hasRooms }) {
  if (loading) return <div className="loading-screen"><LoaderCircle className="spin" size={24} /> Đang tải cài đặt…</div>;
  if (!settings) return <div className="error-banner"><CircleHelp size={17} />{error || "Không tải được cài đặt."}</div>;
  const session = settings.session || {};
  const canEdit = settings.can_edit !== false;
  const updateSession = (field, value) => setSettings((current) => ({
    ...current,
    session: { ...current.session, [field]: value },
  }));
  return (
    <section className="settings-page">
      <div className="page-title">
        <div><span className="eyebrow">CONFIGURATION</span><h1>Cài đặt</h1>
          <p>Quản lý session cookie dùng riêng cho các request trực tiếp tới TikTok.</p></div>
      </div>
      <section className="panel settings-panel">
        <div className="section-heading">
          <div><span className="eyebrow">TIKTOK SESSION</span><h2>Session ID</h2></div>
          <span className={`settings-status ${session.problem ? "is-warning" : session.ready ? "is-ready" : ""}`}>
            {session.problem || (session.ready ? "Sẵn sàng" : session.configured ? "Chưa sẵn sàng" : "Chưa cấu hình")}
          </span>
        </div>
        {error && <div className="error-banner settings-error"><CircleHelp size={16} />{error}</div>}
        {!canEdit && <div className="error-banner settings-error"><CircleHelp size={16} />
          Chỉ có thể sửa cài đặt trong cửa sổ trình duyệt trên máy đang chạy backend LiveHub.</div>}
        <form className="settings-form" onSubmit={onSave}>
          <label className="settings-field">
            <span>Session ID TikTok</span>
            <input type="password" autoComplete="new-password" value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
              placeholder={session.masked ? `Đã lưu ${session.masked} — để trống để giữ nguyên` : "Nhập sessionid"} disabled={!canEdit} />
            {session.source && <small>Nguồn hiện tại: {session.source === "ui" ? "cài đặt LiveHub" : ".env"}{session.masked ? ` · ${session.masked}` : ""}</small>}
          </label>
          <label className="settings-field">
            <span>tt-target-idc</span>
            <input value={session.target_idc || ""} onChange={(event) => updateSession("target_idc", event.target.value)}
              placeholder="Ví dụ: useast1a" disabled={!canEdit} />
          </label>
          <label className="settings-field">
            <span>Cách sử dụng session</span>
            <select value={session.mode_ui || "auto"} onChange={(event) => updateSession("mode_ui", event.target.value)} disabled={!canEdit}>
              <option value="auto">Tự động — chỉ dùng khi live giới hạn độ tuổi</option>
              <option value="always">Luôn dùng session</option>
              <option value="off">Tắt session</option>
            </select>
          </label>
          <p className="hint-text">Session cookie chỉ được gửi trong request HTTP trực tiếp tới TikTok để lấy thông tin phòng/luồng. Kết nối TikTokLive không nhận session ID.</p>
          {session.ui_set && <label className="check-row settings-clear">
            <input type="checkbox" checked={clearSessionId}
              onChange={(event) => setClearSessionId(event.target.checked)} disabled={!canEdit} />
            Xóa sessionid đã lưu
          </label>}
          <div className="settings-actions">
            <button type="submit" className="button button-primary" disabled={!canEdit || saving}>
              {saving ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />} Lưu cài đặt
            </button>
            {session.configured && hasRooms && <button type="button" className="button button-muted"
              onClick={onReconnect} disabled={reconnecting}>
              {reconnecting ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} Kết nối lại các room
            </button>}
            {session.configured && <small>Sau khi lưu, hãy kết nối lại room để áp dụng thay đổi.</small>}
          </div>
        </form>
      </section>
    </section>
  );
}

function RoomDetail({ room, blockedUsers, onModerate, onBack, onRemove, onReconnect, onDisconnect, onNotify, onViewUser }) {
  const [userId, setUserId] = useState("");
  const [busy, setBusy] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [formError, setFormError] = useState("");
  const [moderationOpen, setModerationOpen] = useState(false);
  const events = room.events || [];
  const [search, setSearch] = useState("");
  const [feedFilter, setFeedFilter] = useState(["all"]);
  const [activityTab, setActivityTab] = useState("comments");
  const [autoScroll, setAutoScroll] = useState(true);
  const activityFeedRef = useRef(null);
  const feed = events.filter((event) => eventMatchesFilter(event, feedFilter))
    .filter((event) => !search || `${event.user?.nickname || ""} ${event.user?.unique_id || ""} ${eventText(event)}`.toLowerCase().includes(search.toLowerCase()));

  useEffect(() => {
    if (autoScroll && activityTab === "comments" && activityFeedRef.current) {
      activityFeedRef.current.scrollTop = activityFeedRef.current.scrollHeight;
    }
  }, [room.events, activityTab, feedFilter, search, autoScroll]);

  async function submitModeration(event) {
    event.preventDefault();
    const action = event.nativeEvent.submitter?.value;
    if (!["block", "unblock"].includes(action) || !userId.trim()) return;
    setBusy(true);
    setFormError("");
    try {
      const completed = await onModerate(room.unique_id, action, userId.trim());
      if (completed === false) return;
      setUserId("");
      setModerationOpen(false);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function closeModerationDialog() {
    if (busy) return;
    setModerationOpen(false);
    setFormError("");
  }

  async function reconnectRoom() {
    setReconnecting(true);
    try {
      await onReconnect(room.unique_id);
    } catch (error) {
      onNotify(error.message, true);
    } finally {
      setReconnecting(false);
    }
  }

  async function disconnectRoom() {
    setDisconnecting(true);
    try {
      await onDisconnect(room.unique_id);
    } catch (error) {
      onNotify(error.message, true);
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <section className="room-detail">
      <div className="detail-heading">
        <div className="detail-nav">
          <button className="back-button" type="button" onClick={onBack}><ChevronLeft size={17} /> Tổng quan</button>
          <div className="detail-nav-actions">
            {room.status === "connected" && room.room_info_error && (
              <button className="button button-danger" type="button" onClick={disconnectRoom}
                disabled={disconnecting || reconnecting}>
                {disconnecting ? <LoaderCircle size={14} className="spin" /> : <StopCircle size={14} />}
                {disconnecting ? "Đang ngắt kết nối" : "Ngắt kết nối"}
              </button>
            )}
            <button className="button button-muted" type="button" onClick={reconnectRoom}
              disabled={reconnecting || disconnecting}>
              {reconnecting ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
              {reconnecting ? "Đang kết nối lại" : "Kết nối lại"}
            </button>
            <button className="button button-danger" type="button" onClick={onRemove}>
              <X size={14} /> Xóa room
            </button>
          </div>
        </div>
        <div className="detail-title">
          <span className={`room-avatar ${room.status === "connected" ? "is-live" : ""}`}>
            {room.room?.avatar ? <img src={room.room.avatar} alt="" /> : <Radio size={19} />}
          </span>
          <div><span className="eyebrow">ROOM</span><h1>{room.room?.nickname || `@${room.unique_id}`}</h1>
            <small>@{room.unique_id}{room.room?.title ? ` · ${room.room.title}` : ""}</small></div>
          <span className={`status-pill status-${room.status || "idle"}`}><i />{STATUS[room.status] || room.status}</span>
        </div>
        {room.room_info_error && (
          <div className="error-banner room-info-warning" role="alert">
            <CircleHelp size={17} />
            <span>{room.room_info_error} Ngắt kết nối rồi bấm “Kết nối lại” để thử lại.</span>
          </div>
        )}
      </div>
      <div className="live-workspace">
        <div className="live-primary-column">
          <VideoPlayer room={room} blockedUsers={blockedUsers} />
          <div className="overview-stats detail-stats video-metrics">
            <SummaryCard icon={Eye} label="Đang xem" value={room.stats?.viewers} detail={`Đỉnh ${formatNumber(room.stats?.viewers_peak)}`} />
            <SummaryCard icon={Heart} label="Kim cương" value={room.stats?.diamonds} detail={`${formatNumber(room.stats?.gifts)} quà`} />
          </div>
        </div>
        <section className="feed-panel">
          <div className="section-heading">
            <div><span className="eyebrow">ROOM ACTIVITY</span><h2>Hoạt động phòng</h2></div>
            {activityTab === "comments" && <div className="activity-feed-actions">
              <AutoScrollToggle enabled={autoScroll} onChange={setAutoScroll} />
              <label className="search-box"><Search size={16} /><input value={search}
                onChange={(event) => setSearch(event.target.value)} placeholder="Tìm trong hoạt động" /></label>
            </div>}
          </div>
          <div className="activity-tabs" role="group" aria-label="Hoạt động phòng">
            <button type="button" role="tab" aria-selected={activityTab === "comments"}
              className={activityTab === "comments" ? "is-active" : ""}
              onClick={() => setActivityTab("comments")}>Bình luận</button>
            <button type="button" role="tab" aria-selected={activityTab === "rank"}
              className={activityTab === "rank" ? "is-active" : ""}
              onClick={() => setActivityTab("rank")}>Rank</button>
            <button type="button" aria-haspopup="dialog"
              onClick={() => { setFormError(""); setModerationOpen(true); }}>Chặn user</button>
          </div>
          {activityTab === "comments" ? (
            <>
              <FeedFilters value={feedFilter} onChange={setFeedFilter} />
              <div className="activity-feed" ref={activityFeedRef}>
                {feed.map((event, index) => <ActivityRow event={event} roomUid={room.unique_id} roomInfo={room}
                  key={`${event.ts || "e"}-${index}`}
                  onViewUser={(user) => onViewUser(room.unique_id, user)} />)}
                {!feed.length && <div className="empty-feed">Chưa có hoạt động ở mục này.</div>}
              </div>
            </>
          ) : (
            <RoomRank room={room} onViewUser={(user) => onViewUser(room.unique_id, user)} />
          )}
        </section>
      </div>
      {moderationOpen && (
        <div className="room-moderation-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeModerationDialog();
        }}>
          <section className="room-moderation-dialog" role="dialog" aria-modal="true"
            aria-labelledby="room-moderation-title" aria-describedby="room-moderation-description">
            <div className="room-moderation-heading">
              <span className="room-moderation-icon"><Ban size={21} /></span>
              <button type="button" className="room-moderation-close" aria-label="Đóng hộp thoại"
                onClick={closeModerationDialog} disabled={busy}><X size={17} /></button>
            </div>
            <span className="eyebrow">KIỂM DUYỆT ROOM @{room.unique_id}</span>
            <h2 id="room-moderation-title">Chặn hoặc gỡ chặn user</h2>
            <p id="room-moderation-description">Nhập TikTok user ID hoặc username để thực hiện trong room này.</p>
            <form className="room-moderation-form" onSubmit={submitModeration}>
              <label htmlFor={`room-moderation-user-${room.unique_id}`}>TikTok user ID hoặc username</label>
              <input id={`room-moderation-user-${room.unique_id}`} autoFocus value={userId}
                onChange={(event) => setUserId(event.target.value)}
                placeholder="Ví dụ: 123456789 hoặc username" />
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <div className="room-moderation-actions">
                <button type="button" className="button button-muted" onClick={closeModerationDialog} disabled={busy}>
                  Đóng
                </button>
                <button type="submit" name="action" value="unblock" className="button button-primary"
                  disabled={busy || !userId.trim()}>
                  {busy ? <LoaderCircle size={14} className="spin" /> : <X size={14} />} Gỡ chặn
                </button>
                <button type="submit" name="action" value="block" className="button button-danger"
                  disabled={busy || !userId.trim()}>
                  {busy ? <LoaderCircle size={14} className="spin" /> : <Ban size={14} />} Chặn user
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}

function RoomRank({ room, onViewUser }) {
  const viewers = room.live_rank || [];
  const gifters = room.top_gifters || [];
  if (!viewers.length && !gifters.length) {
    return <div className="empty-feed">Chưa có dữ liệu rank cho phiên live này.</div>;
  }
  return (
    <div className="rank-content">
      {!!viewers.length && <section className="rank-section">
        <div className="rank-heading"><h3>Rank người xem</h3><span>Hiện tại</span></div>
        {viewers.map((entry, index) => <RankRow key={`viewer-${entry.user?.id || index}`}
          position={entry.rank || index + 1} user={entry.user || {}} value={entry.score} valueLabel="điểm"
          onViewUser={onViewUser} />)}
      </section>}
      {!!gifters.length && <section className="rank-section">
        <div className="rank-heading"><h3>Top tặng quà</h3><span>Phiên này</span></div>
        {gifters.map((entry, index) => <RankRow key={`gifter-${entry.id || index}`}
          position={index + 1} user={entry} value={entry.value} valueLabel="kim cương"
          onViewUser={onViewUser} />)}
      </section>}
    </div>
  );
}

function RankRow({ position, user, value, valueLabel, onViewUser }) {
  const content = (
    <>
      <span className="rank-position">#{position}</span>
      <span className="activity-avatar">
        {user.avatar ? <img src={user.avatar} alt="" /> : (user.nickname || user.unique_id || "?").slice(0, 1).toUpperCase()}
      </span>
      <span className="rank-user-info">
        <b>{user.nickname || `@${user.unique_id || user.id || "Người xem"}`}</b>
        <UserLevels user={user} />
      </span>
      <span className="rank-value"><b>{formatNumber(value)}</b><small>{valueLabel}</small></span>
    </>
  );
  return user.id && onViewUser
    ? <button className="rank-row" type="button" onClick={() => onViewUser(user)}>{content}</button>
    : <div className="rank-row">{content}</div>;
}

function ActivityRow({ event, onViewUser, compact = false, roomUid = "", roomInfo, roomColor }) {
  const time = event.ts ? new Date(Number(event.ts) * 1000).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
  const roomName = roomInfo?.room?.nickname || roomInfo?.nickname || `@${roomUid}`;
  const roomAvatar = roomInfo?.room?.avatar || roomInfo?.avatar;
  const user = event.user || {};
  const isSystem = event.kind === "system";
  const isArrival = event.kind === "join" || event.kind === "leave"
    || (event.kind === "barrage" && ["entrance", "fan_entrance", "enigma_entrance"].includes(event.sub))
    || (event.kind === "system" && /vào|rời|ra khỏi/i.test(event.text || ""));
  const rowType = event.kind === "gift" ? "is-gift"
    : event.kind === "like" ? "is-like"
      : isArrival ? "is-arrival"
        : isSystem ? "is-system" : "";
  const openProfile = () => onViewUser?.(user);
  const userName = isSystem
    ? <span className="activity-user">Thông báo</span>
    : user.id && onViewUser
    ? <button className="activity-user" type="button" onClick={openProfile}>{user.nickname || "Người xem"}</button>
    : <span className="activity-user">{user.nickname || "Người xem"}</span>;
  const giftImage = event.kind === "gift" && event.gift_img
    ? <img className="activity-gift-image" src={event.gift_img} alt="" />
    : null;
  return <article className={`activity-row ${rowType} ${event.kind !== "comment" ? "is-single-line" : ""} ${compact ? "is-compact" : ""} ${roomColor ? "has-room-color" : ""}`}
    style={roomColor ? { "--room-label-color": roomColor } : undefined}>
    {isSystem ? (
      <span className="activity-avatar is-notification" aria-hidden="true"><Bell size={16} /></span>
    ) : user.avatar ? (
      user.id && onViewUser
        ? <button className="activity-avatar" type="button" onClick={openProfile} aria-label={`Mở hồ sơ @${user.unique_id || user.id}`}><img src={user.avatar} alt="" /></button>
        : <span className="activity-avatar"><img src={user.avatar} alt="" /></span>
    ) : (
      user.id && onViewUser
        ? <button className="activity-avatar is-fallback" type="button" onClick={openProfile}>{(user.nickname || user.unique_id || "?").slice(0, 1).toUpperCase()}</button>
        : <span className="activity-avatar is-fallback">{(user.nickname || user.unique_id || "?").slice(0, 1).toUpperCase()}</span>
    )}

    <span className="activity-body">
      {event.kind === "comment" ? (
        <>
          <span className="activity-user-line">{userName}<UserLevels user={user} /></span>
          <span className="activity-text">{eventText(event)}</span>
        </>
      ) : (
        <span className="activity-one-line">
          <span className="activity-inline-user">{userName}<UserLevels user={user} /></span>
          <span className="activity-inline-text">{giftImage}{eventText(event)}</span>
        </span>
      )}
    </span>
    <time>{roomUid && <span className="activity-room-tag" title={`@${roomUid}`}>
      {roomAvatar ? <img src={roomAvatar} alt="" /> : <i>{roomName.slice(0, 1).toUpperCase()}</i>}
      <span>{roomName}</span>
    </span>}{time}</time>
  </article>;
}

function UserLevels({ user }) {
  const giftTier = user.gift_level ? levelTier(user.gift_level, GIFT_LEVEL_TIERS) : 0;
  const teamTier = user.fan?.level ? levelTier(user.fan.level, TEAM_LEVEL_TIERS) : 0;
  const levels = [
    { key: "gift", level: user.gift_level, tier: giftTier, icon: GIFT_LEVEL_ICONS[giftTier] || user.gift_icon,
      background: user.gift_bg, title: "Gift level" },
    { key: "team", level: user.fan?.level, tier: teamTier, icon: TEAM_LEVEL_ICONS[teamTier] || user.fan?.icon,
      name: user.fan?.name || "", title: user.fan?.name || "Fan level" },
  ].filter((item) => item.level || item.icon);
  if (!levels.length) return null;
  return (
    <span className="activity-levels">
      {levels.map((item) => <i key={item.key} className={`${item.key} Level-${item.tier || item.level}`}
        title={`${item.title}${item.level ? ` ${item.level}` : ""}`}>
        {item.icon && <img className="image-icon-level" src={item.icon} alt="" />}
        {item.level ? <span>{item.level}</span> : null}
      </i>)}
    </span>
  );
}

function UserProfileCard({
  roomUid, user, special, moderationRoomUids, onClose, onModerate, onTrust, onUntrust, notify,
}) {
  const [detail, setDetail] = useState(null);
  const [history, setHistory] = useState(null);
  const [checkResult, setCheckResult] = useState(null);
  const [busy, setBusy] = useState("");
  const [checking, setChecking] = useState(false);
  const [defaultDateRange] = useState(() => {
    const to = vietnamDateString(new Date());
    return { from: subtractCalendarRange(to, { days: 6 }), to };
  });
  const [fromDate, setFromDate] = useState(defaultDateRange.from);
  const [toDate, setToDate] = useState(defaultDateRange.to);
  const [datePreset, setDatePreset] = useState("7d");

  useEffect(() => {
    let active = true;
    const requests = [
      roomUid
        ? api(`/api/rooms/${encodeURIComponent(roomUid)}/users/${encodeURIComponent(user.id)}`)
        : Promise.resolve(null),
      api(`/api/user-history/${encodeURIComponent(user.id)}/country`, {
        method: "POST",
        body: JSON.stringify({
          unique_id: user.unique_id || "",
          nickname: user.nickname || "",
          avatar: user.avatar,
          gift_level: user.gift_level,
          gift_icon: user.gift_icon,
          gift_bg: user.gift_bg,
          fan: user.fan,
          rank: user.rank,
          rank_icon: user.rank_icon,
          rank_bg: user.rank_bg,
          followers: user.followers,
          following: user.following,
        }),
      }),
    ];
    Promise.allSettled(requests).then(([detailResult, historyResult]) => {
      if (!active) return;
      if (detailResult.status === "fulfilled") setDetail(detailResult.value);
      if (historyResult.status === "fulfilled") setHistory(historyResult.value?.user || null);
      const failures = [detailResult, historyResult]
        .filter((result) => result.status === "rejected")
        .map((result) => result.reason?.message)
        .filter(Boolean);
      if (failures.length) notify(failures.join(" · "), true);
    });
    return () => { active = false; };
  }, [roomUid, user.id, user.nickname, user.unique_id, user.avatar, user.gift_level, user.gift_icon,
    user.gift_bg, user.fan?.level, user.fan?.name, user.fan?.icon, user.fan?.bg, user.rank,
    user.rank_icon, user.rank_bg, user.followers, user.following, notify]);

  const profileUser = detail?.user || user;
  const trusted = isFamilyUser(user, special.trusted_users);
  const blockedRooms = special.blocked_users?.[user.id] || [];
  const blockedSelectedCount = (moderationRoomUids || []).filter((uid) => blockedRooms
    .some((blockedUid) => String(blockedUid).toLowerCase() === String(uid).toLowerCase())).length;
  const blockedHere = moderationRoomUids
    ? blockedSelectedCount > 0
    : blockedRooms
    .some((uid) => String(uid).toLowerCase() === String(roomUid || "").toLowerCase());

  async function moderate(action) {
    if (action === "block") onClose();
    setBusy(action);
    try {
      await onModerate(roomUid, action, String(user.id), user.unique_id || "");
    } catch (error) {
      notify(error.message, true);
    } finally {
      setBusy("");
    }
  }

  async function toggleTrusted() {
    setBusy("trusted");
    try {
      await (trusted ? onUntrust : onTrust)({ ...profileUser, ...history, id: user.id });
    } catch (error) {
      notify(error.message, true);
    } finally {
      setBusy("");
    }
  }

  function selectDatePreset(preset) {
    const to = vietnamDateString(new Date());
    setFromDate(subtractCalendarRange(to, preset));
    setToDate(to);
    setDatePreset(preset.key);
  }

  async function checkUser() {
    setChecking(true);
    setCheckResult(null);
    try {
      const fromTime = fromDate ? Date.parse(`${fromDate}T00:00:00+07:00`) : null;
      const toTime = toDate ? Date.parse(`${toDate}T23:59:59.999+07:00`) : null;
      if ((fromTime !== null && !Number.isFinite(fromTime)) || (toTime !== null && !Number.isFinite(toTime))) {
        throw new Error("Ngày lọc không hợp lệ");
      }
      if (fromTime !== null && toTime !== null && fromTime > toTime) {
        throw new Error("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc");
      }
      const payload = { unique_id: user.unique_id || "", nickname: user.nickname || "" };
      if (fromTime !== null) payload.from_time = fromTime;
      if (toTime !== null) payload.to_time = toTime;
      const result = await api(`/api/user-history/${encodeURIComponent(user.id)}/check`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setCheckResult(result.check || result);
    } catch (error) {
      notify(error.message, true);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="profile-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className={`profile-card ${trusted ? "is-family" : blockedHere ? "is-blocked" : "is-unblocked"}`}
        role="dialog" aria-modal="true" aria-label="Thông tin người xem">
        <button className="profile-close" type="button" onClick={onClose} aria-label="Đóng hồ sơ"><X size={17} /></button>
        <div className="profile-header">
          <span className="profile-avatar">
            {profileUser.avatar ? <img src={profileUser.avatar} alt="" /> : (profileUser.nickname || profileUser.unique_id || "?").slice(0, 1).toUpperCase()}
          </span>
          <div className="profile-heading">
            <div className="profile-name-line">
              <h2>{profileUser.nickname || `@${profileUser.unique_id || user.id}`}</h2>
              <UserLevels user={profileUser} />
            </div>
            <span>@{profileUser.unique_id || "—"}</span>
            <small>ID {user.id}</small>
            {blockedHere && <span className="profile-user-state is-blocked">
              <Ban size={12} />{moderationRoomUids
                ? `Đã chặn ${blockedSelectedCount}/${moderationRoomUids.length} room đã chọn`
                : "Đã chặn trong room"}
            </span>}
          </div>
          {profileUser.unique_id && <a className="profile-tiktok-link" href={`https://www.tiktok.com/@${encodeURIComponent(profileUser.unique_id)}`}
            target="_blank" rel="noreferrer">Mở TikTok ↗</a>}
        </div>
        <div className="profile-facts">
          <span><b>{formatNumber(profileUser.followers)}</b><small>Người theo dõi</small></span>
          <span><b>{formatNumber(profileUser.following)}</b><small>Đang theo dõi</small></span>
          <span><b className="profile-country">{history?.country && <CountryFlag country={history.country} />}{history?.country || "—"}</b><small>Quốc gia</small></span>
        </div>
        <div className="profile-date-range">
          <b className="profile-date-range-title">Khoảng ngày kiểm tra</b>
          <div className="profile-check-filter">
            <label>Từ ngày<input type="date" value={fromDate} onChange={(event) => {
              setFromDate(event.target.value);
              setDatePreset("");
            }} /></label>
            <label>Đến ngày<input type="date" value={toDate} onChange={(event) => {
              setToDate(event.target.value);
              setDatePreset("");
            }} /></label>
          </div>
          <div className="profile-date-presets" aria-label="Chọn nhanh khoảng ngày">
            {KAYNT_DATE_PRESETS.map((preset) => <button key={preset.key} type="button"
              className={datePreset === preset.key ? "is-active" : ""}
              aria-pressed={datePreset === preset.key}
              onClick={() => selectDatePreset(preset)}>{preset.label}</button>)}
          </div>
        </div>
        <div className="profile-actions">
          <button type="button" className={`button ${blockedHere ? "button-muted" : "button-danger"}`}
            disabled={!roomUid || (moderationRoomUids && !moderationRoomUids.length) || !!busy}
            onClick={() => moderate(blockedHere ? "unblock" : "block")}>
            {busy === (blockedHere ? "unblock" : "block") ? <LoaderCircle className="spin" size={14} /> : <Ban size={14} />}
            {moderationRoomUids
              ? blockedHere ? "Gỡ chặn các room đã chọn" : "Chặn các room đã chọn"
              : blockedHere ? "Gỡ chặn trong room" : "Chặn trong room"}
          </button>
          <button type="button" className={`button ${trusted ? "button-family is-active" : "button-muted"}`} disabled={!!busy}
            onClick={toggleTrusted}><Shield size={14} />{trusted ? "Người nhà" : "Đánh dấu người nhà"}</button>
          <button type="button" className="button button-muted" disabled={checking}
            onClick={checkUser}>{checking ? <LoaderCircle className="spin" size={14} /> : <Search size={14} />} Kiểm tra</button>
        </div>
        {checkResult && <section className="profile-check-details">
          <b className="profile-check-heading">Kết quả Kaynt check</b>
          {Array.isArray(checkResult.rooms) ? <>
            <div className="profile-kaynt-rooms">
              {checkResult.rooms.map((room) => <a className="profile-kaynt-room" key={String(room.id_room)}
                href={`https://www.tiktok.com/@${encodeURIComponent(String(room.id_room))}`}
                target="_blank" rel="noreferrer" aria-label={`Mở room ${room.id_room} trên TikTok`}>
                <b>Room {room.id_room}</b>
                <strong><Diamond size={12} />{formatNumber(room.total_diamond)}</strong>
              </a>)}
            </div>
          </> : <pre className="profile-check-result">{JSON.stringify(checkResult, null, 2)}</pre>}
        </section>}
      </section>
    </div>
  );
}

function HistoryUserRow({ user, selectedRooms, rooms, special, historyAction, onViewUser, onToggleFamily, onModerate }) {
  const blockedRooms = special.blocked_users?.[user.id] || [];
  const statusRooms = selectedRooms.length ? selectedRooms : rooms;
  const blockedCount = statusRooms.filter((room) => blockedRooms.some(
    (uid) => String(uid).toLowerCase() === room.unique_id.toLowerCase(),
  )).length;
  const fullyBlocked = statusRooms.length > 0 && blockedCount === statusRooms.length;
  const isFamily = isFamilyUser(user, special.trusted_users);
  const familyBusy = historyAction === `family:${user.id}`;
  const roomVisits = Object.entries(user.room_visits || {})
    .sort(([, first], [, second]) => Number(second.last_seen || 0) - Number(first.last_seen || 0));
  return <article className={`history-row ${blockedCount ? "is-blocked" : "is-unblocked"} ${isFamily ? "is-family" : ""}`}>
    <button className="history-user" type="button"
      onClick={() => onViewUser(selectedRooms[0]?.unique_id || rooms[0]?.unique_id || "", user)}>
      <span className="history-avatar">
        {user.avatar ? <img src={user.avatar} alt="" /> : (user.nickname || user.unique_id || "?").slice(0, 1).toUpperCase()}
      </span>
      <span className="history-user-info">
        <b>{user.nickname || `@${user.unique_id}`}</b>
        <small>@{user.unique_id || "—"} · ID {user.id}</small>
        <UserLevels user={user} />
      </span>
    </button>
    <span className={`history-block-status ${blockedCount ? "is-blocked" : ""}`}>
      {selectedRooms.length
        ? blockedCount ? `Đã chặn ${blockedCount}/${selectedRooms.length}` : "Chưa chặn"
        : blockedCount ? `Đã chặn ${blockedCount}/${rooms.length} room` : "Chưa chặn"}
    </span>
    <span className="history-tags">
      <span className="country-tag"><CountryFlag country={user.country} />{user.country || "Chưa rõ"}</span>
    </span>
    <div className="history-actions">
      <button type="button" className={`button ${isFamily ? "button-family is-active" : "button-muted"}`}
        disabled={!!historyAction} title={isFamily ? "Bỏ đánh dấu người nhà" : "Đánh dấu người nhà"}
        onClick={() => onToggleFamily(user)}>
        {familyBusy ? <LoaderCircle className="spin" size={13} /> : <Shield size={13} />}
        {isFamily ? "Người nhà" : "Đánh dấu nhà"}
      </button>
      <button type="button" className={`button ${fullyBlocked ? "button-muted" : "button-danger"}`}
        disabled={fullyBlocked || !!historyAction}
        onClick={() => onModerate("block", user)}>
        {historyAction === `${user.id}:block` ? <LoaderCircle className="spin" size={13} /> : <Ban size={13} />}
        Chặn
      </button>
      <button type="button" className={`button ${blockedCount ? "button-primary" : "button-muted"}`}
        disabled={!blockedCount || !!historyAction}
        onClick={() => onModerate("unblock", user)}>
        {historyAction === `${user.id}:unblock` ? <LoaderCircle className="spin" size={13} /> : <X size={13} />}
        Gỡ chặn
      </button>
    </div>
    <div className="history-room-visits" aria-label="Phòng đã vào và thời gian">
      {roomVisits.length ? roomVisits.map(([roomUid, visit]) => {
        const room = rooms.find((item) => item.unique_id.toLowerCase() === roomUid.toLowerCase());
        const roomLabel = room?.room?.nickname || room?.nickname || `@${roomUid}`;
        const lastSeen = Number(visit.last_seen);
        const timeLabel = Number.isFinite(lastSeen)
          ? new Date(lastSeen * 1000).toLocaleString("vi-VN")
          : "Chưa rõ thời gian";
        return <span className="history-room-visit" key={roomUid}>
          <b>{roomLabel}</b>
          <time>{timeLabel} · {formatNumber(visit.visits || 1)} lượt</time>
        </span>;
      }) : <span className="history-room-visits-empty">Chưa ghi nhận lượt vào room.</span>}
    </div>
  </article>;
}

function HistoryLoadingFooter({ context }) {
  return context ? <div className="history-loading-more"><LoaderCircle size={14} className="spin" /> Đang tải thêm người xem…</div> : null;
}

function SpecialPage({ rooms, special, history, historyTotal, historySearch, setHistorySearch, historyBusy, historyMoreBusy, onLoadMoreHistory, onToggleRoom, onSetRoomColor, onSaveRoomColor, onModerate, onNotify, onViewUser, onTrust, onUntrust }) {
  const [userId, setUserId] = useState("");
  const [action, setAction] = useState("block");
  const [activeTab, setActiveTab] = useState("live");
  const [busy, setBusy] = useState(false);
  const [historyAction, setHistoryAction] = useState("");
  const [sharedFilter, setSharedFilter] = useState(["all"]);
  const [sharedSearch, setSharedSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const activityFeedRef = useRef(null);
  const selectedRooms = rooms.filter((room) => special.rooms.includes(room.unique_id.toLowerCase()));
  const connectedSelectedRooms = selectedRooms.filter((room) => room.status === "connected");
  const selectedRoomByUid = new Map(selectedRooms.map((room) => [room.unique_id.toLowerCase(), room]));
  const searchQuery = historySearch.trim().toLowerCase().replace(/^@/, "");
  const extraFamilyUsers = (special.trusted_users || [])
    .filter((trusted) => !history.some((user) => isFamilyUser(user, [trusted])))
    .filter((trusted) => !searchQuery || [
      trusted.id, trusted.unique_id, trusted.nickname, trusted.country,
    ].some((value) => String(value || "").toLowerCase().replace(/^@/, "").includes(searchQuery)))
    .map((trusted) => ({
      ...trusted,
      id: String(trusted.id || ""),
      nickname: trusted.nickname || `@${trusted.unique_id || trusted.id}`,
      country: trusted.country || "",
    }));
  const displayHistory = [...history, ...extraFamilyUsers];
  const sharedEvents = selectedRooms.flatMap((room) => (room.events || []).map((event, index) => ({
    ...event,
    sourceRoom: room.unique_id,
    sourceIndex: index,
  }))).sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0)).slice(-MAX_EVENTS);
  const filteredSharedEvents = sharedEvents.filter((event) => {
    if (!eventMatchesFilter(event, sharedFilter)) return false;
    const query = sharedSearch.trim().toLowerCase();
    if (!query) return true;
    const user = event.user || {};
    return `${eventText(event)} ${user.nickname || ""} ${user.unique_id || ""} ${user.id || ""} ${event.sourceRoom}`
      .toLowerCase().includes(query);
  });
  const latestSharedEvent = sharedEvents.at(-1);

  useEffect(() => {
    const feed = activityFeedRef.current;
    if (autoScroll && feed) feed.scrollTop = feed.scrollHeight;
  }, [autoScroll, filteredSharedEvents.length, sharedFilter, sharedSearch, latestSharedEvent?.sourceRoom, latestSharedEvent?.ts]);

  async function submit(event) {
    event.preventDefault();
    if (!userId.trim()) return;
    setBusy(true);
    try {
      const completed = await onModerate(action, userId.trim());
      if (completed === false) return;
      setUserId("");
    } catch (err) {
      onNotify(err.message, true);
    } finally {
      setBusy(false);
    }
  }
  async function moderateHistoryUser(actionName, user) {
    const actionKey = `${user.id}:${actionName}`;
    setHistoryAction(actionKey);
    try {
      await onModerate(actionName, String(user.id), user.unique_id || "");
    } catch (error) {
      onNotify(error.message, true);
    } finally {
      setHistoryAction("");
    }
  }
  async function toggleFamilyUser(user) {
    const trusted = isFamilyUser(user, special.trusted_users);
    setHistoryAction(`family:${user.id}`);
    try {
      await (trusted ? onUntrust : onTrust)(user);
    } catch (error) {
      onNotify(error.message, true);
    } finally {
      setHistoryAction("");
    }
  }

  return (
    <section className="special-page">
      <div className="page-title">
        <div><span className="eyebrow">MANAGEMENT</span><h1>Quản lý</h1>
          <p>Theo dõi live, quản lý room, người xem và kiểm duyệt tập trung.</p></div>
        <span className="selection-count">{special.rooms.length} room được chọn</span>
      </div>
      <div className="management-tabs" role="tablist" aria-label="Các mục quản lý">
        {[
          { key: "live", label: "Live & hoạt động", Icon: Activity },
          { key: "rooms", label: "Phòng", Icon: Radio },
          { key: "history", label: "Người xem & kiểm duyệt", Icon: Eye },
        ].map(({ key, label, Icon }) => <button key={key} type="button" role="tab"
          aria-selected={activeTab === key} className={activeTab === key ? "is-active" : ""}
          onClick={() => setActiveTab(key)}><Icon size={15} />{label}</button>)}
      </div>
      {activeTab === "live" && <div className="special-live-layout">
      <section className="panel special-live-panel">
        <div className="section-heading">
          <div><span className="eyebrow">LIVE MONITOR</span><h2>Các phiên live</h2></div>
          <small className="special-live-hint">Các room đã chọn đang kết nối</small>
        </div>
        {connectedSelectedRooms.length ? <div className="special-live-grid">
          {connectedSelectedRooms.map((room) => {
            const canPlay = room?.status === "connected" && room.qualities?.length;
            return <article className="special-live-card" key={room.unique_id}>
              <div className="special-live-heading">
                <b>@{room.unique_id}</b>
                <span className={`status-pill status-${room.status || "idle"}`}><i />{STATUS[room.status] || room.status}</span>
              </div>
              <div className="special-live-player">
                {canPlay ? <VideoPlayer room={room} compact
                  blockedUsers={blockedUsersForRoom(special, room.unique_id)} /> : (
                  <div className="video-placeholder">
                    <Video size={25} />
                    <span>{room.status === "connected" ? "Chưa có luồng video" : STATUS[room.status] || "Room chưa live"}</span>
                  </div>
                )}
              </div>
            </article>;
          })}
        </div> : <div className="empty-feed">Chưa có room nào trong phạm vi đang kết nối.</div>}
      </section>
      <section className="panel special-activity-panel">
        <div className="section-heading">
          <div><span className="eyebrow">SHARED ACTIVITY</span><h2>Hoạt động chung</h2></div>
          <div className="activity-feed-actions">
            <AutoScrollToggle enabled={autoScroll} onChange={setAutoScroll} />
            <label className="search-box"><Search size={16} /><input value={sharedSearch}
              onChange={(event) => setSharedSearch(event.target.value)} placeholder="Tìm hoạt động hoặc room" /></label>
          </div>
        </div>
        <FeedFilters value={sharedFilter} onChange={setSharedFilter} />
        <div className="activity-feed special-activity-feed" ref={activityFeedRef}>
          {filteredSharedEvents.map((event) => <ActivityRow
            event={event}
            roomUid={event.sourceRoom}
            roomInfo={selectedRoomByUid.get(event.sourceRoom.toLowerCase())}
            roomColor={special.room_colors?.[event.sourceRoom.toLowerCase()]}
            key={`${event.sourceRoom}-${event.ts || "event"}-${event.sourceIndex}`}
            onViewUser={(user) => onViewUser(event.sourceRoom, user)} />)}
          {!filteredSharedEvents.length && <div className="empty-feed">
            {selectedRooms.length ? "Chưa có hoạt động khớp với bộ lọc." : "Chọn room để xem hoạt động chung."}
          </div>}
        </div>
      </section>
      </div>}
      {activeTab === "rooms" && (
      <section className="panel">
        <div className="section-heading"><div><span className="eyebrow">ROOM SCOPE</span><h2>Room tham gia</h2></div></div>
        <div className="room-select-grid">
          {rooms.map((room) => {
            const roomUid = room.unique_id.toLowerCase();
            const roomColor = special.room_colors?.[roomUid] || "#2f8fea";
            return <div key={room.unique_id} className="room-select">
            <input type="checkbox" aria-label={`Chọn @${room.unique_id} cho Quản lý`}
              checked={special.rooms.includes(roomUid)}
              onChange={() => onToggleRoom(room.unique_id)} />
            <span className="room-label-dot" style={{ backgroundColor: roomColor }} /><b>@{room.unique_id}</b>
            <small>{STATUS[room.status] || room.status}</small>
            <input className="room-select-color" type="color" value={roomColor}
              aria-label={`Màu hoạt động của @${room.unique_id}`}
              onChange={(event) => onSetRoomColor(room.unique_id, event.target.value)}
              onBlur={(event) => onSaveRoomColor(room.unique_id, event.target.value)} />
          </div>;
          })}
          {!rooms.length && <div className="empty-feed">Thêm room trước để chọn phạm vi.</div>}
        </div>
      </section>
      )}
      {activeTab === "history" && (
      <section className="panel">
        <div className="section-heading">
          <div><span className="eyebrow">USER HISTORY & MODERATION</span><h2>Người xem & kiểm duyệt · {formatNumber(historyTotal)}</h2></div>
          <label className="search-box"><Search size={16} /><input value={historySearch}
            onChange={(event) => setHistorySearch(event.target.value)} placeholder="Tìm unique_id, tên hoặc ID" /></label>
        </div>
        <form className="manual-form history-moderation-form" onSubmit={submit}>
          <input value={userId} onChange={(event) => setUserId(event.target.value)}
            placeholder="TikTok user ID hoặc unique_id" />
          <button type="button" className={`button ${action === "block" ? "button-danger" : "button-muted"}`}
            onClick={() => setAction("block")}><Ban size={15} /> Chặn</button>
          <button type="button" className={`button ${action === "unblock" ? "button-primary" : "button-muted"}`}
            onClick={() => setAction("unblock")}><X size={15} /> Gỡ chặn</button>
          <button type="submit" className="button button-primary" disabled={busy || !userId.trim()}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />} Thực hiện
          </button>
        </form>
        <p className="hint-text history-moderation-hint">
          {special.rooms.length
            ? `Áp dụng lên ${special.rooms.length} room đã chọn.`
            : "Chưa chọn room; khi kiểm duyệt, bạn sẽ chọn các room áp dụng."}
          {" "}Nhập unique_id để LiveHub tra numeric ID qua Euler Stream.
        </p>
        {historyBusy ? <div className="empty-feed">Đang tải lịch sử…</div>
          : displayHistory.length ? <Virtuoso className="history-virtualizer"
            style={{ height: "min(65vh, 680px)" }}
            data={displayHistory}
            computeItemKey={(_, user) => String(user.id)}
            endReached={onLoadMoreHistory}
            components={{ Footer: HistoryLoadingFooter }}
            context={historyMoreBusy}
            itemContent={(_, user) => <HistoryUserRow user={user} selectedRooms={selectedRooms}
              rooms={rooms} special={special} historyAction={historyAction}
              onViewUser={onViewUser} onToggleFamily={toggleFamilyUser} onModerate={moderateHistoryUser} />}
          />
            : <div className="empty-feed">Chưa có user khớp.</div>}
      </section>
      )}
    </section>
  );
}

function App() {
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  return pathname === "/login" ? <LoginPage /> : <DashboardApp />;
}

export default App;
