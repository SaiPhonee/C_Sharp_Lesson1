import { requireShop } from "@/lib/access";
import { writeAudit } from "@/lib/audit";
import { defaultPeriod } from "@/lib/dates";
import { guard, isGuard, json, readPeriod } from "@/lib/http";
import { productReport, sumProducts } from "@/lib/reports";

export const dynamic = "force-dynamic";

function cell(value: string | number): string {
  const text = String(value).replaceAll('"', '""');
  return `"${text}"`;
}

export async function GET(request: Request) {
  const access = await guard(request, "reports");
  if (isGuard(access)) return access;
  const url = new URL(request.url);
  const period = readPeriod(url) ?? defaultPeriod();
  const shop = await requireShop(access.member.workspaceId, url.searchParams.get("shopId"));
  if (!shop) return json({ error: "Магазин не найден" }, 404);
  const products = await productReport(shop.id, period);
  const totals = sumProducts(products);
  const header = [
    "Товар",
    "Артикул",
    "SKU",
    "Штук",
    "Выручка",
    "Возвраты",
    "Комиссия",
    "Логистика",
    "Реклама",
    "Прочие",
    "Себестоимость",
    "Прибыль",
    "Маржа",
    "Остаток",
  ];
  const lines = [
    header.map(cell).join(";"),
    ...products.map((row) =>
      [
        row.name,
        row.offerId,
        row.sku,
        row.units,
        row.revenue.toFixed(2),
        row.returnsAmount.toFixed(2),
        row.commission.toFixed(2),
        row.logistics.toFixed(2),
        row.ads.toFixed(2),
        row.otherFees.toFixed(2),
        row.cogs.toFixed(2),
        row.profit.toFixed(2),
        row.margin.toFixed(1),
        row.stock,
      ]
        .map(cell)
        .join(";"),
    ),
    ["Итого", "", "", totals.units, totals.revenue.toFixed(2), totals.returnsAmount.toFixed(2), totals.commission.toFixed(2), totals.logistics.toFixed(2), totals.ads.toFixed(2), totals.otherFees.toFixed(2), totals.cogs.toFixed(2), totals.profit.toFixed(2), totals.margin.toFixed(1), ""].map(cell).join(";"),
  ];
  await writeAudit({
    workspaceId: access.member.workspaceId,
    actorSubject: access.identity.sub,
    actorName: access.member.name,
    action: "report_exported",
    detail: `${shop.name}: ${period.from} — ${period.to}`,
  });
  return new Response(`\uFEFF${lines.join("\n")}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="ozon-report.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
