import { requireShop } from "@/lib/access";
import { writeAudit } from "@/lib/audit";
import { encryptSecret, hintOf } from "@/lib/crypto";
import { sql } from "@/lib/db";
import { guard, isGuard, json } from "@/lib/http";
import { newId } from "@/lib/ids";
import { checkCredentials } from "@/lib/ozon";
import { syncShop } from "@/lib/sync";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const access = await guard(request, "connect");
  if (isGuard(access)) return access;
  const body = (await request.json().catch(() => null)) as { name?: string; clientId?: string; apiKey?: string } | null;
  const fromSecrets = Boolean((body as { fromSecrets?: boolean } | null)?.fromSecrets);
  const clientId = fromSecrets ? (process.env.OZON_CLIENT_ID?.trim() ?? "") : (body?.clientId?.trim() ?? "");
  const apiKey = fromSecrets ? (process.env.OZON_API_KEY?.trim() ?? "") : (body?.apiKey?.trim() ?? "");
  const name = body?.name?.trim() || "Магазин Ozon";
  if (fromSecrets && (!clientId || !apiKey)) {
    return json({ error: "Ключи Ozon ещё не заданы в секретах приложения" }, 400);
  }
  if (!/^\d{3,20}$/.test(clientId) || apiKey.length < 8 || apiKey.length > 200) {
    return json({ error: "Проверьте Client-Id и Api-Key из кабинета Ozon" }, 400);
  }
  try {
    await checkCredentials({ clientId, apiKey });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ozon не принял ключ";
    return json({ error: message.slice(0, 240) }, 400);
  }
  const shopId = newId("shop");
  await sql(
    `insert into shops (id, workspace_id, name, mode, client_id_enc, api_key_enc, client_id_hint)
     values ($1, $2, $3, 'live', $4, $5, $6)`,
    [shopId, access.member.workspaceId, name.slice(0, 80), await encryptSecret(clientId), await encryptSecret(apiKey), hintOf(clientId)],
  );
  await writeAudit({
    workspaceId: access.member.workspaceId,
    actorSubject: access.identity.sub,
    actorName: access.member.name,
    action: "shop_connected",
    detail: `Подключён магазин ${name}, Client-Id ${hintOf(clientId)}`,
  });
  return json({ ok: true, shopId });
}

export async function PUT(request: Request) {
  const access = await guard(request, "sync");
  if (isGuard(access)) return access;
  const body = (await request.json().catch(() => null)) as { shopId?: string } | null;
  const shop = await requireShop(access.member.workspaceId, body?.shopId ?? null);
  if (!shop) return json({ error: "Магазин не найден" }, 404);
  if (shop.mode !== "live") return json({ error: "Демо-магазин синхронизировать не нужно" }, 400);
  if (shop.last_sync_status === "running") return json({ error: "Синхронизация уже идёт" }, 409);
  try {
    const detail = await syncShop(shop.id);
    await writeAudit({
      workspaceId: access.member.workspaceId,
      actorSubject: access.identity.sub,
      actorName: access.member.name,
      action: "shop_synced",
      detail: detail.slice(0, 240),
    });
    return json({ ok: true, detail });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Синхронизация не удалась";
    return json({ error: message.slice(0, 300) }, 502);
  }
}
