import { requireShop } from "@/lib/access";
import { defaultPeriod } from "@/lib/dates";
import { guard, isGuard, json, readPeriod } from "@/lib/http";
import { dailyReport, productReport, sumProducts } from "@/lib/reports";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await guard(request, "reports");
  if (isGuard(access)) return access;
  const url = new URL(request.url);
  const period = readPeriod(url) ?? defaultPeriod();
  const shop = await requireShop(access.member.workspaceId, url.searchParams.get("shopId"));
  if (!shop) return json({ error: "Магазин не найден" }, 404);
  const products = await productReport(shop.id, period);
  const totals = sumProducts(products);
  const days = await dailyReport(shop.id, period);
  const visible = products.filter((row) => row.sku !== "_shop");
  return json({
    shop,
    period,
    totals,
    days,
    top: [...visible].sort((a, b) => b.profit - a.profit).slice(0, 5),
    risks: visible
      .filter((row) => row.profit < 0 || row.stock <= 3 || (row.daysCover !== null && row.daysCover < 7))
      .slice(0, 6),
  });
}
