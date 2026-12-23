import { addDays, daysBetween } from "./dates";
import { pct, rub, num } from "./money";
import { dailyReport, productReport, sumProducts, type Period, type ProductRow } from "./reports";

export type AnalystAnswer = {
  text: string;
  engine: "rules" | "model";
};

function periodFromQuestion(question: string, fallback: Period): Period {
  const text = question.toLowerCase();
  const span = daysBetween(fallback.from, fallback.to) + 1;
  if (/сегодня/.test(text)) return { from: fallback.to, to: fallback.to };
  if (/вчера/.test(text)) return { from: fallback.to, to: fallback.to };
  if (/7\s*дн|недел/.test(text)) return { from: addDays(fallback.to, -6), to: fallback.to };
  if (/14\s*дн|две недел/.test(text)) return { from: addDays(fallback.to, -13), to: fallback.to };
  if (/месяц|30\s*дн/.test(text)) return { from: addDays(fallback.to, -29), to: fallback.to };
  if (span > 0) return fallback;
  return fallback;
}

function matchProducts(question: string, rows: ProductRow[]): ProductRow[] {
  const text = question.toLowerCase();
  return rows.filter((row) => {
    if (row.sku === "_shop") return false;
    const name = row.name.toLowerCase();
    const offer = row.offerId.toLowerCase();
    return text.includes(offer) || text.includes(row.sku) || name.split(/\s+/).some((word) => word.length > 4 && text.includes(word));
  });
}

function line(row: ProductRow): string {
  const cost = row.cost === null ? "себестоимость не задана" : `себестоимость ${rub(row.cost)}`;
  return `${row.name}: выручка ${rub(row.revenue)}, прибыль ${rub(row.profit)}, маржа ${pct(row.margin)}, продано ${num(row.units)} шт, остаток ${num(row.stock)}, ${cost}`;
}

export async function answerFromData(shopId: string, question: string, fallback: Period): Promise<string> {
  const period = periodFromQuestion(question, fallback);
  const products = await productReport(shopId, period);
  const totals = sumProducts(products);
  const days = await dailyReport(shopId, period);
  const text = question.toLowerCase();
  const named = matchProducts(question, products);
  const real = products.filter((row) => row.sku !== "_shop");

  if (totals.revenue === 0 && totals.units === 0) {
    return `За период ${period.from} — ${period.to} в сохранённых данных нет продаж. Если магазин только что подключён, запустите синхронизацию.`;
  }

  const header = `Период ${period.from} — ${period.to}.`;

  if (named.length > 0 && !/почему|упал|сниз/.test(text)) {
    return [header, ...named.slice(0, 4).map(line)].join("\n");
  }

  if (/почему|упал|сниз|просел/.test(text)) {
    const half = Math.max(1, Math.floor(days.length / 2));
    const first = days.slice(0, half);
    const second = days.slice(half);
    const sum = (rows: typeof days, key: "revenue" | "units" | "profit") => rows.reduce((acc, row) => acc + row[key], 0);
    const rev1 = sum(first, "revenue");
    const rev2 = sum(second, "revenue");
    const delta = rev1 > 0 ? ((rev2 - rev1) / rev1) * 100 : 0;
    const ranked = [...real].sort((a, b) => a.revenue - b.revenue);
    const weak = [...real].sort((a, b) => b.returnsUnits - a.returnsUnits)[0];
    const empty = real.filter((row) => row.stock <= 0);
    const parts = [
      header,
      `Выручка второй половины периода ${rub(rev2)}, первой — ${rub(rev1)}. Изменение ${pct(delta)}.`,
      `Прибыль за период ${rub(totals.profit)}, маржа ${pct(totals.margin)}.`,
    ];
    if (empty.length > 0) {
      parts.push(`Нет остатка у товаров, которые продавались: ${empty.map((row) => row.name).join(", ")}. Это прямой кандидат на просадку заказов.`);
    }
    if (weak && weak.returnsUnits > 0) {
      parts.push(`Больше всего возвратов у «${weak.name}»: ${num(weak.returnsUnits)} шт на ${rub(weak.returnsAmount)}.`);
    }
    const adsHeavy = [...real].sort((a, b) => b.ads / Math.max(b.revenue, 1) - a.ads / Math.max(a.revenue, 1))[0];
    if (adsHeavy && adsHeavy.revenue > 0 && adsHeavy.ads / adsHeavy.revenue > 0.12) {
      parts.push(`У «${adsHeavy.name}» реклама съедает ${pct((adsHeavy.ads / adsHeavy.revenue) * 100)} выручки.`);
    }
    parts.push(`Самые слабые по выручке: ${ranked.slice(0, 3).map((row) => row.name).join(", ")}.`);
    parts.push("Это разбор сохранённых цифр магазина, а не догадка о рынке.");
    return parts.join("\n");
  }

  if (/остат|законч|дефицит|склад|постав/.test(text)) {
    const risk = real
      .filter((row) => row.stock <= 5 || (row.daysCover !== null && row.daysCover < 10))
      .sort((a, b) => (a.daysCover ?? 999) - (b.daysCover ?? 999));
    if (risk.length === 0) return `${header} Критичных остатков нет: у товаров больше нескольких дней запаса при текущем темпе продаж.`;
    return [
      header,
      "Товары с коротким запасом:",
      ...risk.slice(0, 8).map((row) => {
        const cover = row.daysCover === null ? "продаж не было" : `хватит примерно на ${row.daysCover.toFixed(0)} дн.`;
        return `${row.name}: остаток ${num(row.stock)}, ${cover}`;
      }),
    ].join("\n");
  }

  if (/возврат/.test(text)) {
    const top = [...real].sort((a, b) => b.returnsAmount - a.returnsAmount).slice(0, 5);
    return [
      header,
      `Возвраты: ${num(totals.returnsUnits)} шт на ${rub(totals.returnsAmount)}.`,
      ...top.map((row) => `${row.name}: ${num(row.returnsUnits)} шт, ${rub(row.returnsAmount)}`),
    ].join("\n");
  }

  if (/реклам|дрр/.test(text)) {
    const share = totals.revenue > 0 ? (totals.ads / totals.revenue) * 100 : 0;
    const top = [...real].sort((a, b) => b.ads - a.ads).slice(0, 5);
    return [
      header,
      `Реклама ${rub(totals.ads)}, это ${pct(share)} выручки.`,
      ...top.map((row) => `${row.name}: реклама ${rub(row.ads)}, выручка ${rub(row.revenue)}`),
    ].join("\n");
  }

  if (/комисс|логист|удерж|расход/.test(text)) {
    return [
      header,
      `Комиссия ${rub(totals.commission)}.`,
      `Логистика ${rub(totals.logistics)}.`,
      `Реклама ${rub(totals.ads)}.`,
      `Прочие удержания ${rub(totals.otherFees)}.`,
      `Возвраты ${rub(totals.returnsAmount)}.`,
    ].join("\n");
  }

  if (/убыт|минус|отриц/.test(text)) {
    const bad = real.filter((row) => row.profit < 0).sort((a, b) => a.profit - b.profit);
    if (bad.length === 0) return `${header} Убыточных товаров за период нет. Прибыль магазина ${rub(totals.profit)}.`;
    return [header, "Товары с отрицательной прибылью:", ...bad.slice(0, 8).map(line)].join("\n");
  }

  if (/топ|лучш|прибыл|марж|юнит/.test(text)) {
    const top = [...real].sort((a, b) => b.profit - a.profit).slice(0, 5);
    const low = [...real].sort((a, b) => a.margin - b.margin).slice(0, 3);
    return [
      header,
      `Прибыль магазина ${rub(totals.profit)}, маржа ${pct(totals.margin)}, выручка ${rub(totals.revenue)}.`,
      "Самые прибыльные:",
      ...top.map(line),
      "Самая низкая маржа:",
      ...low.map((row) => `${row.name}: ${pct(row.margin)}`),
      totals.missingCostUnits > 0
        ? `Для ${num(totals.missingCostUnits)} проданных штук не задана себестоимость, прибыль по ним завышена.`
        : "Себестоимость задана, прибыль учитывает закупку.",
    ].join("\n");
  }

  const best = [...real].sort((a, b) => b.profit - a.profit)[0];
  return [
    header,
    `Выручка ${rub(totals.revenue)}, возвраты ${rub(totals.returnsAmount)}.`,
    `Комиссия ${rub(totals.commission)}, логистика ${rub(totals.logistics)}, реклама ${rub(totals.ads)}, прочие ${rub(totals.otherFees)}.`,
    `Себестоимость ${rub(totals.cogs)}. Прибыль ${rub(totals.profit)}, маржа ${pct(totals.margin)}.`,
    best ? `Больше всего прибыли дал товар «${best.name}»: ${rub(best.profit)}.` : "",
    "Можно спросить про падение продаж, остатки, возвраты, рекламу или конкретный товар.",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function shopSnapshot(shopId: string, period: Period): Promise<string> {
  const products = await productReport(shopId, period);
  const totals = sumProducts(products);
  const days = await dailyReport(shopId, period);
  return JSON.stringify({
    period,
    totals,
    days: days.slice(-14),
    products: products.slice(0, 30).map((row) => ({
      sku: row.sku,
      offerId: row.offerId,
      name: row.name,
      price: row.price,
      cost: row.cost,
      stock: row.stock,
      units: row.units,
      revenue: row.revenue,
      returnsUnits: row.returnsUnits,
      returnsAmount: row.returnsAmount,
      commission: row.commission,
      logistics: row.logistics,
      ads: row.ads,
      profit: row.profit,
      margin: row.margin,
      daysCover: row.daysCover,
    })),
  });
}
