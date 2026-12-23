import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { sql } from "./db";

async function encryptionKey(): Promise<Buffer> {
  const existing = await sql<{ value: string }>("select value from app_secrets where name = $1", ["ozon_credentials"]);
  if (existing[0]) return Buffer.from(existing[0].value, "base64");
  const generated = randomBytes(32).toString("base64");
  await sql(
    "insert into app_secrets (name, value) values ($1, $2) on conflict (name) do nothing",
    ["ozon_credentials", generated],
  );
  const stored = await sql<{ value: string }>("select value from app_secrets where name = $1", ["ozon_credentials"]);
  return Buffer.from(stored[0]?.value ?? generated, "base64");
}

export async function encryptSecret(plain: string): Promise<string> {
  const key = await encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`;
}

export async function decryptSecret(payload: string): Promise<string> {
  const [ivPart, tagPart, dataPart] = payload.split(".");
  if (!ivPart || !tagPart || !dataPart) throw new Error("Не удалось прочитать сохранённый ключ");
  const key = await encryptionKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64")), decipher.final()]).toString("utf8");
}

export function hintOf(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return "••••";
  return `••••${trimmed.slice(-4)}`;
}
