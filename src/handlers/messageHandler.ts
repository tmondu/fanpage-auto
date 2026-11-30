import { config } from "../config";
import { askJapaneseTutor } from "../ai";
import { sendTextMessage, sendTyping } from "../services/messengerService";
import { getExamSolution } from "../services/solutionService";

export interface WebhookMessagingEvent {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
  };
  postback?: {
    title?: string;
    payload?: string;
  };
}

// Lưu thời gian gọi gần nhất của từng PSID để chống spam (cooldown)
const userCooldowns = new Map<string, number>();

function getHelpMessage(): string {
  return (
    `🌸 Konnichiwa! Mình là ${config.botName}.\n\n` +
    `📖 BẠN CÓ THỂ SỬ DỤNG CÁC LỆNH SAU:\n` +
    `• /dapan [khoảng câu hoặc buổi]: Tra đáp án (VD: /dapan 1-50, /dapan n5 de 1 1-50, /dapan b1)\n` +
    `• /hoi [nội dung]: Giải đáp mọi thắc mắc tiếng Nhật\n` +
    `• /kanji [chữ hán/từ]: Tra cứu Hán Việt, On/Kun, cách nhớ & ví dụ\n` +
    `• /nguphap [mẫu]: Giải thích ngữ pháp N5 - N1, cấu trúc, ví dụ\n` +
    `• /dich [câu]: Dịch Nhật - Việt / Việt - Nhật, sửa lỗi hành văn\n` +
    `• /help: Xem danh sách lệnh hỗ trợ\n\n` +
    (config.autoReplyAllInbox
      ? `💡 Hoặc bạn cứ nhắn câu hỏi trực tiếp vào đây, mình sẽ tự động trả lời nhé!`
      : `💡 Ví dụ: /dapan 1-50 hoặc /nguphap phân biệt ~てたまらない và ~てならない`)
  );
}

/**
 * Xử lý sự kiện messaging từ Meta Messenger Webhook
 */
export async function handleMessagingEvent(event: WebhookMessagingEvent): Promise<void> {
  try {
    // 1. Lọc bỏ tin nhắn echo do chính Fanpage/Bot gửi ra
    if (event.message?.is_echo) {
      return;
    }

    const psid = event.sender?.id;
    if (!psid) {
      return;
    }

    // Lấy nội dung text từ tin nhắn hoặc postback payload
    const rawText = (event.message?.text || event.postback?.payload || "").trim();
    if (rawText.length === 0) {
      return;
    }

    // 2. Phân tích tiền tố lệnh (/hoi, /kanji, /dich, /nguphap, /dapan, /help)
    const lowerRaw = rawText.toLowerCase();
    let matchedPrefix = "";
    let cleanQuery = rawText;

    for (const prefix of config.prefixes) {
      if (lowerRaw === prefix || lowerRaw.startsWith(prefix + " ") || lowerRaw.startsWith(prefix + "\n")) {
        matchedPrefix = prefix;
        cleanQuery = rawText.slice(prefix.length).trim();
        break;
      }
    }

    // Luôn nhận diện /dapan hoặc /da ngay cả khi BOT_PREFIXES trong .env thiếu
    if (!matchedPrefix) {
      if (
        lowerRaw === "/dapan" ||
        lowerRaw.startsWith("/dapan ") ||
        lowerRaw === "/da" ||
        lowerRaw.startsWith("/da ")
      ) {
        matchedPrefix = "/dapan";
        cleanQuery = rawText.replace(/^\/(?:dapan|da)\b/i, "").trim();
      }
    }

    // Nếu không có lệnh và tắt tự động trả lời Inbox -> bỏ qua
    if (!matchedPrefix && !config.autoReplyAllInbox) {
      return;
    }

    // 3. Lệnh /help
    if (matchedPrefix === "/help" || cleanQuery.toLowerCase() === "help") {
      await sendTyping(psid, true);
      await sendTextMessage(psid, getHelpMessage());
      return;
    }

    // 4. Xử lý các câu cảm ơn / xã giao ngắn (không gọi AI để tiết kiệm & tự nhiên)
    const casualKeywords = [
      "cảm ơn", "cam on", "thanks", "thank", "arigatou", "arigato",
      "xịn quá", "xin qua", "xịn", "hay quá", "hay qua", "tuyệt", "tuyệt vời",
      "dạ", "da", "ok", "oke", "=)", "=))", "=)))", "haha", "hihi", "hehe",
    ];
    const lowerClean = cleanQuery.toLowerCase();
    const isCasual = casualKeywords.some(
      (w) => lowerClean === w || lowerClean.startsWith(w + " ")
    );
    if (isCasual && cleanQuery.length < 25 && !matchedPrefix) {
      await sendTextMessage(psid, "Dạ không có gì ạ! Bạn cần hỗ trợ gì tiếng Nhật cứ nhắn mình nhé.");
      return;
    }

    // 5. Cơ chế Cooldown theo PSID chống spam
    const now = Date.now();
    const lastRequest = userCooldowns.get(psid) || 0;
    if (now - lastRequest < config.cooldownMs) {
      console.log(`⏱️  [Cooldown] PSID ${psid} gửi tin nhắn quá nhanh, bỏ qua.`);
      return;
    }
    userCooldowns.set(psid, now);

    console.log(`📩 [Inbox] PSID: ${psid} | Nội dung: "${rawText}"`);

    // 6. Bật hiệu ứng "Đang soạn tin..." (typing_on)
    await sendTyping(psid, true);

    // 7. Xử lý lệnh tra đáp án /dapan hoặc câu chứa từ khóa "đáp án"
    const isSolutionQuery =
      matchedPrefix === "/dapan" ||
      lowerClean.includes("đáp án") ||
      lowerClean.includes("dap an");

    if (isSolutionQuery) {
      const solutionReply = await getExamSolution(cleanQuery);
      await sendTextMessage(psid, solutionReply);
      return;
    }

    // Nếu gõ lệnh (/hoi, /kanji,...) nhưng chưa kèm nội dung
    if (cleanQuery.length === 0) {
      await sendTextMessage(
        psid,
        `Chào bạn! Bạn cần ${config.botName} giải đáp thắc mắc gì về tiếng Nhật nào? Hãy nhắn câu hỏi kèm theo nhé! (Gõ /help để xem hướng dẫn)`
      );
      return;
    }

    // 8. Tinh chỉnh prompt theo từng lệnh chuyên biệt
    let fullPrompt = cleanQuery;
    if (matchedPrefix === "/kanji") {
      fullPrompt = `Giải thích chi tiết chữ Kanji/từ vựng này: "${cleanQuery}". Nêu rõ Âm Hán Việt, Onyomi, Kunyomi, ý nghĩa, các từ ghép thông dụng và câu ví dụ.`;
    } else if (matchedPrefix === "/nguphap") {
      fullPrompt = `Giải thích chi tiết mẫu ngữ pháp này: "${cleanQuery}". Nêu rõ cấp độ JLPT, ý nghĩa, công thức kết hợp, lưu ý phân biệt và 2-3 ví dụ song ngữ.`;
    } else if (matchedPrefix === "/dich") {
      fullPrompt = `Hãy dịch và phân tích câu/đoạn này giữa tiếng Nhật và tiếng Việt: "${cleanQuery}". Nếu có lỗi ngữ pháp hoặc diễn đạt chưa tự nhiên, hãy sửa lại và giải thích lý do.`;
    }

    // 9. Gọi Gemini AI & gửi phản hồi (tự động cắt <= 1900 ký tự)
    const aiResponse = await askJapaneseTutor(fullPrompt);
    await sendTextMessage(psid, aiResponse);
  } catch (error) {
    console.error("❌ [MessageHandler] Lỗi khi xử lý sự kiện Messenger:", error);
  }
}

