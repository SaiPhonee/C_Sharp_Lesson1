import { addDays, eachDay, moscowToday } from "./dates";
import { sql } from "./db";

type DemoProduct = {
  sku: string;
  offerId: string;
  name: string;
  price: number;
  cost: number;
  stock: number;
  baseUnits: number;
  commissionRate: number;
  logistics: number;
  adsRate: number;
  returnRate: number;
  trend: number;
};

const PRODUCTS: DemoProduct[] = [
  { sku: "1001001", offerId: "TR-450", name: "Термокружка Север 450 мл", price: 1290, cost: 420, stock: 86, baseUnits: 7, commissionRate: 0.18, logistics: 92, adsRate: 0.06, returnRate: 0.04, trend: 0.004 },
  { sku: "1001002", offerId: "PL-150", name: "Плед флисовый 150×200", price: 2490, cost: 780, stock: 34, baseUnits: 4, commissionRate: 0.2, logistics: 140, adsRate: 0.05, returnRate: 0.03, trend: 0.01 },
  { sku: "1001003", offerId: "ORG-01", name: "Органайзер кухонный", price: 890, cost: 310, stock: 120, baseUnits: 6, commissionRate: 0.17, logistics: 78, adsRate: 0.16, returnRate: 0.05, trend: -0.002 },
  { sku: "1001004", offerId: "AB-TWS", name: "Наушники AirBeat", price: 3990, cost: 1680, stock: 0, baseUnits: 5, commissionRate: 0.22, logistics: 110, adsRate: 0.12, returnRate: 0.11, trend: -0.02 },
  { sku: "1001005", offerId: "LP-22", name: "Лампа настольная Лён", price: 1890, cost: 640, stock: 41, baseUnits: 3, commissionRate: 0.19, logistics: 125, adsRate: 0.07, returnRate: 0.04, trend: 0.003 },
  { sku: "1001006", offerId: "BP-18", name: "Рюкзак городской 18 л", price: 3490, cost: 1100, stock: 18, baseUnits: 3, commissionRate: 0.21, logistics: 150, adsRate: 0.08, returnRate: 0.06, trend: 0.002 },
  { sku: "1001007", offerId: "BX-5", name: "Набор контейнеров, 5 шт", price: 990, cost: 290, stock: 64, baseUnits: 5, commissionRate: 0.16, logistics: 95, adsRate: 0.04, returnRate: 0.03, trend: 0.001 },
  { sku: "1001008", offerId: "TW-70", name: "Полотенце банное 70×140", price: 790, cost: 260, stock: 9, baseUnits: 4, commissionRate: 0.15, logistics: 70, adsRate: 0.03, returnRate: 0.02, trend: -0.006 },
  { sku: "1001009", offerId: "CF-1", name: "Кофе в зёрнах, 1 кг", price: 1690, cost: 890, stock: 52, baseUnits: 6, commissionRate: 0.14, logistics: 85, adsRate: 0.09, returnRate: 0.02, trend: 0.006 },
  { sku: "1001010", offerId: "SL-14", name: "Чехол для ноутбука 14", price: 1290, cost: 380, stock: 27, baseUnits: 3, commissionRate: 0.18, logistics: 88, adsRate: 0.05, returnRate: 0.07, trend: 0 },
  { sku: "1001011", offerId: "HM-M", name: "Увлажнитель воздуха Mini", price: 2790, cost: 1320, stock: 14, baseUnits: 2, commissionRate: 0.2, logistics: 160, adsRate: 0.14, returnRate: 0.08, trend: -0.008 },
  { sku: "1001012", offerId: "CD-01", name: "Свеча ароматическая Кедр", price: 690, cost: 180, stock: 140, baseUnits: 8, commissionRate: 0.15, logistics: 62, adsRate: 0.05, returnRate: 0.03, trend: 0.005 },
];

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function unitNoise(seed: string): number {
  return (hash(seed) % 1000) / 1000;
}

export async function seedDemoShop(shopId: string): Promise<void> {
  const to = addDays(moscowToday(), -1);
  const from = addDays(to, -59);
  const days = eachDay(from, to);

  for (const product of PRODUCTS) {
    await sql(
      `insert into products (shop_id, sku, offer_id, name, price, stock, reserved, cost)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (shop_id, sku) do update set
         offer_id = excluded.offer_id,
         name = excluded.name,
         price = excluded.price,
         stock = excluded.stock,
         reserved = excluded.reserved,
         cost = coalesce(products.cost, excluded.cost)`,
      [shopId, product.sku, product.offerId, product.name, product.price, product.stock, product.stock === 0 ? 0 : 2, product.cost],
    );
  }

  for (const [index, day] of days.entries()) {
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const weekend = weekday === 0 || weekday === 6 ? 0.78 : 1;
    for (const product of PRODUCTS) {
      const recent = index >= days.length - 14;
      let units = Math.max(
        0,
        Math.round(product.baseUnits * weekend * (1 + product.trend * index) * (0.75 + unitNoise(`${day}:${product.sku}`) * 0.5)),
      );
      if (product.sku === "1001004" && recent) units = Math.max(0, Math.round(units * 0.25));
      if (product.sku === "1001008" && recent) units = Math.max(0, units - 1);
      const returnsUnits = units > 0 && unitNoise(`ret:${day}:${product.sku}`) < product.returnRate ? 1 : 0;
      const revenue = units * product.price;
      const returnsAmount = returnsUnits * product.price;
      const sold = Math.max(0, units - returnsUnits);
      const commission = revenue * product.commissionRate;
      const logistics = units * product.logistics + returnsUnits * product.logistics * 0.6;
      const ads = revenue * product.adsRate;
      const other = units * 12;
      await sql(
        `insert into daily_metrics
          (shop_id, day, sku, units, revenue, returns_units, returns_amount, commission, logistics, ads, other_fees)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         on conflict (shop_id, day, sku) do nothing`,
        [shopId, day, product.sku, sold + returnsUnits, revenue, returnsUnits, returnsAmount, commission, logistics, ads, other],
      );
    }
  }

  await sql(
    `update shops set last_sync_at = now(), last_sync_status = $2, last_sync_error = null where id = $1`,
    [shopId, "demo"],
  );
}
