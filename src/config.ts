import dotenv from "dotenv";

// Nạp cấu hình từ file .env (trên Railway sẽ tự động đọc từ Environment Variables)
dotenv.config();

export interface BotConfig {
  port: number;
  geminiApiKey: string;
  geminiModel: string;
  fbPageAccessToken: string;
  fbVerifyToken: string;
  fbAppSecret: string;
  fbGraphApiVersion: string;
  botName: string;
  prefixes: string[];
  autoReplyAllInbox: boolean;
  cooldownMs: number;
  simulateTyping: boolean;
  solutionsApiUrl: string;
}

const rawPrefixes = process.env.BOT_PREFIXES || "/hoi,/kanji,/dich,/nguphap,/dapan,/help";
const prefixes = rawPrefixes
  .split(",")
  .map((p) => p.trim().toLowerCase())
  .filter((p) => p.length > 0);

const parsedPort = parseInt(process.env.PORT || "3000", 10);
const parsedCooldown = parseInt(process.env.COOLDOWN_MS || "3000", 10);

export const config: BotConfig = {
  port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000,
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  fbPageAccessToken: process.env.FB_PAGE_ACCESS_TOKEN || "",
  fbVerifyToken: process.env.FB_VERIFY_TOKEN || "",
  fbAppSecret: process.env.FB_APP_SECRET || "",
  fbGraphApiVersion: process.env.FB_GRAPH_API_VERSION || "v21.0",
  botName: process.env.BOT_NAME || "Trợ Giảng Tiếng Nhật PThamSS",
  prefixes: prefixes.length > 0 ? prefixes : ["/hoi", "/kanji", "/dich", "/nguphap", "/dapan", "/help"],
  autoReplyAllInbox: process.env.AUTO_REPLY_ALL_INBOX !== "false",
  cooldownMs: Number.isFinite(parsedCooldown) && parsedCooldown >= 0 ? parsedCooldown : 3000,
  simulateTyping: process.env.SIMULATE_TYPING !== "false",
  solutionsApiUrl: process.env.SOLUTIONS_API_URL || "https://www.pthamnihongo.site/api/solutions",
};

export function validateConfig(): void {
  if (!config.geminiApiKey || config.geminiApiKey === "your_gemini_api_key_here") {
    console.warn("⚠️  [Config] Chưa cấu hình GEMINI_API_KEY. Chức năng giải đáp AI sẽ không hoạt động.");
  }
  if (!config.fbPageAccessToken || config.fbPageAccessToken === "your_page_access_token_here") {
    console.warn("⚠️  [Config] Chưa cấu hình FB_PAGE_ACCESS_TOKEN. Bot sẽ không gửi được tin nhắn qua Messenger.");
  }
  if (!config.fbVerifyToken) {
    console.warn("⚠️  [Config] Chưa cấu hình FB_VERIFY_TOKEN. Meta Webhook verification (GET /webhook) sẽ thất bại.");
  }
  if (!config.fbAppSecret || config.fbAppSecret === "your_app_secret_here") {
    console.warn("⚠️  [Config] Chưa cấu hình FB_APP_SECRET. Chữ ký X-Hub-Signature-256 sẽ không được xác thực (chỉ nên bỏ qua khi test local).");
  }
}

