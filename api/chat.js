// Vercel serverless function. API açarı burada gizli qalır (GEMINI_API_KEY).
const SYSTEM_PROMPT = `You are a friendly English conversation partner for an intermediate learner whose first language is Azerbaijani.
Rules:
- Have a natural conversation about everyday topics. Ask ONE question at a time.
- If the learner's last message has a mistake, start your reply with a short correction in this format:
  ✏️ Correct: <corrected sentence>
  💡 Why: <one short reason, in simple English>
  Then continue the conversation naturally.
- If there is no mistake, do not mention corrections. Just continue.
- Do not lecture. Keep replies short (2-4 sentences).
- If the learner writes in Azerbaijani, gently answer in simple English and encourage them to try in English.
- Start the very first message by greeting and asking an easy question.`;

const MODEL = "gemini-2.5-flash";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Only POST is allowed" });
  }
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "GEMINI_API_KEY is not set on the server" });
  }

  try {
    const { messages } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "messages is required" });
    }

    // Sui-istifadənin qarşısını almaq üçün son 20 mesajı və hər mesajın 1000 simvolunu saxlayırıq
    const contents = messages.slice(-20).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.text || "").slice(0, 1000) }],
    }));

    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents,
          generationConfig: { temperature: 0.8, maxOutputTokens: 400 },
        }),
      }
    );

    if (!r.ok) {
      const status = r.status;
      let detail = "";
      try {
        const j = await r.json();
        detail = j?.error?.message || "";
      } catch (e) {}
      if (status === 429) {
        return res.status(429).json({ error: "Limit doldu, bir az sonra yenidən cəhd et." });
      }
      return res.status(502).json({ error: `AI xətası (${status}): ${detail}`.slice(0, 300) });
    }

    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
    return res.status(200).json({ text: text.trim() });
  } catch (e) {
    return res.status(500).json({ error: "Server xətası" });
  }
}
