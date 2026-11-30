# Kế Hoạch Xây Dựng Facebook Fanpage Bot (`fanpage-auto`)

Chuyển đổi mô hình trợ giảng tiếng Nhật AI (từ dự án `zalo-bot`) sang **Facebook Fanpage** sử dụng **Meta Messenger Platform API**, tối ưu để deploy 24/7 trên **Railway**.

---

## 1. Tổng Quan Kiến Trúc

Khác với `zalo-bot` (dùng `zca-js` kết nối WebSocket qua nick cá nhân và lưu `session.json`), `fanpage-auto` chạy theo mô hình **Stateless Webhook Server**:

```text
Người dùng nhắn tin / comment trên Fanpage
        │
        ▼ (HTTPS POST)
Meta Graph API / Webhooks
        │
        ▼ (https://<app>.up.railway.app/webhook)
Express Server (Railway)
   ├── Xác thực chữ ký X-Hub-Signature-256 (APP_SECRET)
   ├── Trả về HTTP 200 OK ngay lập tức (tránh Meta timeout/retry)
   └── Xử lý bất đồng bộ:
        ├── Lệnh (/dapan, /kanji, /nguphap, /dich, /hoi, /help)
        ├── Hoặc trả lời tự nhiên qua Gemini AI (nếu là Inbox 1-1)
        ├── Bật hiệu ứng "Đang soạn tin" (typing_on)
        └── Cắt nhỏ tin nhắn (<= 2000 ký tự) & gửi qua Messenger Send API
```

### Lợi ích khi chuyển sang mô hình này + Railway
- **An toàn tuyệt đối**: Dùng API chính thức của Meta, không lo khóa tài khoản.
- **Không cần quản lý phiên**: Dùng `PAGE_ACCESS_TOKEN` qua biến môi trường, không cần quét QR hay lưu `session.json`.
- **Deploy 1-click lên Railway**: Có sẵn HTTPS domain (`*.up.railway.app`) để Meta gọi Webhook mà không cần cấu hình Nginx, SSL hay Cloudflare Tunnel.

---

## 2. Cấu Trúc Thư Mục Đề Xuất

```text
fanpage-auto/
├── src/
│   ├── index.ts                      # Express server, endpoint GET/POST /webhook, healthcheck GET /
│   ├── config.ts                     # Đọc & validate biến môi trường (.env / Railway Variables)
│   ├── ai.ts                         # Tái sử dụng từ zalo-bot (chỉnh prompt cho Messenger <= 2000 ký tự)
│   ├── services/
│   │   ├── messengerService.ts       # Gọi Meta Graph API: sendTextMessage, sendTyping, splitMessage
│   │   └── solutionService.ts        # Tái sử dụng từ zalo-bot (nếu giữ tính năng tra đáp án /dapan)
│   └── handlers/
│       ├── messageHandler.ts         # Xử lý tin nhắn Inbox (cooldown, parse lệnh, gọi AI)
│       └── commentHandler.ts         # (Tùy chọn) Tự động trả lời comment / inbox khi user comment bài viết
├── .env.example                      # Mẫu biến môi trường
├── .gitignore                        # node_modules, dist, .env
├── package.json                      # express, @google/genai, dotenv, typescript, ts-node
├── tsconfig.json                     # Cấu hình TypeScript (outDir: dist, rootDir: src)
└── PLAN.md                           # Tài liệu kế hoạch này
```

---

## 3. Kế Hoạch Triển Khai Chi Tiết

### Giai đoạn 1: Chuẩn bị trên Meta for Developers
1. Tạo App mới tại [developers.facebook.com](https://developers.facebook.com/) (chọn loại **Business** hoặc **Other -> Business**).
2. Thêm sản phẩm **Messenger** vào App.
3. Liên kết **Fanpage** cần chạy bot và tạo **Page Access Token** (lưu lại token này).
4. Lấy **App Secret** trong mục *App Settings -> Basic* (dùng để verify webhook payload).
5. Tự đặt một chuỗi **Verify Token** bất kỳ (ví dụ: `pthamss_fb_verify_2026`).

### Giai đoạn 2: Xây dựng Source Code (`fanpage-auto`)
1. **Khởi tạo dự án Node.js + TypeScript**:
   - Dependencies: `express`, `@google/genai`, `dotenv`.
   - DevDependencies: `typescript`, `ts-node`, `@types/node`, `@types/express`.
   - Scripts trong `package.json`: `"dev"`, `"build": "tsc"`, `"start": "node dist/index.js"`.
2. **Xây dựng Express Webhook Server (`src/index.ts`)**:
   - `GET /`: Healthcheck trả về `200 OK` cho Railway.
   - `GET /webhook`: Xác minh `hub.mode === "subscribe"` và `hub.verify_token === config.verifyToken`, trả về `hub.challenge`.
   - `POST /webhook`:
     - Verify header `x-hub-signature-256` bằng `APP_SECRET` (dùng `express.json({ verify: ... })` để lấy raw body).
     - Trả về `200 OK` ngay trước khi xử lý AI (Meta yêu cầu phản hồi trong < 20s, nếu chậm Meta sẽ gửi lặp lại event).
     - Lọc bỏ `message.is_echo` để tránh bot tự trả lời chính mình.
3. **Xây dựng Messenger Service (`src/services/messengerService.ts`)**:
   - Dùng `fetch` (có sẵn từ Node 18+) gọi `https://graph.facebook.com/v21.0/me/messages`.
   - Hàm `sendTyping(psid, true/false)`: Gửi `sender_action: "typing_on"`.
   - Hàm `splitMessage(text, 1900)`: Cắt văn bản theo dòng/đoạn để không vượt quá giới hạn **2.000 ký tự** của Messenger.
   - Hàm `sendTextMessage(psid, text)`: Gửi lần lượt từng đoạn tin nhắn.
4. **Chuyển đổi AI & Message Handler**:
   - Port `src/ai.ts` và `src/services/solutionService.ts` từ `zalo-bot`.
   - Cập nhật System Prompt trong `ai.ts`: thay ngữ cảnh "nhóm chat Zalo" thành "tin nhắn Fanpage", giữ nguyên quy tắc ngắn gọn, có chữ Nhật gốc (Kanji/Kana + romaji + nghĩa).
   - Trong `messageHandler.ts`:
     - Hỗ trợ đầy đủ các lệnh (`/dapan`, `/kanji`, `/nguphap`, `/dich`, `/hoi`, `/help`).
     - Thêm tùy chọn `AUTO_REPLY_ALL_INBOX=true` để trong Inbox 1-1, học viên nhắn tự nhiên không cần gõ `/hoi` bot vẫn trả lời.
     - Giữ cơ chế `cooldownMs` theo `sender.id` (PSID) để tránh spam gọi Gemini liên tục.

### Giai đoạn 3: Deploy lên Railway & Kết nối Webhook
1. Push mã nguồn `fanpage-auto` lên GitHub (nhớ `.gitignore` kỹ `.env`, `node_modules`, `dist`).
2. Trên **Railway**:
   - Tạo Project mới -> **Deploy from GitHub repo**.
   - Vào tab **Variables** và khai báo các biến môi trường:
     ```env
     PORT=3000
     GEMINI_API_KEY=AIzaSy...
     GEMINI_MODEL=gemini-2.5-flash
     FB_PAGE_ACCESS_TOKEN=EAAG...
     FB_VERIFY_TOKEN=pthamss_fb_verify_2026
     FB_APP_SECRET=...
     COOLDOWN_MS=3000
     AUTO_REPLY_ALL_INBOX=true
     BOT_NAME=Trợ Giảng Tiếng Nhật PThamSS
     ```
   - Trong phần **Settings -> Networking**: bấm **Generate Domain** để lấy link `https://<ten-app>.up.railway.app`.
3. Quay lại **Meta for Developers -> Messenger -> Webhooks**:
   - Callback URL: `https://<ten-app>.up.railway.app/webhook`
   - Verify Token: khớp với `FB_VERIFY_TOKEN`.
   - Nhấn **Verify and Save**, sau đó bấm **Subscribe** cho Fanpage với các trường: `messages`, `messaging_postbacks` (và `feed` nếu làm tính năng rep comment).

### Giai đoạn 4: Kiểm thử & Xin duyệt Live (App Review)
1. **Test ở chế độ Development**:
   - Dùng tài khoản Facebook là Admin/Tester của App nhắn tin vào Fanpage -> Kiểm tra log trên Railway và phản hồi trên Messenger.
2. **Đưa ra cho mọi học viên dùng (App Review)**:
   - Chuyển App từ *Development* sang **Live**.
   - Gửi yêu cầu **App Review** cho quyền `pages_messaging` (kèm video ngắn quay cảnh người dùng nhắn tin vào Page và bot trả lời tự động).
   - Sau khi Meta duyệt (thường 2–5 ngày làm việc), tất cả người dùng Facebook đều có thể nhắn tin và sử dụng bot.

---

## 4. Tính Năng Có Thể Mở Rộng Về Sau
- **Tự động trả lời Comment bài viết (`feed` webhook)**: Khi có người comment dưới bài đăng (ví dụ: *"xin tài liệu"*, *"tư vấn"*), bot tự reply comment và chủ động nhắn tin riêng (Private Reply) cho người đó.
- **Lưu ngữ cảnh hội thoại ngắn hạn**: Lưu 3–5 tin nhắn gần nhất theo `PSID` trong RAM (hoặc Redis trên Railway) để học viên hỏi tiếp câu sau mà bot vẫn hiểu ngữ cảnh.
- **Persistent Menu & Quick Replies**: Thêm nút bấm nhanh trên Messenger (*Tra Kanji*, *Giải thích ngữ pháp*, *Tra đáp án*) để học viên bấm trực tiếp thay vì nhớ cú pháp lệnh.

