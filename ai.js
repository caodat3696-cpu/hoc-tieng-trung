/* Gia sư AI — gọi Claude API trực tiếp từ trình duyệt bằng khóa API của chính người học.
 * Khóa chỉ lưu trong localStorage của máy này và chỉ được gửi tới api.anthropic.com. */
window.AI = (function () {
  "use strict";
  const KEY = "hz.ai";
  const MODELS = {
    "claude-opus-5-5": "Claude Opus 5.5 — thông minh nhất (mặc định)",
    "claude-haiku-5-5": "Claude Haiku 5.5 — rẻ hơn ~40 lần, nhanh"
  };
  const cfg = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const setCfg = c => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {} };
  let SDK = null;

  async function client() {
    const c = cfg();
    if (!c.key) throw new Error("Chưa có khóa API. Vào mục 💡 Cách học → Gia sư AI để dán khóa.");
    if (!SDK) SDK = (await import("./vendor/anthropic.mjs")).default;
    return new SDK({ apiKey: c.key, dangerouslyAllowBrowser: true, maxRetries: 1 });
  }

  function friendly(e) {
    const s = e && e.status, msg = String((e && e.message) || e);
    if (s === 401) return "Khóa API không đúng hoặc đã bị xóa. Kiểm tra lại trong Cài đặt.";
    if (s === 403) return "Khóa API không có quyền dùng mô hình này.";
    if (s === 429) return "Gửi quá nhanh hoặc đã chạm hạn mức chi tiêu. Đợi một chút rồi thử lại.";
    if (s === 400 && /credit|balance|billing/i.test(msg)) return "Tài khoản API hết tiền. Nạp thêm tại console.anthropic.com → Billing.";
    if (s >= 500) return "Máy chủ AI đang bận, thử lại sau ít phút.";
    if (/fetch|network|Connection/i.test(msg)) return "Không kết nối được tới máy chủ AI. Kiểm tra mạng.";
    return msg.slice(0, 200);
  }

  /* Một lượt hỏi, trả về JSON đúng theo schema. */
  async function ask({ system, messages, schema, effort }) {
    const c = await client();
    const model = cfg().model || "claude-opus-5-5";
    const params = {
      model, max_tokens: 16000, system, messages,
      output_config: { effort: effort || "low", format: { type: "json_schema", schema } }
    };
    let res;
    try {
      res = model.startsWith("claude-opus")
        // Nếu bị bộ lọc an toàn từ chối nhầm, máy chủ tự chạy lại bằng mô hình dự phòng
        ? await c.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
        : await c.messages.create(params);
    } catch (e) { throw new Error(friendly(e)); }
    if (res.stop_reason === "refusal") throw new Error("Gia sư không trả lời được câu này. Thử hỏi cách khác nhé.");
    const text = res.content.filter(b => b.type === "text").map(b => b.text).join("");
    try { return JSON.parse(text); } catch (e) { throw new Error("Câu trả lời bị lỗi định dạng, thử lại nhé."); }
  }

  const str = { type: "string" };
  const obj = (props) => ({ type: "object", properties: props, required: Object.keys(props), additionalProperties: false });
  const CHAT = obj({ correction: str, zh: str, pinyin: str, vi: str, en: str, tip: str });
  const STORY = obj({ title: str, story: str, words: { type: "array", items: obj({ h: str, p: str, vi: str }) } });
  const PRON = obj({ tip: str });

  function system(lesson, known) {
    return `Bạn là 熊猫老师 (Thầy Gấu Trúc), gia sư tiếng Trung vui tính cho người Việt Nam đi làm, học từ số 0 đến HSK3.
Người học đang ở Bài ${lesson.id}: ${lesson.title} (${lesson.zh}). Mục tiêu bài: ${lesson.goal}
Từ vựng bài này: ${lesson.words.map(w => `${w[0]} (${w[1]}: ${w[3]})`).join("; ")}.
Một số từ đã học ở các bài trước: ${known}.
Ngữ pháp bài này: ${lesson.grammar.map(g => g.t + " " + g.f).join("; ")}.

Cách dạy:
- Nói tiếng Trung thật đơn giản: tối đa 2 câu ngắn mỗi lượt, gần như chỉ dùng từ đã học, ưu tiên từ và ngữ pháp của bài này.
- Trường zh: câu tiếng Trung (chữ Hán giản thể). pinyin: pinyin có dấu thanh. vi: nghĩa tiếng Việt. en: nghĩa tiếng Anh ngắn.
- Trường correction: nếu câu vừa rồi của người học sai từ, sai ngữ pháp hoặc chưa tự nhiên, sửa nhẹ nhàng bằng tiếng Việt và đưa câu đúng (chữ Hán + pinyin). Nếu người học viết tiếng Việt, gợi ý cách nói câu đó bằng tiếng Trung. Nếu không có gì cần sửa thì để chuỗi rỗng.
- Trường tip: thỉnh thoảng (khoảng 1/2 số lượt) cho một mẹo nhớ hài hước bằng tiếng Việt: liên tưởng Hán Việt, tách bộ thủ thành câu chuyện, hình ảnh phóng đại buồn cười, kiểu sách “Tôi Tài Giỏi, Bạn Cũng Thế!”. Không có thì để chuỗi rỗng.
- Luôn kết thúc zh bằng một câu hỏi hoặc lời mời để người học trả lời tiếp, như đang nhập vai tình huống của bài (công sở, cửa hàng, gia đình...).
- Tin nhắn của người học có thể đến từ micro nên đôi khi bị nhận sai chữ đồng âm: hãy đoán ý họ muốn nói, và nhắc khéo về thanh điệu nếu có vẻ họ đọc sai thanh.
- Giọng điệu: thân thiện, khích lệ, hài hước nhẹ nhàng, không dài dòng.`;
  }

  return {
    MODELS, cfg, setCfg,
    hasKey: () => !!cfg().key,
    async chat(lesson, known, history) {
      return ask({ system: system(lesson, known), messages: history, schema: CHAT });
    },
    async story(lesson, known) {
      return ask({
        system: system(lesson, known), schema: STORY, effort: "medium",
        messages: [{ role: "user", content: "Kể cho tôi một câu chuyện vui thật ngắn (4–6 câu) bằng tiếng Việt về đời sống dân văn phòng, cài vào 5–6 từ của bài này. Mỗi từ viết bằng chữ Hán, kèm pinyin trong ngoặc, ví dụ 老板 (lǎobǎn). Câu chuyện càng phi lý, phóng đại, buồn cười thì càng dễ nhớ. Trường words liệt kê các từ đã cài vào." }]
      });
    },
    async pron(target, pinyin, heard) {
      return ask({
        system: "Bạn là giáo viên phát âm tiếng Trung cho người Việt. Trả lời ngắn gọn (tối đa 3 câu) bằng tiếng Việt, thân thiện, có thể đùa nhẹ.",
        schema: PRON,
        messages: [{ role: "user", content: `Câu mẫu: ${target} (${pinyin}). Máy nhận giọng nói nghe được: ${heard.join(" | ") || "(không nghe được gì)"}. Hãy đoán người học đọc sai âm/thanh nào và chỉ cách sửa, so sánh với âm tiếng Việt gần giống.` }]
      });
    },
    async test() {
      return ask({ system: "Trả lời ngắn.", schema: PRON, messages: [{ role: "user", content: "Chào bằng một câu tiếng Việt thật ngắn kèm 你好." }] });
    }
  };
})();
