# Kaynt – Live Observer

Web app (Flask + TikTokLive) để theo dõi **nhiều phiên TikTok LIVE cùng lúc** theo thời gian thực:

Giao diện React nằm trong `frontend/`; Flask phục vụ API và xác thực phiên. Trang đăng nhập React dùng `/api/auth`, `/api/login` và `/api/logout`. Khi build frontend và phục vụ cùng origin qua Nginx, không cần đặt `FRONTEND_URL`; biến này chỉ dùng nếu frontend được host riêng với backend.

### Chạy frontend React độc lập

Chạy backend LiveHub ở cổng 5000 như bình thường. Trong terminal khác:

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

Mở `http://localhost:5173`. Vite chuyển `/api`, `/video` và WebSocket sang `VITE_BACKEND_ORIGIN` (mặc định `http://127.0.0.1:5000`), nên không cần bật CORS cho chế độ phát triển.

Để phục vụ bản build trên một origin riêng, đặt `VITE_API_BASE_URL` khi build frontend, khai báo đúng origin giao diện trong `FRONTEND_ORIGINS` của backend, ví dụ `https://live.example.com`, và đặt `FRONTEND_URL` để chuyển hướng sau đăng nhập. Sau đó chạy `npm run build`; file tĩnh nằm trong `frontend/dist/`.

- **Nhiều phòng**: mỗi phòng một tab (xem chi tiết), tab **Tất cả** hiện lưới video nhỏ + số liệu + bình luận mới nhất của mọi phòng. Mặc định tối đa 12 phòng (`MAX_ROOMS`).
- **Video live** phát ngay trên trang (FLV qua mpegts.js, Flask chuyển tiếp luồng để tránh lỗi CORS/Referer), chọn chất lượng HD/SD/LD…
- **Hoạt động trực tiếp**: bình luận, quà (gộp combo đang chạy vào 1 dòng), theo dõi, chia sẻ, vào phòng, thả tim – có bộ lọc và ô tìm kiếm.
- **Chế độ Đặc biệt**: chọn room để xem video live, chat/quà chung và sự kiện người xem ở các khu riêng; block áp dụng lên room đã chọn hoặc mở hộp chọn room nếu chưa chọn. Lịch sử người xem hiển thị room đã vào, lần vào gần nhất và số lượt (ghi nhận từ khi bật theo dõi này). Mục kiểm duyệt được gộp vào lịch sử; có danh sách người nhà, tìm nhanh theo unique_id / tên / ID, quốc gia và check user Kaynt.
- **Thống kê**: người xem (và đỉnh), bình luận, kim cương/quà, lượt thích, vào phòng, theo dõi/chia sẻ, thời gian đã theo dõi.
- **Biểu đồ diễn biến** (mỗi 10 giây một điểm, giữ 1 giờ): người xem, bình luận, tim, kim cương.
- **Top tặng quà / Top bình luận**.
- **Tự kết nối lại** khi rớt mạng (tối đa 5 lần, giãn cách 5→30 s); dừng hẳn khi live kết thúc.
- Phiên trước hoạt động dưới 10 phút được tự động ghép; nếu lâu hơn, LiveHub hỏi **Ghép phiên cũ** hoặc **Tạo phiên mới**.
- Mọi sự kiện được ghi vào `logs/<username>_<thời gian>.jsonl` để phân tích sau.

## Chạy trên Windows

**Cách dễ nhất:** double-click **`LiveHub.bat`** → cửa sổ *Kaynt LiveHub* (PySide6) hiện ra:

- Tab **Điều khiển**: bấm **▶ Bắt đầu** để chạy app (tự mở trình duyệt), **■ Dừng** để tắt gọn (ngắt các phòng). Có nhật ký, nút mở thư mục log, tạo lối tắt Desktop.
- Tab **Phòng**: thêm / xoá phòng, *Kết nối / Dừng tất cả*. Danh sách phòng được **ghi nhớ** (`data/settings.json`); khi TikTok phát `ConnectEvent`, room ID server trả về cũng được lưu vào cấu hình phòng đó.
- Tab **Cài đặt**: **sessionid** (+ tt-target-idc, chế độ dùng), **API key Euler Stream**, **mật khẩu truy cập qua WiFi**, tuỳ chọn khởi động (tự kết nối phòng đã lưu, tự mở trình duyệt, tự bắt đầu khi mở cửa sổ). Giá trị ở đây được ưu tiên hơn `.env`.
- Đóng cửa sổ khi app đang chạy → thu xuống **khay hệ thống**; chuột phải biểu tượng → *Thoát* để tắt hẳn.

Lần đầu `LiveHub.bat` tự tạo `.venv` (Python 3.11) và cài thư viện (PySide6 ~200 MB nên hơi lâu).
Giao diện React cần chạy riêng: trong terminal khác, vào `frontend/`, chạy `npm install` một lần rồi `npm run dev -- --host 127.0.0.1`; đặt `FRONTEND_URL=http://127.0.0.1:5173` trong `.env` để backend chuyển hướng tới frontend.

Chạy kiểu cũ (cửa sổ đen, không có cửa sổ điều khiển):

```bat
LiveHub.bat console
```

Hoặc chạy tay:

```bash
py -3.11 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

## Chạy trên Linux

Cần Python ≥ 3.11, Node.js và npm. Tạo virtualenv để dependencies của backend không ảnh hưởng Python hệ thống:

```bash
cd /path/to/Kaynt-LiveHub
python3 -m venv .venv
source .venv/bin/activate
python -m pip install "TikTokLive==7.0.1" "Flask>=3.0" "flask-sock>=0.7" "httpx>=0.27" "python-dotenv>=1.0"
```

Mở terminal thứ nhất để chạy backend (không tự kết nối các room đã lưu):

```bash
cd /path/to/Kaynt-LiveHub
source .venv/bin/activate
python3 headless.py --no-connect
```

Mở terminal thứ hai để chạy frontend React độc lập:

```bash
cd /path/to/Kaynt-LiveHub/frontend
cp .env.example .env
npm install
npm run dev -- --host 0.0.0.0
```

Mở `http://localhost:5173`. Vite proxy các request API tới backend `http://127.0.0.1:5000`. Dừng frontend và backend riêng bằng **Ctrl+C** ở từng terminal.

Các lệnh quản lý backend:

```bash
python3 headless.py                               # chạy backend và tự kết nối phòng đã lưu
python3 headless.py --room fm.psycho,eclipse.fm2  # thêm phòng (lưu vào data/settings.json)
python3 headless.py --list                        # xem phòng đã lưu
python3 headless.py --remove fm.spacex            # xoá phòng
python3 headless.py --port 8080 --host 127.0.0.1  # đổi cổng / chỉ cho máy này truy cập
```

Backend headless không cần cửa sổ điều khiển; dừng bằng **Ctrl+C**.
Mỗi 5 phút in tình trạng các phòng ra màn hình (`--status-every 60` để đổi, `0` để tắt).
sessionid / API key / mật khẩu lấy từ `.env` và `data/settings.json` như bản Windows (có thể copy nguyên `data/settings.json` từ máy Windows sang).
Mở cho máy khác vào (`HOST=0.0.0.0`) thì **phải đặt `ACCESS_PASSWORD`** trong `.env`; người dùng sẽ thấy trang đăng nhập Kaynt LiveHub thay cho hộp thoại Basic Auth của trình duyệt. Đặt thêm `SECRET_KEY` ổn định để giữ phiên qua lần khởi động lại; đặt `SESSION_COOKIE_SECURE=true` khi chạy sau HTTPS.

**Chạy nền, tự bật khi khởi động máy** (systemd): sửa `User` và đường dẫn trong `livehub.service`, rồi

```bash
sudo cp livehub.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now livehub
journalctl -u livehub -f                  # xem log
```

### Đưa lên VPS bằng Nginx

Build frontend rồi chép nội dung `frontend/dist/` vào `/var/www/live-hub`. Cấu hình mẫu [`nginx.conf`](./nginx.conf) phục vụ frontend từ thư mục đó (các route React như `/login` trả về `index.html`) và chuyển `/api/`, `/video/`, `/ws/` về Flask trên cổng `5000`.

1. Build và chép frontend:

   ```bash
   npm --prefix frontend run build
   sudo mkdir -p /var/www/live-hub
   sudo cp -r frontend/dist/. /var/www/live-hub/
   ```

   Trên Windows hoặc Linux, cài Python 3, Node.js/npm và OpenSSH; cấu hình alias `kaynt-server-01` trong SSH config của máy đang chạy script, rồi chạy `python deploy.py` từ thư mục dự án. Script build frontend, đóng gói `frontend/dist/`, tải lên qua `scp` và giải nén vào `/var/www/live-hub`; có thể cần xác thực SSH và nhập mật khẩu `sudo`.

2. Trong `.env`, đặt `HOST=127.0.0.1`, `PORT=5000`, `ACCESS_PASSWORD` thành mật khẩu mạnh và `SECRET_KEY` thành giá trị riêng, ổn định. Không cần đặt `FRONTEND_URL` hoặc `FRONTEND_ORIGINS` khi Nginx phục vụ build và proxy API cùng domain. Không mở cổng `5000` ra Internet.
3. Sao chép cấu hình vào `/etc/nginx/sites-available/live-hub.kaynt.cloud`, bật site, rồi kiểm tra và nạp lại Nginx:

   ```bash
   sudo cp nginx.conf /etc/nginx/sites-available/live-hub.kaynt.cloud
   sudo ln -sfn /etc/nginx/sites-available/live-hub.kaynt.cloud /etc/nginx/sites-enabled/live-hub.kaynt.cloud
   sudo nginx -t
   sudo systemctl reload nginx
   ```

4. Chạy app bằng `python3 headless.py` hoặc service riêng.

5. Cấu hình HTTPS cho domain; sau khi HTTPS hoạt động, đặt `SESSION_COOKIE_SECURE=true` trong `.env` rồi khởi động lại app.

Có thể dùng PM2 thay systemd để quản lý tiến trình. Cài PM2 (`npm install -g pm2`), sau đó từ thư mục dự án:

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install "TikTokLive==7.0.1" "Flask>=3.0" "flask-sock>=0.7" "httpx>=0.27" "python-dotenv>=1.0"
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

PM2 dùng Python tại `.venv/bin/python`; hãy tạo và cài thư viện trong venv trước khi khởi chạy. Chạy lệnh `pm2 startup` theo hướng dẫn mà PM2 in ra để bật app cùng hệ thống. Dùng `pm2 logs kaynt-livehub` để xem log, `pm2 restart kaynt-livehub` để khởi động lại và `pm2 stop kaynt-livehub` để dừng.

## Cấu hình

Cấu hình thường dùng (sessionid, API key, mật khẩu WiFi, danh sách phòng) nhập trong **tab Cài đặt / Phòng** của cửa sổ Kaynt LiveHub. File **`.env`** (mẫu: `.env.example`) vẫn dùng được cho các tuỳ chọn nâng cao bên dưới; ô nào trên giao diện để trống thì lấy từ `.env`.

### Xem qua WiFi (điện thoại / máy khác)

Mặc định `HOST=0.0.0.0`: khi chạy, cửa sổ đen in ra link dạng `http://192.168.x.x:5000`, trên web có nút **📶** để copy link.

1. **Đặt `ACCESS_PASSWORD`** trong `.env`. Khi mở link, tất cả thiết bị (kể cả trình duyệt chạy trên máy chủ) đăng nhập qua trang Kaynt LiveHub.
2. Lần đầu Windows hỏi quyền mạng cho Python → chọn **Private networks**. Nếu lỡ bấm Cancel hoặc máy khác không vào được: bấm **Mở tường lửa cho WiFi** trong cửa sổ Kaynt LiveHub (tự xin quyền Admin, mở cổng cho mạng Private) và đảm bảo WiFi đang để **Private network**.
3. Chỉ muốn dùng trên máy này: đặt `HOST=127.0.0.1`.

Ghi chú: mọi người xem chung một bộ phòng (ai thêm/đóng phòng thì người khác cũng thấy). Mỗi thiết bị xem video = một luồng tải thêm qua máy chạy app. iPhone (Safari) hiện chưa phát được video FLV – bình luận, quà, thống kê vẫn xem bình thường; Android / iPad / máy tính xem được cả video.

### API key Euler Stream (`SIGN_API_KEY`)

TikTokLive cần máy chủ ký Euler Stream để kết nối. Không có key thì dùng gói miễn phí, dễ bị giới hạn khi theo dõi nhiều phòng.
Tạo key tại https://www.eulerstream.com → dán vào `SIGN_API_KEY=` trong `.env` → bấm nút **🔑 API key** trên thanh trên cùng để tải lại (không cần tắt app) → **Kết nối lại** các phòng.

Nếu LiveHub không lấy được room-info trực tiếp từ TikTok, ứng dụng thử lại qua Euler Stream (`/webcast/rooms/{room_id}/room_info`) bằng header `x-api-key` và `SIGN_API_KEY`. Session cookie không được gửi tới Euler. Nếu cả hai nguồn đều lỗi, trang chi tiết room báo lỗi và hiện nút **Ngắt kết nối**; sau đó có thể bấm **Kết nối lại** thủ công.

### Kaynt Data Users (`KAYNT_KEY`)

Đặt `KAYNT_KEY` và `KAYNT_API_URL=https://api.kaynt.cloud` trong `.env` trên máy chạy LiveHub. LiveHub gửi key server-side bằng header `x-api-key`; key không được trả xuống trình duyệt. Nếu API key khóa theo thiết bị, đặt `KAYNT_DEVICE_ID` đúng với thiết bị đã đăng ký.

User mới được lưu một lần vào lịch sử đặc biệt (ID, unique_id, tên, lần đầu thấy); LiveHub tra quốc gia qua `/api/user-basic` và tương thích route cũ `/api/joinwatch/user-basic`. Nút **Check user** gọi `/api/check-user/api-key` (tương thích route cũ `/api/special-user-check/api-key`). Kaynt key cần quyền `user.check_user` cho chức năng check và quyền Join Watch cho tra hồ sơ/quốc gia; nếu thiếu quyền hoặc device ID không khớp, LiveHub hiển thị lỗi từ API. Sau khi đổi `.env`, khởi động lại LiveHub để nạp `KAYNT_KEY`.

Khi block/gỡ block từ cửa sổ có sẵn thông tin user, LiveHub gửi trực tiếp numeric ID đó. Chỉ khi nhập `unique_id` thủ công, LiveHub mới tra numeric ID qua Euler Stream (`/webcast/anchors/{unique_id}/user_id`); nếu thao tác block với unique_id vừa tra bị lỗi, giao diện hỏi trước khi tra lại ID và thử lại.

### sessionid – xem live giới hạn độ tuổi

1. Mở Chrome đã đăng nhập tiktok.com → F12 → **Application → Cookies → https://www.tiktok.com**.
2. Copy `sessionid` → `TIKTOK_SESSIONID`, `tt-target-idc` → `TIKTOK_TARGET_IDC`.
3. Bấm nút **sessionid** trên thanh trên cùng để tải lại cấu hình (không cần tắt app), rồi **Kết nối lại** phòng cần xem.

`TIKTOK_SESSION_MODE`: `auto` (mặc định – chỉ dùng khi phòng bị giới hạn độ tuổi), `always`, `off`. Phòng đang dùng sessionid có biểu tượng 🔐 trên tab.

TikTokLive chỉ kết nối phiên live và nhận sự kiện; nó không được cấu hình với session ID. Khi cần, LiveHub gửi cookie trong request HTTP riêng tới TikTok để lấy room-info và link phát. Cookie không được gửi tới máy chủ ký Euler Stream. Session ID cho quyền truy cập tài khoản: chỉ dùng nếu bạn chấp nhận rủi ro này, không commit `.env`, và đặt `ACCESS_PASSWORD` khi mở app qua WiFi.

### Biến khác

| Biến | Ý nghĩa |
|---|---|
| `PORT` / `HOST` | Cổng / địa chỉ API (mặc định `5000` / `0.0.0.0` = mở cho WiFi). |
| `FRONTEND_URL` | Tuỳ chọn: origin React frontend nếu backend cần chuyển hướng sang frontend host riêng. Không cần khi Nginx phục vụ build cùng origin. |
| `FRONTEND_ORIGINS` | Tuỳ chọn: danh sách origin được gọi API trực tiếp, phân tách bằng dấu phẩy; không cần khi frontend và API cùng origin hoặc dùng Vite proxy. |
| `TIKTOK_PROXY` | Proxy đi ra cho kết nối HTTP/WebSocket TikTok, tải video và yêu cầu quản trị; hỗ trợ `http://`, `https://`, `socks5://`. Để trống để kết nối trực tiếp. |
| `SECRET_KEY` | Khoá bí mật ký cookie đăng nhập; tạo bằng `python -c "import secrets; print(secrets.token_hex(32))"` và giữ kín, ổn định trên VPS. |
| `SESSION_COOKIE_SECURE` | Đặt `true` nếu truy cập qua HTTPS để cookie chỉ được gửi trên kết nối bảo mật. |
| `MAX_ROOMS` | Số phòng tối đa theo dõi cùng lúc (mặc định `12`). |

## Cấu trúc

```
app.py            Flask: REST API, SSE /api/events, proxy video /video/<q>.flv
live_manager.py   Chạy TikTokLiveClient trong asyncio loop riêng, gom sự kiện + thống kê
frontend/         React + Vite frontend độc lập
templates/        login.html
static/           login.css
```

API:
- `GET /api/state` – tất cả phòng · `GET /api/events` – SSE, mỗi tin có `room`
- `POST /api/rooms {unique_id, auto_reconnect}` – thêm phòng · `DELETE /api/rooms/<uid>` – đóng phòng
- `POST /api/rooms/<uid>/reconnect` · `/disconnect` · `POST /api/start_all` · `POST /api/stop_all`
- `GET /video/<uid>/<quality>.flv` – proxy video · `WS /ws/video/<uid>/<quality>` – video qua WebSocket

### Thử nghiệm kết nối trực tiếp TikTok LIVE

Probe dùng `TikTokLiveClient`, đặt session ID và IDC từ `test.env`, rồi chờ
`ConnectEvent`. Không gửi comment hay thực hiện hành động khác trong phòng.
`test.env` được Git bỏ qua; không chia sẻ hoặc commit cookie. Có thể đặt `TIKTOK_PROXY` trong file này để probe kết nối cũng đi qua proxy.

```bat
.venv\Scripts\python.exe tests\test_tiktok_direct_connection_probe.py
```

Để WebSocket đã đăng nhập hoạt động, script cho phép TikTokLive gửi sessionID
tới `api.eulerstream.com` để ký. Không gửi comment hay thực hiện hành động khác.

Chạy unit test (không gửi request):

```bat
.venv\Scripts\python.exe -m unittest discover -s tests
```

Probe gửi bình luận thủ công (riêng biệt với probe kết nối) vẫn có các chế độ
direct và Euler. Chỉ khi chủ live chủ động muốn gửi comment thử, chạy một trong
hai lệnh sau:

```bat
.venv\Scripts\python.exe tests\live_comment_probe.py --mode direct --send
.venv\Scripts\python.exe tests\live_comment_probe.py --mode euler --send
```

`direct` kết nối live qua TikTokLive, xác nhận room ID, đợi 2 giây rồi POST
trực tiếp tới TikTok bằng cookie `sessionid` và `tt-target-idc`; phần gửi comment không
đi qua Euler. Quá trình kết nối TikTokLive có thể cần sign server cho websocket.
`euler` dùng route TikTokLive/Euler để so sánh và yêu cầu đặt
`ALLOW_EULER_SESSION=I_UNDERSTAND` cùng API key. HTTP 200 với response rỗng
không xác nhận comment đã xuất hiện trên live.

## Lưu ý

- Khi triển khai VPS, đặt `HOST=127.0.0.1` nếu dùng Nginx/Caddy làm reverse proxy, cấu hình HTTPS ở reverse proxy, đặt `SESSION_COOKIE_SECURE=true`, và đặt `ACCESS_PASSWORD` cùng `SECRET_KEY` mạnh trong `.env`. Không mở trực tiếp cổng Flask ra Internet nếu không cần.
- Proxy TikTok có thể khai báo trong `.env` bằng `TIKTOK_PROXY`; mọi kết nối mới sẽ dùng proxy này cho HTTP, WebSocket và luồng video. Ví dụ có xác thực: `http://user:password@host:port` (mã hoá ký tự đặc biệt trong username/password theo URL).

- Mỗi ô video trong lưới là một luồng tải riêng từ CDN → nhiều phòng thì tốn mạng. Để chất lượng lưới ở **Thấp**, hoặc tắt "Phát video trong lưới" (vẫn nhận bình luận/quà/thống kê bình thường). Khi mở tab một phòng, video trong lưới tự tắt.
- Tất cả phòng dùng chung máy chủ ký Euler Stream (miễn phí có giới hạn): thêm nhiều phòng cùng lúc có thể bị rate-limit → đặt `SIGN_API_KEY`.
- Video dùng H.264 → cần Chrome/Edge/Firefox bản thường (có codec).
