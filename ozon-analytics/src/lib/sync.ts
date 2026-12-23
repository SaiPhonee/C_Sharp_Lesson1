import { addDays, eachDay, moscowToday } from "./dates";
import { sql } from "./db";
import { decryptSecret } from "./crypto";
import { newId } from "./ids";
import { checkCredentials, moneyAmount, ozonPost, OzonError } from "./ozon";
import { toNumber } from "./money";

type ShopCreds = { id: string; client_id_enc: string | null; api_key_enc: string | null; mode: string };

type DaySku = {
  units: number;
  revenue: number;
  returnsUnits: number;
  returnsAmount: number;
  commission: number;
  logistics: number;
  ads: number;
  otherFees: number;
};

const SHOP_SKU = "_shop";

function blank(): DaySku {
  return {
    units: 0,
    revenue: 0,
    returnsUnits: 0,
    returnsAmount: 0,
    commission: 0,
    logistics: 0,
    ads: 0,
    otherFees: 0,
  };
}

function bucket(map: Map<string, DaySku>, sku: string): DaySku {
  const key = sku || SHOP_SKU;
  const current = map.get(key) ?? blank();
  map.set(key, current);
  return current;
}

function classify(name: string): "ads" | "logistics" | "commission" | "returns" | "other" {
  const text = name.toLowerCase();
  if (/реклам|продвиж|трафарет|клик|баннер|отзыв за баллы/.test(text)) return "ads";
  if (/достав|логист|магистр|последн|обработк|кросс|перевоз/.test(text)) return "logistics";
  if (/комисс|вознагражд/.test(text)) return "commission";
  if (/возврат|невыкуп|отмен/.test(text)) return "returns";
  return "other";
}

async function credentialsOf(shop: ShopCreds) {
  if (!shop.client_id_enc || !shop.api_key_enc) throw new Error("Сначала сохраните Client-Id и Api-Key");
  return {
    clientId: await decryptSecret(shop.client_id_enc),
    apiKey: await decryptSecret(shop.api_key_enc),
  };
}

export async function syncShop(shopId: string): Promise<string> {
  const shops = await sql<ShopCreds>(
    `select id, client_id_enc, api_key_enc, mode from shops where id = $1`,
    [shopId],
  );
  const shop = shops[0];
  if (!shop) throw new Error("Магазин не найден");
  if (shop.mode !== "live") throw new Error("Демо-магазин уже содержит пример данных");

  const runId = newId("sync");
  await sql(`insert into sync_runs (id, shop_id, status, detail) values ($1, $2, 'running', '')`, [runId, shopId]);
  await sql(`update shops set last_sync_status = 'running', last_sync_error = null where id = $1`, [shopId]);

  try {
    const credentials = await credentialsOf(shop);
    await checkCredentials(credentials);
    const products = await loadProducts(credentials);
    await saveProducts(shopId, products);
    const notes: string[] = [`товаров: ${products.length}`];

    const to = addDays(moscowToday(), -1);
    const from = addDays(to, -29);
    const analytics = await loadAnalytics(credentials, from, to).catch((error: unknown) => {
      notes.push(`аналитика недоступна: ${error instanceof Error ? error.message : "ошибка"}`);
      return new Map<string, Map<string, { units: number; revenue: number; returnsUnits: number }>>();
    });

    const types = await loadAccrualTypes(credentials).catch(() => new Map<number, string>());
    let accrualDays = 0;
    for (const day of eachDay(from, to)) {
      const bySku = new Map<string, DaySku>();
      const dayAnalytics = analytics.get(day);
      if (dayAnalytics) {
        for (const [sku, row] of dayAnalytics) {
          const target = bucket(bySku, sku);
          target.units = row.units;
          target.revenue = row.revenue;
          target.returnsUnits = row.returnsUnits;
        }
      }
      try {
        await applyAccruals(credentials, day, types, bySku, !dayAnalytics);
        accrualDays += 1;
      } catch (error) {
        notes.push(`начисления ${day}: ${error instanceof Error ? error.message : "ошибка"}`);
      }
      await replaceDay(shopId, day, bySku);
    }
    notes.push(`дней с начислениями: ${accrualDays}`);
    const detail = notes.join("; ").slice(0, 900);
    await sql(
      `update shops set last_sync_at = now(), last_sync_status = 'ok', last_sync_error = null where id = $1`,
      [shopId],
    );
    await sql(`update sync_runs set status = 'ok', detail = $2, finished_at = now() where id = $1`, [runId, detail]);
    return detail;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Синхронизация не удалась";
    await sql(`update shops set last_sync_status = 'error', last_sync_error = $2 where id = $1`, [shopId, message.slice(0, 500)]);
    await sql(`update sync_runs set status = 'error', detail = $2, finished_at = now() where id = $1`, [runId, message.slice(0, 900)]);
    throw error;
  }
}

type LoadedProduct = { sku: string; offerId: string; name: string; price: number; stock: number; reserved: number };

async function loadProducts(credentials: { clientId: string; apiKey: string }): Promise<LoadedProduct[]> {
  const listed: { productId: number; offerId: string; sku: string }[] = [];
  let lastId = "";
  for (let page = 0; page < 20; page += 1) {
    const response = await ozonPost<{
      result?: { items?: { product_id?: number; offer_id?: string; sku?: number }[]; last_id?: string };
    }>(credentials, "/v3/product/list", { filter: { visibility: "ALL" }, limit: 100, last_id: lastId });
    const items = response.result?.items ?? [];
    for (const item of items) {
      if (!item.product_id) continue;
      listed.push({
        productId: item.product_id,
        offerId: item.offer_id ?? String(item.product_id),
        sku: item.sku ? String(item.sku) : "",
      });
    }
    lastId = response.result?.last_id ?? "";
    if (!lastId || items.length === 0) break;
  }

  const names = new Map<number, { name: string; sku: string; price: number }>();
  for (let i = 0; i < listed.length; i += 100) {
    const chunk = listed.slice(i, i + 100);
    const response = await ozonPost<{ items?: Record<string, unknown>[]; result?: { items?: Record<string, unknown>[] } }>(
      credentials,
      "/v3/product/info/list",
      { product_id: chunk.map((item) => item.productId), offer_id: [], sku: [] },
    );
    const items = response.items ?? response.result?.items ?? [];
    for (const item of items) {
      const productId = Number(item.id ?? item.product_id ?? 0);
      const sku = firstSku(item);
      names.set(productId, {
        name: String(item.name ?? "Без названия"),
        sku,
        price: toNumber(item.price),
      });
    }
  }

  const prices = await loadPrices(credentials);
  const stocks = await loadStocks(credentials);

  return listed.map((item) => {
    const info = names.get(item.productId);
    const sku = info?.sku || item.sku || String(item.productId);
    const stock = stocks.get(sku) ?? stocks.get(item.offerId) ?? { present: 0, reserved: 0 };
    return {
      sku,
      offerId: item.offerId,
      name: info?.name ?? item.offerId,
      price: prices.get(item.offerId) ?? info?.price ?? 0,
      stock: stock.present,
      reserved: stock.reserved,
    };
  });
}

function firstSku(item: Record<string, unknown>): string {
  if (item.sku) return String(item.sku);
  const sources = item.sources;
  if (Array.isArray(sources)) {
    for (const source of sources) {
      if (source && typeof source === "object" && "sku" in source && (source as { sku: unknown }).sku) {
        return String((source as { sku: unknown }).sku);
      }
    }
  }
  return "";
}

async function loadPrices(credentials: { clientId: string; apiKey: string }) {
  const prices = new Map<string, number>();
  let cursor = "";
  for (let page = 0; page < 20; page += 1) {
    const response = await ozonPost<{ cursor?: string; items?: { offer_id?: string; price?: { price?: number } }[] }>(
      credentials,
      "/v5/product/info/prices",
      { cursor, filter: { visibility: "ALL" }, limit: 100 },
    );
    for (const item of response.items ?? []) {
      if (item.offer_id) prices.set(item.offer_id, toNumber(item.price?.price));
    }
    cursor = response.cursor ?? "";
    if (!cursor || (response.items ?? []).length === 0) break;
  }
  return prices;
}

async function loadStocks(credentials: { clientId: string; apiKey: string }) {
  const stocks = new Map<string, { present: number; reserved: number }>();
  let cursor = "";
  for (let page = 0; page < 20; page += 1) {
    const response = await ozonPost<{
      cursor?: string;
      items?: { offer_id?: string; stocks?: { sku?: number; present?: number; reserved?: number }[] }[];
    }>(credentials, "/v4/product/info/stocks", {
      cursor,
      filter: { visibility: "ALL" },
      limit: 100,
    });
    for (const item of response.items ?? []) {
      let present = 0;
      let reserved = 0;
      let sku = "";
      for (const row of item.stocks ?? []) {
        present += row.present ?? 0;
        reserved += row.reserved ?? 0;
        if (row.sku) sku = String(row.sku);
      }
      const value = { present, reserved };
      if (sku) stocks.set(sku, value);
      if (item.offer_id) stocks.set(item.offer_id, value);
    }
    cursor = response.cursor ?? "";
    if (!cursor || (response.items ?? []).length === 0) break;
  }
  return stocks;
}

async function saveProducts(shopId: string, products: LoadedProduct[]) {
  for (const product of products) {
    await sql(
      `insert into products (shop_id, sku, offer_id, name, price, stock, reserved, cost)
       values ($1, $2, $3, $4, $5, $6, $7, null)
       on conflict (shop_id, sku) do update set
         offer_id = excluded.offer_id,
         name = excluded.name,
         price = excluded.price,
         stock = excluded.stock,
         reserved = excluded.reserved`,
      [shopId, product.sku, product.offerId, product.name, product.price, product.stock, product.reserved],
    );
  }
  await sql(
    `insert into products (shop_id, sku, offer_id, name, price, stock, reserved, cost)
     values ($1, $2, $3, $4, 0, 0, 0, 0)
     on conflict (shop_id, sku) do nothing`,
    [shopId, SHOP_SKU, "—", "Начисления без привязки к товару"],
  );
}

async function loadAnalytics(credentials: { clientId: string; apiKey: string }, from: string, to: string) {
  const metrics = ["revenue", "ordered_units", "returns"];
  const byDay = new Map<string, Map<string, { units: number; revenue: number; returnsUnits: number }>>();
  let offset = 0;
  for (let page = 0; page < 10; page += 1) {
    let response: {
      result?: { data?: { dimensions?: { id?: string; name?: string }[]; metrics?: number[] }[] };
    };
    try {
      response = await ozonPost(credentials, "/v1/analytics/data", {
        date_from: from,
        date_to: to,
        metrics,
        dimension: ["day", "sku"],
        filters: [],
        limit: 1000,
        offset,
      });
    } catch (error) {
      if (page === 0 && error instanceof OzonError) {
        response = await ozonPost(credentials, "/v1/analytics/data", {
          date_from: from,
          date_to: to,
          metrics: ["revenue", "ordered_units"],
          dimension: ["day", "sku"],
          filters: [],
          limit: 1000,
          offset,
        });
        metrics.splice(0, metrics.length, "revenue", "ordered_units");
      } else {
        throw error;
      }
    }
    const rows = response.result?.data ?? [];
    for (const row of rows) {
      const day = row.dimensions?.[0]?.id ?? "";
      const sku = row.dimensions?.[1]?.id ?? "";
      if (!day || !sku) continue;
      const dayMap = byDay.get(day) ?? new Map();
      dayMap.set(sku, {
        revenue: row.metrics?.[0] ?? 0,
        units: row.metrics?.[1] ?? 0,
        returnsUnits: row.metrics?.[2] ?? 0,
      });
      byDay.set(day, dayMap);
    }
    if (rows.length < 1000) break;
    offset += rows.length;
  }
  return byDay;
}

async function loadAccrualTypes(credentials: { clientId: string; apiKey: string }) {
  const response = await ozonPost<{ accrual_types?: { id?: number; name?: string; description?: string }[] }>(
    credentials,
    "/v1/finance/accrual/types",
    {},
  );
  const map = new Map<number, string>();
  for (const item of response.accrual_types ?? []) {
    if (item.id) map.set(item.id, `${item.name ?? ""} ${item.description ?? ""}`);
  }
  return map;
}

async function applyAccruals(
  credentials: { clientId: string; apiKey: string },
  day: string,
  types: Map<number, string>,
  bySku: Map<string, DaySku>,
  fillSales: boolean,
) {
  let lastId = "";
  for (let page = 0; page < 15; page += 1) {
    const response = await ozonPost<{ accruals?: Accrual[]; last_id?: string }>(credentials, "/v1/finance/accrual/by-day", {
      date: day,
      last_id: lastId,
    });
    for (const accrual of response.accruals ?? []) {
      applyOne(accrual, types, bySku, fillSales);
    }
    const next = response.last_id ?? "";
    if (!next || next === lastId || (response.accruals ?? []).length === 0) break;
    lastId = next;
  }
}

type Accrual = {
  accrued_category?: string;
  total_amount?: unknown;
  posting?: {
    products?: {
      sku?: number;
      commission?: { sale_amount?: unknown; commission?: unknown; sale_commission?: unknown };
      delivery?: { total_accrued?: unknown; services?: { type_id?: number; accrued?: unknown }[] };
    }[];
  };
  item_fees?: { fees?: { sku?: number; fees?: { type_id?: number; accrued?: unknown }[] }[] };
  non_item_fee?: { type_id?: number; accrued?: unknown };
  container_fees?: { fees?: { type_id?: number; accrued?: unknown }[] };
};

function addFee(target: DaySku, kind: ReturnType<typeof classify>, amount: number) {
  const value = Math.abs(amount);
  if (kind === "ads") target.ads += value;
  else if (kind === "logistics") target.logistics += value;
  else if (kind === "commission") target.commission += value;
  else if (kind === "returns") target.returnsAmount += value;
  else target.otherFees += value;
}

function applyOne(accrual: Accrual, types: Map<number, string>, bySku: Map<string, DaySku>, fillSales: boolean) {
  for (const product of accrual.posting?.products ?? []) {
    const sku = product.sku ? String(product.sku) : SHOP_SKU;
    const target = bucket(bySku, sku);
    const sale = moneyAmount(product.commission?.sale_amount);
    if (fillSales && sale > 0) {
      target.revenue += sale;
      target.units += 1;
    }
    if (sale < 0) {
      target.returnsAmount += Math.abs(sale);
      target.returnsUnits += 1;
    }
    const commission = moneyAmount(product.commission?.commission ?? product.commission?.sale_commission);
    if (commission !== 0) target.commission += Math.abs(commission);
    const delivery = moneyAmount(product.delivery?.total_accrued);
    if (delivery !== 0) target.logistics += Math.abs(delivery);
    else {
      for (const service of product.delivery?.services ?? []) {
        target.logistics += Math.abs(moneyAmount(service.accrued));
      }
    }
  }

  for (const item of accrual.item_fees?.fees ?? []) {
    const target = bucket(bySku, item.sku ? String(item.sku) : SHOP_SKU);
    for (const fee of item.fees ?? []) {
      addFee(target, classify(types.get(fee.type_id ?? 0) ?? ""), moneyAmount(fee.accrued));
    }
  }

  if (accrual.non_item_fee) {
    const target = bucket(bySku, SHOP_SKU);
    addFee(target, classify(types.get(accrual.non_item_fee.type_id ?? 0) ?? ""), moneyAmount(accrual.non_item_fee.accrued));
  }

  for (const fee of accrual.container_fees?.fees ?? []) {
    const target = bucket(bySku, SHOP_SKU);
    addFee(target, classify(types.get(fee.type_id ?? 0) ?? "логистика"), moneyAmount(fee.accrued));
  }

  if ((accrual.posting?.products ?? []).length === 0 && (accrual.item_fees?.fees ?? []).length === 0 && !accrual.non_item_fee) {
    const amount = moneyAmount(accrual.total_amount);
    if (amount < 0) bucket(bySku, SHOP_SKU).otherFees += Math.abs(amount);
  }
}

async function replaceDay(shopId: string, day: string, bySku: Map<string, DaySku>) {
  await sql(`delete from daily_metrics where shop_id = $1 and day = $2::date`, [shopId, day]);
  for (const [sku, row] of bySku) {
    await sql(
      `insert into products (shop_id, sku, offer_id, name, price, stock, reserved, cost)
       values ($1, $2, $2, $3, 0, 0, 0, null)
       on conflict (shop_id, sku) do nothing`,
      [shopId, sku, sku === SHOP_SKU ? "Начисления без привязки к товару" : `SKU ${sku}`],
    );
    await sql(
      `insert into daily_metrics
        (shop_id, day, sku, units, revenue, returns_units, returns_amount, commission, logistics, ads, other_fees)
       values ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        shopId,
        day,
        sku,
        Math.round(row.units),
        row.revenue,
        Math.round(row.returnsUnits),
        row.returnsAmount,
        row.commission,
        row.logistics,
        row.ads,
        row.otherFees,
      ],
    );
  }
}
