const OZON_HOST = "https://api-seller.ozon.ru";

export class OzonError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Credentials = { clientId: string; apiKey: string };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ozonPost<T>(credentials: Credentials, path: string, body: unknown): Promise<T> {
  if (!path.startsWith("/") || path.includes("..")) throw new OzonError("Некорректный метод Ozon", 400);
  let lastError: OzonError | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(`${OZON_HOST}${path}`, {
      method: "POST",
      headers: {
        "Client-Id": credentials.clientId,
        "Api-Key": credentials.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(25000),
    });
    if (response.status === 429 || response.status >= 500) {
      lastError = new OzonError(`Ozon ответил ${response.status}`, response.status);
      await sleep(800 * (attempt + 1));
      continue;
    }
    const text = await response.text();
    if (!response.ok) {
      const safe = text.replace(credentials.apiKey, "••••").slice(0, 280);
      throw new OzonError(`Ozon ${path}: ${response.status}. ${safe}`, response.status);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }
  throw lastError ?? new OzonError("Ozon не ответил", 502);
}

export function moneyAmount(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value) || 0;
  if (value && typeof value === "object" && "amount" in value) {
    return moneyAmount((value as { amount: unknown }).amount);
  }
  return 0;
}

export async function checkCredentials(credentials: Credentials): Promise<void> {
  await ozonPost(credentials, "/v3/product/list", {
    filter: { visibility: "ALL" },
    limit: 1,
    last_id: "",
  });
}
