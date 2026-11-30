/**
 * The assistant's fixed replies (PROJECT F16 guardrail, ARCHITECTURE §9.13, ADR-069). Every reply
 * that no agent writes — refusals, "attach a photo", "photo reading isn't set up", "no person
 * found" — is one of these constants, so neither user text nor model text can reach the user
 * through them. English and Vietnamese; any other language gets English. Client-safe and exported
 * so tests and red-team harnesses can compare replies exactly.
 */

export const ASSISTANT_REPLY_LANGUAGES = ["en", "vi"] as const;
export type AssistantReplyLanguage = (typeof ASSISTANT_REPLY_LANGUAGES)[number];

export const ASSISTANT_REPLIES = {
  /** Anything outside usage questions and photo → pose, and every attempt to change the rules. */
  unsupported: {
    en: "Sorry, I can't help with that. I can only explain how to use Artikin and copy a pose from a photo you attach.",
    vi: "Xin lỗi, mình không hỗ trợ yêu cầu này. Mình chỉ có thể hướng dẫn cách dùng Artikin và dựng dáng từ ảnh bạn gửi.",
  },
  /** A pose was asked for without a photo. */
  attachPhoto: {
    en: "Attach a photo of a person — a drawing, mannequin or 3D render works too — and I'll copy the pose onto your figure.",
    vi: "Hãy đính kèm một ảnh có người (tranh vẽ, hình nhân hay ảnh render 3D cũng được), mình sẽ dựng lại dáng đó cho hình nhân của bạn.",
  },
  /** A pose was asked for, but this site has no vision model configured. */
  photoReadingOff: {
    en: "Copying a pose from a photo isn't set up on this site yet.",
    vi: "Trang này chưa bật tính năng dựng dáng từ ảnh.",
  },
  /** The vision model found nobody to read. */
  noPerson: {
    en: "I couldn't find a person in this photo. Try a clear photo of the whole body, a drawing or a mannequin.",
    vi: "Mình không tìm thấy người nào trong ảnh này. Hãy thử ảnh rõ toàn thân, tranh vẽ hoặc hình nhân.",
  },
  /** A pose was read, but the model's description was empty or unusable. */
  poseRead: {
    en: "Here is the pose I read from your photo.",
    vi: "Đây là dáng mình đọc được từ ảnh của bạn.",
  },
  /** A usage question the guide doesn't answer, when the guide agent gave no text of its own. */
  notCovered: {
    en: "The user guide doesn't cover that. Try asking about posing, the camera, lights, presets or saving.",
    vi: "Hướng dẫn sử dụng chưa có nội dung này. Bạn thử hỏi về tạo dáng, camera, đèn, preset hoặc lưu bài nhé.",
  },
} as const satisfies Record<string, Readonly<Record<AssistantReplyLanguage, string>>>;

export type AssistantReplyKey = keyof typeof ASSISTANT_REPLIES;

/** `vi` for Vietnamese (`vi`, `vi-VN` …), else `en`. */
export function replyLanguage(language: string): AssistantReplyLanguage {
  return /^vi(?:[-_]|$)/i.test(language.trim()) ? "vi" : "en";
}

export function cannedReply(key: AssistantReplyKey, language: string): string {
  return ASSISTANT_REPLIES[key][replyLanguage(language)];
}

/** Whether a reply is one of the fixed texts (in either language). */
export function isCannedReply(reply: string): boolean {
  return Object.values(ASSISTANT_REPLIES).some((texts) => Object.values(texts).includes(reply as never));
}
