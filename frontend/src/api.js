const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const LOGIN_REQUIRED_ERROR = "Vui lòng đăng nhập lại.";

function redirectToLogin() {
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  if (pathname === "/login") return;

  const next = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.location.replace(`/login?next=${encodeURIComponent(next)}`);
}

export async function api(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    headers: options.body ? { "Content-Type": "application/json", ...options.headers } : options.headers,
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    if (response.status === 401 && data.error === LOGIN_REQUIRED_ERROR) {
      redirectToLogin();
    }
    if (response.status === 401) {
      throw new Error(data.error || "Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.");
    }
    throw new Error(data.error || response.statusText || "Yêu cầu thất bại");
  }
  return data;
}

export function apiUrl(path) {
  return `${API_BASE}${path}`;
}
