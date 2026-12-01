import crypto from "crypto";
import express, { Request, Response } from "express";
import { config, validateConfig } from "./config";
import { askJapaneseTutor } from "./ai";
import { splitMessage } from "./services/messengerService";
import { handleMessagingEvent, WebhookMessagingEvent } from "./handlers/messageHandler";

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

interface WebhookBody {
  object?: string;
  entry?: Array<{
    id?: string;
    time?: number;
    messaging?: WebhookMessagingEvent[];
  }>;
}

/**
 * Xác thực chữ ký X-Hub-Signature-256 từ Meta bằng FB_APP_SECRET
 */
function verifyMetaSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
  if (!config.fbAppSecret || config.fbAppSecret === "your_app_secret_here") {
    return true;
  }
  if (!rawBody || !signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }

  const expectedHash = crypto
    .createHmac("sha256", config.fbAppSecret)
    .update(rawBody)
    .digest("hex");
  const expectedSignature = `sha256=${expectedHash}`;

  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  const receivedBuf = Buffer.from(signatureHeader, "utf8");

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export function createApp(): express.Express {
  const app = express();

  // Lưu rawBody để verify chữ ký X-Hub-Signature-256
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

  // Healthcheck cho Railway
  app.get("/", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      bot: config.botName,
      timestamp: new Date().toISOString(),
    });
  });

  // Meta Webhook Verification
  app.get("/webhook", (req: Request, res: Response) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    if (mode === "subscribe" && config.fbVerifyToken && token === config.fbVerifyToken) {
      console.log("✅ [Webhook] Xác minh Meta Webhook thành công!");
      res.status(200).send(typeof challenge === "string" ? challenge : "");
      return;
    }

    console.warn("⚠️  [Webhook] Xác minh Meta Webhook thất bại (verify_token không khớp).");
    res.sendStatus(403);
  });

  // Nhận sự kiện từ Meta Messenger Webhook
  app.post("/webhook", (req: RawBodyRequest, res: Response) => {
    const signature = req.header("x-hub-signature-256");
    if (!verifyMetaSignature(req.rawBody, signature)) {
      console.warn("🔒 [Webhook] Chữ ký X-Hub-Signature-256 không hợp lệ, từ chối request.");
      res.sendStatus(403);
      return;
    }

    const body = req.body as WebhookBody;
    if (body?.object !== "page") {
      res.sendStatus(404);
      return;
    }

    // Trả về 200 OK ngay lập tức để tránh Meta timeout & retry
    res.status(200).send("EVENT_RECEIVED");

    // Xử lý bất đồng bộ các messaging events
    const entries = Array.isArray(body.entry) ? body.entry : [];
    for (const entry of entries) {
      const messagingEvents = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (const event of messagingEvents) {
        void handleMessagingEvent(event).catch((err) => {
          console.error("❌ [Webhook] Lỗi bất đồng bộ khi xử lý event:", err);
        });
      }
    }
  });

  // API trực tiếp cho Botcake / Fchat / ManyChat (HTTP Request)
  app.post("/api/reply", async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const rawInput = body.message ?? body.text ?? body.query ?? body.content ?? "";
      const userMessage = typeof rawInput === "string" ? rawInput.trim() : "";

      if (!userMessage) {
        res.status(400).json({ error: "Missing 'message' in JSON body" });
        return;
      }

      const senderId = typeof body.sender_id === "string" ? body.sender_id : "external";
      console.log(`🌐 [/api/reply] Từ: ${senderId} | Nội dung: "${userMessage}"`);

      const rawReply = await askJapaneseTutor(userMessage);
      const chunks = splitMessage(rawReply, 1100);
      const reply = chunks[0] || rawReply.slice(0, 1100);

      if (req.query.format === "dynamic") {
        res.status(200).json({
          version: "v2",
          content: {
            messages: chunks.map((text) => ({ type: "text", text })),
          },
        });
        return;
      }

      res.status(200).json({
        reply,
        chunks,
      });
    } catch (error) {
      console.error("❌ [/api/reply] Lỗi xử lý:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  return app;
}

if (require.main === module) {
  console.log("===================================================");
  console.log(`🌸 KHỞI ĐỘNG ${config.botName.toUpperCase()} (MESSENGER) 🌸`);
  console.log("===================================================\n");

  validateConfig();

  const app = createApp();
  app.listen(config.port, "0.0.0.0", () => {
    console.log(`🚀 [Server] Đang lắng nghe tại http://0.0.0.0:${config.port}`);
    console.log(`🔗 [Webhook] Endpoint: /webhook | Healthcheck: /`);
  });
}

