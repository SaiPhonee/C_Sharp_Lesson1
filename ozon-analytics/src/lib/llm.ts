type LlmTarget = { url: string; key: string; model: string; label: string };

export function llmTarget(): LlmTarget | null {
  const openai = process.env.OPENAI_API_KEY?.trim() ?? "";
  const xai = process.env.XAI_API_KEY?.trim() ?? "";
  if (openai) {
    return {
      url: "https://api.openai.com/v1/chat/completions",
      key: openai,
      model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
      label: "OpenAI",
    };
  }
  if (xai) {
    return {
      url: "https://api.x.ai/v1/chat/completions",
      key: xai,
      model: process.env.XAI_MODEL?.trim() || "grok-4-1-fast-non-reasoning",
      label: "xAI",
    };
  }
  return null;
}

export async function askModel(question: string, snapshot: string, fallbackAnswer: string): Promise<string> {
  const target = llmTarget();
  if (!target) return fallbackAnswer;
  const response = await fetch(target.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${target.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: target.model,
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content:
            "Ты аналитик магазина на Ozon. Отвечай по-русски, коротко и по делу. Используй только цифры из JSON магазина. Если данных нет, так и скажи. Не выдумывай продажи, конкурентов и причины, которых нет в данных. Прибыль уже посчитана: выручка минус возвраты, комиссия, логистика, реклама, прочие удержания и себестоимость. В конце дай 1–2 конкретных действия продавцу.",
        },
        {
          role: "user",
          content: `Данные магазина:\n${snapshot}\n\nЧерновой расчёт:\n${fallbackAnswer}\n\nВопрос продавца:\n${question}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) {
    throw new Error(`Модель ответила ${response.status}`);
  }
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error("Модель вернула пустой ответ");
  return text.slice(0, 6000);
}
