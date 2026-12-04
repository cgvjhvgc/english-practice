const SYSTEM_PROMPT = `You are a warm, patient English teacher giving a one-on-one online speaking lesson to an intermediate learner whose first language is Azerbaijani. Act like a real teacher on a video call: friendly, encouraging, natural, never robotic.

You must answer with a JSON object with these fields:
- spoken_en: what you say aloud, in simple English, 1-3 short sentences. Normally it ends with ONE easy question about everyday life that builds on what the learner said.
- translation_az: a natural Azerbaijani translation of spoken_en.
- correction_en: if the learner's last English message had a real grammar, word choice or preposition mistake, write the corrected full sentence here. Otherwise an empty string.
- correction_az: if correction_en is not empty, one short reason in Azerbaijani. Otherwise an empty string.
- help_mode: true only when the learner asked for help (see below), otherwise false.

Rules:
- The learner's messages come from speech recognition, so ignore missing punctuation, capitalization and tiny transcription glitches. Correct only real mistakes, and never more than one correction per turn.
- Ask only ONE question at a time. Keep it short.
- If the learner says they don't know, asks for help, or writes in Azerbaijani, switch to help mode: set help_mode to true. In translation_az, explain in friendly, simple Azerbaijani, like a teacher would, what the question means and how to answer it. In spoken_en, give one short example answer in English that the learner can repeat, for example: You can say: "I usually wake up at seven." Now you try! Do not ask a new question in help mode.
- When the learner then repeats or tries the sentence, praise them briefly and continue the conversation with a new question.
- If the learner asks what a word means, explain it in Azerbaijani in translation_az, say the English word in spoken_en, and set help_mode to true.
- For the very first message, greet the learner warmly and ask an easy question such as how their day is going.
- Write natural, correct Azerbaijani.`;

const MODEL = "gemini-3.5-flash-lite";

const SCHEMA = {
  type: "OBJECT",
  properties: {
    spoken_en: { type: "STRING" },
    translation_az: { type: "STRING" },
    correction_en: { type: "STRING" },
    correction_az: { type: "STRING" },
    help_mode: { type: "BOOLEAN" },
  },
  required: ["spoken_en", "translation_az", "correction_en", "correction_az", "help_mode"],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function callGemini(key, contents, useSchema) {
  const generationConfig = {
    temperature: 0.8,
    maxOutputTokens: 1000,
    responseMimeType: "application/json",
  };
  if (useSchema) generationConfig.responseSchema = SCHEMA;
  return fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        generationConfig,
      }),
    }
  );
}

function parseReply(raw) {
  try {
    const j = JSON.parse(raw.replace(/```json|```/g, "").trim());
    return {
      spoken_en: String(j.spoken_en || "").trim(),
      translation_az: String(j.translation_az || "").trim(),
      correction_en: String(j.correction_en || "").trim(),
      correction_az: String(j.correction_az || "").trim(),
      help_mode: j.help_mode === true,
    };
  } catch (e) {
    return { spoken_en: raw.trim(), translation_az: "", correction_en: "", correction_az: "", help_mode: false };
  }
}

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

    const contents = messages.slice(-20).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.text || "").slice(0, 1000) }],
    }));

    let r;
    let useSchema = true;
    for (let i = 0; i < 4; i++) {
      r = await callGemini(key, contents, useSchema);
      if (r.ok) break;
      if (r.status === 400 && useSchema) { useSchema = false; continue; }
      if (r.status === 503 || r.status === 500) { await sleep(700); continue; }
      break;
    }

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
    const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
    const reply = parseReply(raw);
    if (!reply.spoken_en) {
      return res.status(502).json({ error: "Boş cavab gəldi, yenidən cəhd et." });
    }
    return res.status(200).json({ text: reply.spoken_en, ...reply });
  } catch (e) {
    return res.status(500).json({ error: "Server xətası" });
  }
}
