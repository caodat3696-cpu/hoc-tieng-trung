/* Gia sư AI — gọi AI trực tiếp từ trình duyệt bằng khóa API của chính người học.
 * Nhà cung cấp: Google Gemini (miễn phí, mặc định), Groq (miễn phí, dự phòng), Claude (trả phí).
 * Khóa chỉ lưu trong localStorage của máy này và chỉ gửi tới máy chủ của nhà cung cấp tương ứng. */
window.AI = (function () {
  "use strict";
  const KEY = "hz.ai";
  const PROVIDERS = {
    gemini: { name: "Google Gemini — miễn phí (khuyên dùng)", free: true, prefix: "AIza", prefixes: ["AIza", "AQ."], defModel: "" },
    groq: { name: "Groq — miễn phí, rất nhanh", free: true, prefix: "gsk_", defModel: "openai/gpt-oss-120b" },
    claude: { name: "Claude (Anthropic) — trả phí, giỏi nhất", free: false, prefix: "sk-ant-", defModel: "claude-opus-5-5" }
  };
  const CLAUDE_MODELS = { "claude-opus-5-5": "Claude Opus 5.5 (mặc định)", "claude-haiku-5-5": "Claude Haiku 5.5 — rẻ hơn ~40 lần" };

  function cfg() {
    let c; try { c = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { c = {}; }
    if (c.key && !c.keys) c = { provider: "claude", keys: { claude: c.key }, models: { claude: c.model } }; // bản cũ
    c.provider = c.provider || "gemini"; c.keys = c.keys || {}; c.models = c.models || {};
    return c;
  }
  const setCfg = c => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {} };

  function err(msg, status) { const e = new Error(msg); e.status = status; return e; }
  function friendly(p, s, msg) {
    msg = String(msg || "");
    if (s === 400 && /api key|API_KEY|invalid.*key/i.test(msg)) return err("Khóa API không đúng. Kiểm tra lại trong Cài đặt.", 401);
    if (s === 401 || s === 403) return err(p === "gemini" && /location|region|country/i.test(msg) ? "Gemini chưa hỗ trợ khu vực của bạn. Hãy dùng Groq." : "Khóa API không đúng hoặc không có quyền.", s);
    if (s === 429) return err(PROVIDERS[p].free ? "Đã hết lượt miễn phí trong phút này hoặc hôm nay. Đợi một chút, hoặc chuyển sang nhà cung cấp miễn phí còn lại." : "Gửi quá nhanh hoặc chạm hạn mức chi tiêu. Đợi một chút rồi thử lại.", 429);
    if (s === 400 && /credit|balance|billing/i.test(msg)) return err("Tài khoản API hết tiền.", 400);
    if (s === 404) return err("Mô hình AI này không còn. Vào Cài đặt → Gia sư AI → bấm “Lưu & thử” để chọn mô hình mới.", 404);
    if (s >= 500) return err("Máy chủ AI đang bận, thử lại sau ít phút.", s);
    if (!s) return err("Không kết nối được tới máy chủ AI. Kiểm tra mạng.", 0);
    return err(msg.slice(0, 200) || "Lỗi không rõ", s);
  }

  // Lấy JSON từ câu trả lời (bỏ ```json ... ``` nếu có)
  function parseJSON(text) {
    const t = String(text || "").replace(/```(?:json)?/g, "").trim();
    try { return JSON.parse(t); } catch (e) {}
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a >= 0 && b > a) try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {}
    throw err("Câu trả lời bị lỗi định dạng, thử lại nhé.", -1);
  }

  /* ---- Claude ---- */
  let SDK = null;
  async function askClaude(key, model, { system, messages, schema, effort }) {
    if (!SDK) SDK = (await import("./vendor/anthropic.mjs")).default;
    const c = new SDK({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1 });
    model = model || "claude-opus-5-5";
    const params = { model, max_tokens: 16000, system, messages, output_config: { effort: effort || "low", format: { type: "json_schema", schema } } };
    let res;
    try {
      res = model.startsWith("claude-opus")
        ? await c.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
        : await c.messages.create(params);
    } catch (e) { throw friendly("claude", e.status, e.message); }
    if (res.stop_reason === "refusal") throw err("Gia sư không trả lời được câu này. Thử hỏi cách khác nhé.", -1);
    return parseJSON(res.content.filter(b => b.type === "text").map(b => b.text).join(""));
  }

  /* ---- Gemini (REST) ---- */
  const GEM = "https://generativelanguage.googleapis.com/v1beta/";
  async function geminiModels(key) {
    const r = await fetch(GEM + "models?pageSize=200", { headers: { "x-goog-api-key": key } }).catch(() => null);
    if (!r) throw friendly("gemini", 0);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw friendly("gemini", r.status, j.error && j.error.message);
    return (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map(m => m.name.replace(/^models\//, ""))
      .filter(n => /gemini|gemma/i.test(n) && !/embed|image|tts|audio|live|vision|aqa|robotics|computer|native/i.test(n));
  }
  function pickGemini(list) {
    const ver = n => { const m = n.match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
    const stable = list.filter(n => !/preview|exp|latest/i.test(n));
    const pool = (s => s.length ? s : list)(stable);
    const flash = pool.filter(n => /flash/i.test(n) && !/lite/i.test(n));
    const cand = (flash.length ? flash : pool).sort((a, b) => ver(b) - ver(a));
    return cand[0] || "gemini-flash-latest";
  }
  async function askGemini(key, model, { system, messages, shape }) {
    if (!model) { model = pickGemini(await geminiModels(key)); const c = cfg(); c.models.gemini = model; setCfg(c); }
    const body = {
      systemInstruction: { parts: [{ text: system + jsonRule(shape) }] },
      contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: { responseMimeType: "application/json", temperature: 0.8 }
    };
    // Gửi khóa qua header x-goog-api-key: dùng được cho cả khóa cũ (AIza...) và khóa mới (AQ....)
    const r = await fetch(GEM + "models/" + model + ":generateContent", {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body)
    }).catch(() => null);
    if (!r) throw friendly("gemini", 0);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw friendly("gemini", r.status, j.error && j.error.message);
    const cand = (j.candidates || [])[0];
    if (!cand || !cand.content) throw err("Gia sư không trả lời được câu này. Thử hỏi cách khác nhé.", -1);
    return parseJSON(cand.content.parts.map(p => p.text || "").join(""));
  }

  /* ---- Groq (API kiểu OpenAI) ---- */
  const GROQ = "https://api.groq.com/openai/v1/";
  async function groqModels(key) {
    const r = await fetch(GROQ + "models", { headers: { Authorization: "Bearer " + key } }).catch(() => null);
    if (!r) throw friendly("groq", 0);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw friendly("groq", r.status, j.error && j.error.message);
    return (j.data || []).map(m => m.id).filter(id => !/whisper|guard|tts|orpheus|playai|safeguard|compound/i.test(id));
  }
  async function askGroq(key, model, { system, messages, shape }) {
    model = model || PROVIDERS.groq.defModel;
    const send = async (json) => {
      const body = { model, temperature: 0.8, max_completion_tokens: 2000, messages: [{ role: "system", content: system + jsonRule(shape) }, ...messages] };
      if (json) body.response_format = { type: "json_object" };
      const r = await fetch(GROQ + "chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body) }).catch(() => null);
      if (!r) throw friendly("groq", 0);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(friendly("groq", r.status, j.error && j.error.message), { raw: j.error && j.error.message });
      return parseJSON(j.choices[0].message.content);
    };
    try { return await send(true); }
    catch (e) { if (e.status === 400 && /json|response_format/i.test(e.raw || "")) return send(false); throw e; }
  }

  function jsonRule(shape) {
    return `\n\nĐỊNH DẠNG BẮT BUỘC: chỉ trả lời bằng đúng MỘT đối tượng JSON hợp lệ, không thêm chữ nào ngoài JSON, theo mẫu sau (giữ đúng tên trường, chuỗi rỗng "" nếu không có):\n${shape}`;
  }

  /* Gửi yêu cầu; nếu nhà cung cấp miễn phí hết lượt thì tự thử nhà cung cấp miễn phí còn lại (nếu có khóa). */
  async function ask(req) {
    const c = cfg();
    const order = [c.provider, ...Object.keys(PROVIDERS).filter(p => p !== c.provider && PROVIDERS[p].free && PROVIDERS[c.provider].free)];
    let last;
    for (const p of order) {
      const key = c.keys[p]; if (!key) continue;
      try {
        if (p === "claude") return await askClaude(key, c.models.claude, req);
        if (p === "gemini") return await askGemini(key, c.models.gemini, req);
        return await askGroq(key, c.models.groq, req);
      } catch (e) { last = e; if (!(e.status === 429 || e.status >= 500 || e.status === 0)) throw e; }
    }
    throw last || err("Chưa có khóa API. Vào 💡 Cách học → Gia sư AI để dán khóa miễn phí.", -1);
  }

  const str = { type: "string" };
  const obj = (props) => ({ type: "object", properties: props, required: Object.keys(props), additionalProperties: false });
  const CHAT = { schema: obj({ correction: str, fix_zh: str, zh: str, pinyin: str, vi: str, en: str, tip: str }),
    shape: '{"correction": "sửa lỗi bằng tiếng Việt hoặc \\"\\"", "fix_zh": "câu đúng bằng chữ Hán hoặc \\"\\"", "zh": "câu tiếng Trung", "pinyin": "pinyin có dấu", "vi": "nghĩa tiếng Việt", "en": "nghĩa tiếng Anh", "tip": "mẹo nhớ hài hước hoặc \\"\\""}' };
  const STORY = { schema: obj({ title: str, story: str, words: { type: "array", items: obj({ h: str, p: str, vi: str }) } }),
    shape: '{"title": "tên truyện", "story": "câu chuyện", "words": [{"h": "chữ Hán", "p": "pinyin", "vi": "nghĩa"}]}' };
  const PRON = { schema: obj({ tip: str }), shape: '{"tip": "lời khuyên"}' };

  function system(lesson, known) {
    return `Bạn là 熊猫老师 (Thầy Gấu Trúc), gia sư tiếng Trung vui tính cho người Việt Nam đi làm, học từ số 0 đến HSK3.
Người học đang ở Bài ${lesson.id}: ${lesson.title} (${lesson.zh}). Mục tiêu bài: ${lesson.goal}
Từ vựng bài này: ${lesson.words.map(w => `${w[0]} (${w[1]}: ${w[3]})`).join("; ")}.
Một số từ đã học ở các bài trước: ${known}.
Ngữ pháp bài này: ${lesson.grammar.map(g => g.t + " " + g.f).join("; ")}.

Cách dạy:
- Nói tiếng Trung thật đơn giản: tối đa 2 câu ngắn mỗi lượt, gần như chỉ dùng từ đã học, ưu tiên từ và ngữ pháp của bài này.
- Trường zh: câu tiếng Trung (chữ Hán giản thể). pinyin: pinyin có dấu thanh. vi: nghĩa tiếng Việt. en: nghĩa tiếng Anh ngắn.
- Trường correction: nếu câu vừa rồi của người học sai từ, sai ngữ pháp hoặc chưa tự nhiên, sửa nhẹ nhàng bằng tiếng Việt và đưa câu đúng (chữ Hán + pinyin). Nếu người học viết tiếng Việt, gợi ý cách nói câu đó bằng tiếng Trung. Nếu không có gì cần sửa thì để chuỗi rỗng. Trường fix_zh: chỉ chữ Hán của câu đúng mà người học nên nói (để máy đọc mẫu), không có thì để chuỗi rỗng.
- Trường tip: thỉnh thoảng (khoảng 1/2 số lượt) cho một mẹo nhớ hài hước bằng tiếng Việt: liên tưởng Hán Việt, tách bộ thủ thành câu chuyện, hình ảnh phóng đại buồn cười, kiểu sách “Tôi Tài Giỏi, Bạn Cũng Thế!”. Không có thì để chuỗi rỗng.
- Luôn kết thúc zh bằng một câu hỏi hoặc lời mời để người học trả lời tiếp, như đang nhập vai tình huống của bài (công sở, cửa hàng, gia đình...).
- Tin nhắn của người học có thể đến từ micro nên đôi khi bị nhận sai chữ đồng âm: hãy đoán ý họ muốn nói, và nhắc khéo về thanh điệu nếu có vẻ họ đọc sai thanh.
- Giọng điệu: thân thiện, khích lệ, hài hước nhẹ nhàng, không dài dòng. Viết tiếng Việt có dấu chuẩn.`;
  }

  return {
    PROVIDERS, CLAUDE_MODELS, cfg, setCfg,
    hasKey: () => { const c = cfg(); return !!c.keys[c.provider]; },
    async listModels(p, key) { return p === "gemini" ? geminiModels(key) : p === "groq" ? groqModels(key) : Object.keys(CLAUDE_MODELS); },
    pickGemini,
    async chat(lesson, known, history) { return ask({ system: system(lesson, known), messages: history, schema: CHAT.schema, shape: CHAT.shape }); },
    async story(lesson, known) {
      return ask({
        system: system(lesson, known), schema: STORY.schema, shape: STORY.shape, effort: "medium",
        messages: [{ role: "user", content: "Kể cho tôi một câu chuyện vui thật ngắn (4–6 câu) bằng tiếng Việt về đời sống dân văn phòng, cài vào 5–6 từ của bài này. Mỗi từ viết bằng chữ Hán, kèm pinyin trong ngoặc, ví dụ 老板 (lǎobǎn). Câu chuyện càng phi lý, phóng đại, buồn cười thì càng dễ nhớ. Trường words liệt kê các từ đã cài vào." }]
      });
    },
    async pron(target, pinyin, heard) {
      return ask({
        system: "Bạn là giáo viên phát âm tiếng Trung cho người Việt. Trả lời ngắn gọn (tối đa 3 câu) bằng tiếng Việt có dấu, thân thiện, có thể đùa nhẹ.",
        schema: PRON.schema, shape: PRON.shape,
        messages: [{ role: "user", content: `Câu mẫu: ${target} (${pinyin}). Máy nhận giọng nói nghe được: ${heard.join(" | ") || "(không nghe được gì)"}. Hãy đoán người học đọc sai âm/thanh nào và chỉ cách sửa, so sánh với âm tiếng Việt gần giống.` }]
      });
    },
    async test() {
      return ask({ system: "Trả lời ngắn bằng tiếng Việt.", schema: PRON.schema, shape: PRON.shape, messages: [{ role: "user", content: "Chào tôi bằng một câu tiếng Việt thật ngắn kèm 你好." }] });
    }
  };
})();
