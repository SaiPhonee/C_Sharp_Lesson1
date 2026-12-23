"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

type Shop = {
  id: string;
  name: string;
  mode: string;
  client_id_hint: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_sync_error: string | null;
};

type Session = {
  name: string;
  email: string;
  role: string;
  simulated: boolean;
  period: { from: string; to: string };
  model: string | null;
  ozonSecretsReady: boolean;
  permissions: Record<string, boolean>;
  shops: Shop[];
};

type Totals = {
  units: number;
  revenue: number;
  returnsAmount: number;
  commission: number;
  logistics: number;
  ads: number;
  otherFees: number;
  cogs: number;
  profit: number;
  margin: number;
  missingCostUnits: number;
  payout: number;
};

type Product = Totals & {
  sku: string;
  offerId: string;
  name: string;
  price: number;
  stock: number;
  cost: number | null;
  daysCover: number | null;
  returnsUnits: number;
};

type Day = { day: string; revenue: number; profit: number; units: number };

const ROLE: Record<string, string> = {
  owner: "Владелец",
  admin: "Администратор",
  manager: "Менеджер",
  analyst: "Аналитик",
  viewer: "Наблюдатель",
};

const VIEWS = [
  ["overview", "Обзор"],
  ["pnl", "Прибыль"],
  ["products", "Товары"],
  ["stocks", "Остатки"],
  ["chat", "Вопрос"],
  ["costs", "Себестоимость"],
  ["team", "Команда"],
  ["audit", "Журнал"],
  ["settings", "Магазин"],
] as const;

type View = (typeof VIEWS)[number][0];

function rub(value: number) {
  return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 }).format(Math.round(value || 0));
}

function pct(value: number) {
  return `${(value || 0).toFixed(1).replace(".", ",")}%`;
}

function shift(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Запрос не выполнился");
  return data as T;
}

export function Cabinet() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>("overview");
  const [shopId, setShopId] = useState("");
  const [period, setPeriod] = useState({ from: "", to: "" });
  const [span, setSpan] = useState(30);

  async function reloadSession() {
    const data = await api<Session>("/api/session");
    setSession(data);
    setShopId((current) => current || data.shops[0]?.id || "");
    setPeriod((current) => (current.from ? current : data.period));
    return data;
  }

  useEffect(() => {
    reloadSession().catch((err: Error) => setError(err.message));
  }, []);

  const shop = session?.shops.find((item) => item.id === shopId) ?? session?.shops[0];

  function applySpan(days: number) {
    if (!period.to) return;
    setSpan(days);
    setPeriod({ from: shift(period.to, -(days - 1)), to: period.to });
  }

  if (error && !session) {
    return (
      <main className="main">
        <h1>Маржа</h1>
        <p className="error">{error}</p>
      </main>
    );
  }

  if (!session || !shop || !period.from) {
    return (
      <main className="main">
        <p className="muted">Открываю кабинет…</p>
      </main>
    );
  }

  const nav = VIEWS.filter(([id]) => {
    if (id === "chat") return session.permissions.chat;
    if (id === "costs") return session.permissions.costs;
    if (id === "team") return session.permissions.team;
    if (id === "audit") return session.permissions.audit;
    return true;
  });

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <strong>Маржа</strong>
          <span>аналитика Ozon</span>
        </div>
        <nav className="nav">
          {nav.map(([id, label]) => (
            <button key={id} className={view === id ? "active" : ""} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          {session.name}
          <br />
          {ROLE[session.role] ?? session.role}
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          <div>
            <h1>{VIEWS.find(([id]) => id === view)?.[1]}</h1>
            <p className="lead">{shop.name}</p>
          </div>
          <div className="toolbar">
            <select value={shop.id} onChange={(event) => setShopId(event.target.value)}>
              {session.shops.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {[7, 14, 30].map((days) => (
              <button key={days} className={`chip ${span === days ? "active" : ""}`} onClick={() => applySpan(days)}>
                {days} дн.
              </button>
            ))}
          </div>
        </div>
        {session.simulated && (
          <div className="banner">Локальный просмотр: вход показан от имени учебного пользователя Dev Viewer, это не настоящий аккаунт.</div>
        )}
        {shop.mode === "demo" && (
          <div className="banner">Сейчас открыт демо-магазин с примерными цифрами. Подключите свой кабинет Ozon в разделе «Магазин».</div>
        )}
        {error && <p className="error">{error}</p>}
        {view === "overview" && <Overview shopId={shop.id} period={period} />}
        {view === "pnl" && <Pnl shopId={shop.id} period={period} />}
        {view === "products" && <Products shopId={shop.id} period={period} />}
        {view === "stocks" && <Stocks shopId={shop.id} period={period} />}
        {view === "chat" && <Chat shopId={shop.id} period={period} model={session.model} />}
        {view === "costs" && <Costs shopId={shop.id} period={period} />}
        {view === "team" && <Team />}
        {view === "audit" && <Audit />}
        {view === "settings" && (
          <Settings
            session={session}
            shop={shop}
            onChanged={async () => {
              const data = await reloadSession();
              const live = data.shops.find((item) => item.mode === "live");
              if (live) setShopId(live.id);
            }}
          />
        )}
      </main>
    </div>
  );
}

function useReport(shopId: string, period: { from: string; to: string }) {
  const [data, setData] = useState<{ totals: Totals; days: Day[]; top: Product[]; risks: Product[]; products?: Product[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setData(null);
    api<{ totals: Totals; days: Day[]; top: Product[]; risks: Product[] }>(
      `/api/dashboard?shopId=${shopId}&from=${period.from}&to=${period.to}`,
    )
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, [shopId, period.from, period.to]);
  return { data, error };
}

function Overview({ shopId, period }: { shopId: string; period: { from: string; to: string } }) {
  const { data, error } = useReport(shopId, period);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Считаю показатели…</p>;
  const { totals } = data;
  return (
    <div className="stack">
      <div className="metrics">
        <Metric label="Выручка" value={rub(totals.revenue)} hint={`${totals.units} шт`} />
        <Metric label="Прибыль" value={rub(totals.profit)} hint={`маржа ${pct(totals.margin)}`} bad={totals.profit < 0} />
        <Metric label="К выплате после Ozon" value={rub(totals.payout)} hint="до себестоимости" />
        <Metric label="Возвраты" value={rub(totals.returnsAmount)} hint="сумма возвратов" bad={totals.returnsAmount > 0} />
      </div>
      {totals.missingCostUnits > 0 && (
        <div className="banner">Для {totals.missingCostUnits} проданных штук не задана себестоимость. Прибыль по ним пока без закупки.</div>
      )}
      <div className="grid-2">
        <section className="card">
          <strong>Выручка и прибыль по дням</strong>
          <Chart days={data.days} />
        </section>
        <section className="card stack">
          <strong>На что смотреть</strong>
          {data.risks.length === 0 && <p className="muted">Явных рисков по прибыли и остаткам нет.</p>}
          {data.risks.map((row) => (
            <div key={row.sku}>
              <div>{row.name}</div>
              <div className="small muted">
                прибыль {rub(row.profit)}, остаток {row.stock}
              </div>
            </div>
          ))}
        </section>
      </div>
      <section className="card">
        <strong>Лидеры по прибыли</strong>
        <ProductTable rows={data.top} />
      </section>
    </div>
  );
}

function Metric({ label, value, hint, bad }: { label: string; value: string; hint: string; bad?: boolean }) {
  return (
    <div className={`card metric ${bad ? "bad" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <em>{hint}</em>
    </div>
  );
}

function Chart({ days }: { days: Day[] }) {
  const width = 640;
  const height = 220;
  const max = Math.max(1, ...days.map((day) => Math.max(day.revenue, day.profit)));
  const points = (key: "revenue" | "profit") =>
    days
      .map((day, index) => {
        const x = days.length <= 1 ? 0 : (index / (days.length - 1)) * (width - 20) + 10;
        const y = height - 16 - (Math.max(day[key], 0) / max) * (height - 36);
        return `${x},${y}`;
      })
      .join(" ");
  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="График выручки и прибыли">
      <polyline fill="none" stroke="#0e6b52" strokeWidth="3" points={points("revenue")} />
      <polyline fill="none" stroke="#b4532a" strokeWidth="3" points={points("profit")} />
    </svg>
  );
}

function Pnl({ shopId, period }: { shopId: string; period: { from: string; to: string } }) {
  const { data, error } = useReport(shopId, period);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Собираю отчёт…</p>;
  const t = data.totals;
  const rows = [
    ["Выручка", t.revenue],
    ["Возвраты", -t.returnsAmount],
    ["Комиссия Ozon", -t.commission],
    ["Логистика", -t.logistics],
    ["Реклама", -t.ads],
    ["Прочие удержания", -t.otherFees],
    ["Себестоимость", -t.cogs],
    ["Прибыль", t.profit],
  ] as const;
  return (
    <div className="stack">
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <strong>
            Отчёт о прибыли, {period.from} — {period.to}
          </strong>
          <a className="btn" href={`/api/export?shopId=${shopId}&from=${period.from}&to=${period.to}`}>
            Скачать CSV
          </a>
        </div>
        <table>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <td>{label}</td>
                <td className={`num ${value < 0 ? "neg" : "pos"}`}>{rub(value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted">Маржа {pct(t.margin)} от выручки после возвратов. Прибыль = выплаты Ozon минус себестоимость проданных штук.</p>
      </section>
    </div>
  );
}

function Products({ shopId, period }: { shopId: string; period: { from: string; to: string } }) {
  const [rows, setRows] = useState<Product[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ products: Product[] }>(`/api/products?shopId=${shopId}&from=${period.from}&to=${period.to}`)
      .then((data) => setRows(data.products))
      .catch((err: Error) => setError(err.message));
  }, [shopId, period.from, period.to]);
  if (error) return <p className="error">{error}</p>;
  if (!rows) return <p className="muted">Загружаю товары…</p>;
  return (
    <section className="card">
      <ProductTable rows={rows} />
    </section>
  );
}

function ProductTable({ rows }: { rows: Product[] }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table>
        <thead>
          <tr>
            <th>Товар</th>
            <th className="num">Шт</th>
            <th className="num">Выручка</th>
            <th className="num">Прибыль</th>
            <th className="num">Маржа</th>
            <th className="num">Остаток</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.sku}>
              <td>
                {row.name}
                <div className="small muted">{row.offerId}</div>
              </td>
              <td className="num">{row.units}</td>
              <td className="num">{rub(row.revenue)}</td>
              <td className={`num ${row.profit < 0 ? "neg" : "pos"}`}>{rub(row.profit)}</td>
              <td className="num">{pct(row.margin)}</td>
              <td className="num">{row.stock}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Stocks({ shopId, period }: { shopId: string; period: { from: string; to: string } }) {
  const [rows, setRows] = useState<Product[] | null>(null);
  useEffect(() => {
    api<{ products: Product[] }>(`/api/products?shopId=${shopId}&from=${period.from}&to=${period.to}`).then((data) =>
      setRows(data.products.filter((row) => row.sku !== "_shop").sort((a, b) => (a.daysCover ?? 999) - (b.daysCover ?? 999))),
    );
  }, [shopId, period.from, period.to]);
  if (!rows) return <p className="muted">Считаю запас…</p>;
  return (
    <section className="card">
      <table>
        <thead>
          <tr>
            <th>Товар</th>
            <th className="num">Остаток</th>
            <th className="num">Хватит, дн.</th>
            <th className="num">Продано</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.sku}>
              <td>{row.name}</td>
              <td className={`num ${row.stock <= 3 ? "neg" : ""}`}>{row.stock}</td>
              <td className="num">{row.daysCover === null ? "—" : row.daysCover.toFixed(0)}</td>
              <td className="num">{row.units}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Chat({ shopId, period, model }: { shopId: string; period: { from: string; to: string }; model: string | null }) {
  const [messages, setMessages] = useState<{ role: string; content: string; engine: string }[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hints = useMemo(
    () => ["Почему могли упасть продажи?", "Какие товары убыточные?", "Что скоро закончится на складе?", "Сколько съедает реклама?"],
    [],
  );

  useEffect(() => {
    api<{ messages: { role: string; content: string; engine: string }[] }>(`/api/chat?shopId=${shopId}`)
      .then((data) => setMessages(data.messages))
      .catch((err: Error) => setError(err.message));
  }, [shopId]);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    setQuestion("");
    setMessages((current) => [...current, { role: "user", content: trimmed, engine: "" }]);
    try {
      const data = await api<{ answer: string; engine: string }>("/api/chat", {
        method: "POST",
        body: JSON.stringify({ shopId, question: trimmed, from: period.from, to: period.to }),
      });
      setMessages((current) => [...current, { role: "assistant", content: data.answer, engine: data.engine }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось получить ответ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat">
      <section className="card stack">
        <strong>Спросите своими словами</strong>
        <p className="small muted">
          {model
            ? `Ответ готовит модель ${model} по цифрам выбранного магазина.`
            : "Ключ нейросети ещё не задан, поэтому отвечает разбор по цифрам магазина. После ключа OpenAI или xAI ответ будет формулировать модель."}
        </p>
        {hints.map((hint) => (
          <button key={hint} className="ghost" onClick={() => ask(hint)}>
            {hint}
          </button>
        ))}
      </section>
      <section className="card stack">
        <div className="messages">
          {messages.length === 0 && <p className="muted">Например: «какая прибыль за 7 дней и какой товар тянет маржу вниз?»</p>}
          {messages.map((message, index) => (
            <div key={index} className={`bubble ${message.role}`}>
              {message.content}
            </div>
          ))}
        </div>
        {error && <p className="error">{error}</p>}
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void ask(question);
          }}
        >
          <textarea value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Вопрос по магазину" />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn" disabled={busy}>
              {busy ? "Считаю…" : "Спросить"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function Costs({ shopId, period }: { shopId: string; period: { from: string; to: string } }) {
  const [rows, setRows] = useState<Product[] | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    api<{ products: Product[] }>(`/api/products?shopId=${shopId}&from=${period.from}&to=${period.to}`)
      .then((data) => setRows(data.products.filter((row) => row.sku !== "_shop")))
      .catch((err: Error) => setMessage(err.message));
  }, [shopId, period.from, period.to]);
  if (!rows) return <p className="muted">Загружаю себестоимость…</p>;
  return (
    <section className="card">
      <p className="muted">Ozon не отдаёт закупочную цену. Укажите её здесь — прибыль пересчитается сразу.</p>
      {message && <p className="small">{message}</p>}
      <table>
        <thead>
          <tr>
            <th>Товар</th>
            <th className="num">Цена</th>
            <th>Себестоимость</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.sku}>
              <td>{row.name}</td>
              <td className="num">{rub(row.price)}</td>
              <td>
                <input
                  defaultValue={row.cost ?? ""}
                  inputMode="decimal"
                  onBlur={async (event) => {
                    const cost = Number(event.target.value.replace(",", "."));
                    if (!Number.isFinite(cost)) return;
                    try {
                      await api("/api/products", { method: "POST", body: JSON.stringify({ shopId, sku: row.sku, cost }) });
                      setMessage(`Сохранено: ${row.name}`);
                    } catch (err) {
                      setMessage(err instanceof Error ? err.message : "Не сохранилось");
                    }
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Team() {
  const [members, setMembers] = useState<{ id: string; email: string; name: string; role: string; status: string }[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("analyst");
  const [error, setError] = useState("");
  async function load() {
    const data = await api<{ members: typeof members }>("/api/team");
    setMembers(data.members);
  }
  useEffect(() => {
    api<{ members: typeof members }>("/api/team")
      .then((data) => setMembers(data.members))
      .catch((err: Error) => setError(err.message));
  }, []);
  return (
    <div className="stack">
      <section className="card">
        <form
          className="row"
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            try {
              await api("/api/team", { method: "POST", body: JSON.stringify({ email, role }) });
              setEmail("");
              await load();
            } catch (err) {
              setError(err instanceof Error ? err.message : "Не удалось пригласить");
            }
          }}
        >
          <input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="email коллеги" />
          <select value={role} onChange={(event) => setRole(event.target.value)}>
            <option value="admin">Администратор</option>
            <option value="manager">Менеджер</option>
            <option value="analyst">Аналитик</option>
            <option value="viewer">Наблюдатель</option>
          </select>
          <button className="btn">Пригласить</button>
        </form>
        <p className="small muted">Человек получит доступ, когда откроет сайт под этим email. Роль ограничивает отчёты, чат, ключ магазина и журнал.</p>
        {error && <p className="error">{error}</p>}
      </section>
      <section className="card">
        <table>
          <thead>
            <tr>
              <th>Человек</th>
              <th>Роль</th>
              <th>Статус</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.id}>
                <td>
                  {member.name}
                  <div className="small muted">{member.email}</div>
                </td>
                <td>{ROLE[member.role]}</td>
                <td>{member.status === "invited" ? "приглашён" : "в кабинете"}</td>
                <td>
                  {member.role !== "owner" && (
                    <button
                      className="ghost"
                      onClick={async () => {
                        await api("/api/team", { method: "PATCH", body: JSON.stringify({ id: member.id, disable: true }) });
                        await load();
                      }}
                    >
                      Отключить
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Audit() {
  const [rows, setRows] = useState<{ id: string; actor_name: string; action: string; detail: string; created_at: string }[]>([]);
  useEffect(() => {
    api<{ rows: typeof rows }>("/api/audit").then((data) => setRows(data.rows));
  }, []);
  const labels: Record<string, string> = {
    workspace_created: "Кабинет создан",
    invite_accepted: "Приглашение принято",
    member_invited: "Приглашение",
    member_disabled: "Доступ закрыт",
    member_role: "Роль изменена",
    cost_updated: "Себестоимость",
    shop_connected: "Магазин подключён",
    shop_synced: "Синхронизация",
    chat_question: "Вопрос",
    report_exported: "Выгрузка отчёта",
  };
  return (
    <section className="card">
      <table>
        <thead>
          <tr>
            <th>Когда</th>
            <th>Кто</th>
            <th>Действие</th>
            <th>Детали</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{new Date(row.created_at).toLocaleString("ru-RU")}</td>
              <td>{row.actor_name}</td>
              <td>{labels[row.action] ?? row.action}</td>
              <td>{row.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Settings({ session, shop, onChanged }: { session: Session; shop: Shop; onChanged: () => Promise<void> }) {
  const [name, setName] = useState("Мой магазин Ozon");
  const [clientId, setClientId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function connect(fromSecrets: boolean) {
    setBusy(true);
    setMessage("");
    try {
      await api("/api/shop", {
        method: "POST",
        body: JSON.stringify(fromSecrets ? { name, fromSecrets: true } : { name, clientId, apiKey }),
      });
      setApiKey("");
      setMessage("Магазин подключён. Запустите синхронизацию.");
      await onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Не удалось подключить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="card stack">
        <strong>Подключение кабинета Ozon</strong>
        <p className="muted">
          Ключ создаётся в кабинете продавца: Настройки → Seller API. Нужны права на чтение товаров, аналитики, отправлений и финансов. Ключ хранится на сервере в зашифрованном виде и в браузер не возвращается.
        </p>
        {session.permissions.connect ? (
          <>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Название магазина" />
            <input value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="Client-Id" />
            <input value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Api-Key" type="password" />
            <div className="row">
              <button className="btn" disabled={busy} onClick={() => connect(false)}>
                Подключить
              </button>
              {session.ozonSecretsReady && (
                <button className="ghost" disabled={busy} onClick={() => connect(true)}>
                  Взять ключи из секретов приложения
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="muted">Подключать магазин могут владелец и администратор.</p>
        )}
        {message && <p>{message}</p>}
      </section>
      <section className="card stack">
        <strong>{shop.name}</strong>
        <p className="muted">
          Режим: {shop.mode === "demo" ? "демо-данные" : "живой кабинет"}
          {shop.client_id_hint ? `, Client-Id ${shop.client_id_hint}` : ""}
        </p>
        <p className="small muted">
          Последняя синхронизация: {shop.last_sync_at ? new Date(shop.last_sync_at).toLocaleString("ru-RU") : "ещё не было"}
          {shop.last_sync_error ? `. Ошибка: ${shop.last_sync_error}` : ""}
        </p>
        {shop.mode === "live" && session.permissions.sync && (
          <button
            className="btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setMessage("Забираю товары, продажи и начисления за 30 дней. Это может занять пару минут.");
              try {
                const data = await api<{ detail: string }>("/api/shop", { method: "PUT", body: JSON.stringify({ shopId: shop.id }) });
                setMessage(data.detail);
                await onChanged();
              } catch (err) {
                setMessage(err instanceof Error ? err.message : "Синхронизация не удалась");
              } finally {
                setBusy(false);
              }
            }}
          >
            Синхронизировать
          </button>
        )}
      </section>
    </div>
  );
}
