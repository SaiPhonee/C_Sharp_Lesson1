import { requireShop } from "@/lib/access";
import { writeAudit } from "@/lib/audit";
import { defaultPeriod } from "@/lib/dates";
import { sql } from "@/lib/db";
import { guard, isGuard, json, readPeriod } from "@/lib/http";
import { productReport } from "@/lib/reports";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await guard(request, "reports");
  if (isGuard(access)) return access;
  const url = new URL(request.url);
  const period = readPeriod(url) ?? defaultPeriod();
  const shop = await requireShop(access.member.workspaceId, url.searchParams.get("shopId"));
  if (!shop) return json({ error: "Магазин не найден" }, 404);
  const products = await productReport(shop.id, period);
  return json({ shop, period, products });
}

export async function POST(request: Request) {
  const access = await guard(request, "costs");
  if (isGuard(access)) return access;
  const body = (await request.json().catch(() => null)) as { shopId?: string; sku?: string; cost?: number } | null;
  const shop = await requireShop(access.member.workspaceId, body?.shopId ?? null);
  if (!shop || !body?.sku) return json({ error: "Не указан товар" }, 400);
  const cost = Number(body.cost);
  if (!Number.isFinite(cost) || cost < 0 || cost > 10_000_000) return json({ error: "Себестоимость должна быть числом от 0" }, 400);
  const updated = await sql<{ sku: string }>(
    `update products set cost = $3 where shop_id = $1 and sku = $2 returning sku`,
    [shop.id, body.sku, cost],
  );
  if (!updated[0]) return json({ error: "Товар не найден" }, 404);
  await writeAudit({
    workspaceId: access.member.workspaceId,
    actorSubject: access.identity.sub,
    actorName: access.member.name,
    action: "cost_updated",
    detail: `Себестоимость ${body.sku} изменена`,
  });
  return json({ ok: true });
}
