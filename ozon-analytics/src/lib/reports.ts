import { sql } from "./db";
import { toNumber } from "./money";

export type Period = { from: string; to: string };

export type Totals = {
  units: number;
  revenue: number;
  returnsUnits: number;
  returnsAmount: number;
  commission: number;
  logistics: number;
  ads: number;
  otherFees: number;
  cogs: number;
  missingCostUnits: number;
  profit: number;
  margin: number;
  payout: number;
};

export type ProductRow = Totals & {
  sku: string;
  offerId: string;
  name: string;
  price: number;
  stock: number;
  cost: number | null;
  daysCover: number | null;
};

export type DayRow = {
  day: string;
  revenue: number;
  profit: number;
  units: number;
};

function emptyTotals(): Totals {
  return {
    units: 0,
    revenue: 0,
    returnsUnits: 0,
    returnsAmount: 0,
    commission: 0,
    logistics: 0,
    ads: 0,
    otherFees: 0,
    cogs: 0,
    missingCostUnits: 0,
    profit: 0,
    margin: 0,
    payout: 0,
  };
}

function finish(totals: Totals): Totals {
  const fees = totals.commission + totals.logistics + totals.ads + totals.otherFees;
  totals.payout = totals.revenue - totals.returnsAmount - fees;
  totals.profit = totals.payout - totals.cogs;
  const netRevenue = totals.revenue - totals.returnsAmount;
  totals.margin = netRevenue > 0 ? (totals.profit / netRevenue) * 100 : 0;
  return totals;
}

type MetricRow = {
  sku: string;
  offer_id: string;
  name: string;
  price: string;
  stock: number;
  cost: string | null;
  units: string;
  revenue: string;
  returns_units: string;
  returns_amount: string;
  commission: string;
  logistics: string;
  ads: string;
  other_fees: string;
};

export async function productReport(shopId: string, period: Period): Promise<ProductRow[]> {
  const rows = await sql<MetricRow>(
    `select p.sku, p.offer_id, p.name, p.price::text, p.stock, p.cost::text,
            coalesce(sum(m.units), 0)::text as units,
            coalesce(sum(m.revenue), 0)::text as revenue,
            coalesce(sum(m.returns_units), 0)::text as returns_units,
            coalesce(sum(m.returns_amount), 0)::text as returns_amount,
            coalesce(sum(m.commission), 0)::text as commission,
            coalesce(sum(m.logistics), 0)::text as logistics,
            coalesce(sum(m.ads), 0)::text as ads,
            coalesce(sum(m.other_fees), 0)::text as other_fees
     from products p
     left join daily_metrics m
       on m.shop_id = p.shop_id and m.sku = p.sku and m.day >= $2::date and m.day <= $3::date
     where p.shop_id = $1
     group by p.sku, p.offer_id, p.name, p.price, p.stock, p.cost
     order by coalesce(sum(m.revenue), 0) desc`,
    [shopId, period.from, period.to],
  );

  const span = Math.max(1, Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86400000) + 1);

  return rows.map((row) => {
    const units = toNumber(row.units);
    const returnsUnits = toNumber(row.returns_units);
    const netUnits = Math.max(0, units - returnsUnits);
    const cost = row.cost === null ? null : toNumber(row.cost);
    const totals = finish({
      ...emptyTotals(),
      units,
      revenue: toNumber(row.revenue),
      returnsUnits,
      returnsAmount: toNumber(row.returns_amount),
      commission: toNumber(row.commission),
      logistics: toNumber(row.logistics),
      ads: toNumber(row.ads),
      otherFees: toNumber(row.other_fees),
      cogs: cost === null ? 0 : netUnits * cost,
      missingCostUnits: cost === null ? netUnits : 0,
    });
    const daily = units / span;
    return {
      ...totals,
      sku: row.sku,
      offerId: row.offer_id,
      name: row.name,
      price: toNumber(row.price),
      stock: row.stock,
      cost,
      daysCover: daily > 0 ? row.stock / daily : null,
    };
  });
}

export function sumProducts(rows: ProductRow[]): Totals {
  const totals = emptyTotals();
  for (const row of rows) {
    totals.units += row.units;
    totals.revenue += row.revenue;
    totals.returnsUnits += row.returnsUnits;
    totals.returnsAmount += row.returnsAmount;
    totals.commission += row.commission;
    totals.logistics += row.logistics;
    totals.ads += row.ads;
    totals.otherFees += row.otherFees;
    totals.cogs += row.cogs;
    totals.missingCostUnits += row.missingCostUnits;
  }
  return finish(totals);
}

export async function dailyReport(shopId: string, period: Period): Promise<DayRow[]> {
  const rows = await sql<{
    day: string;
    revenue: string;
    returns_amount: string;
    commission: string;
    logistics: string;
    ads: string;
    other_fees: string;
    units: string;
    cogs: string;
  }>(
    `select m.day::text as day,
            coalesce(sum(m.revenue), 0)::text as revenue,
            coalesce(sum(m.returns_amount), 0)::text as returns_amount,
            coalesce(sum(m.commission), 0)::text as commission,
            coalesce(sum(m.logistics), 0)::text as logistics,
            coalesce(sum(m.ads), 0)::text as ads,
            coalesce(sum(m.other_fees), 0)::text as other_fees,
            coalesce(sum(m.units), 0)::text as units,
            coalesce(sum(greatest(m.units - m.returns_units, 0) * coalesce(p.cost, 0)), 0)::text as cogs
     from daily_metrics m
     left join products p on p.shop_id = m.shop_id and p.sku = m.sku
     where m.shop_id = $1 and m.day >= $2::date and m.day <= $3::date
     group by m.day
     order by m.day`,
    [shopId, period.from, period.to],
  );
  return rows.map((row) => {
    const revenue = toNumber(row.revenue);
    const payout =
      revenue -
      toNumber(row.returns_amount) -
      toNumber(row.commission) -
      toNumber(row.logistics) -
      toNumber(row.ads) -
      toNumber(row.other_fees);
    return {
      day: row.day.slice(0, 10),
      revenue,
      profit: payout - toNumber(row.cogs),
      units: toNumber(row.units),
    };
  });
}

export async function shopHasMetrics(shopId: string): Promise<boolean> {
  const rows = await sql<{ count: string }>(
    `select count(*)::text as count from daily_metrics where shop_id = $1`,
    [shopId],
  );
  return Number(rows[0]?.count ?? 0) > 0;
}
