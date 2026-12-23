import { requireShop } from "@/lib/access";
import { answerFromData, shopSnapshot } from "@/lib/analyst";
import { writeAudit } from "@/lib/audit";
import { defaultPeriod } from "@/lib/dates";
import { sql } from "@/lib/db";
import { guard, isGuard, json } from "@/lib/http";
import { newId } from "@/lib/ids";
import { askModel, llmTarget } from "@/lib/llm";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await guard(request, "chat");
  if (isGuard(access)) return access;
  const url = new URL(request.url);
  const shop = await requireShop(access.member.workspaceId, url.searchParams.get("shopId"));
  if (!shop) return json({ error: "Магазин не найден" }, 404);
  const messages = await sql<{ id: string; role: string; content: string; engine: string; created_at: string }>(
    `select id, role, content, engine, created_at::text
     from chat_messages
     where workspace_id = $1 and shop_id = $2 and author_subject = $3
     order by created_at asc
     limit 40`,
    [access.member.workspaceId, shop.id, access.identity.sub],
  );
  return json({ messages, model: llmTarget()?.label ?? null });
}

export async function POST(request: Request) {
  const access = await guard(request, "chat");
  if (isGuard(access)) return access;
  const body = (await request.json().catch(() => null)) as { shopId?: string; question?: string; from?: string; to?: string } | null;
  const question = body?.question?.trim() ?? "";
  if (question.length < 3 || question.length > 1500) return json({ error: "Вопрос должен быть от 3 до 1500 символов" }, 400);
  const shop = await requireShop(access.member.workspaceId, body?.shopId ?? null);
  if (!shop) return json({ error: "Магазин не найден" }, 404);

  const recent = await sql<{ count: string }>(
    `select count(*)::text as count from chat_messages
     where author_subject = $1 and role = 'user' and created_at > now() - interval '1 hour'`,
    [access.identity.sub],
  );
  if (Number(recent[0]?.count ?? 0) >= 30) return json({ error: "Слишком много вопросов за час. Подождите немного." }, 429);

  const period =
    body?.from && body?.to && /^\d{4}-\d{2}-\d{2}$/.test(body.from) && /^\d{4}-\d{2}-\d{2}$/.test(body.to)
      ? { from: body.from, to: body.to }
      : defaultPeriod();

  const draft = await answerFromData(shop.id, question, period);
  let answer = draft;
  let engine = "rules";
  if (llmTarget()) {
    try {
      const snapshot = await shopSnapshot(shop.id, period);
      answer = await askModel(question, snapshot, draft);
      engine = "model";
    } catch {
      answer = `${draft}\n\nНейросеть сейчас не ответила, выше разбор по цифрам магазина.`;
      engine = "rules";
    }
  }

  await sql(
    `insert into chat_messages (id, workspace_id, shop_id, author_subject, role, content, engine)
     values ($1, $2, $3, $4, 'user', $5, ''), ($6, $2, $3, $4, 'assistant', $7, $8)`,
    [newId("msg"), access.member.workspaceId, shop.id, access.identity.sub, question, newId("msg"), answer, engine],
  );
  await writeAudit({
    workspaceId: access.member.workspaceId,
    actorSubject: access.identity.sub,
    actorName: access.member.name,
    action: "chat_question",
    detail: question.slice(0, 180),
  });
  return json({ answer, engine, model: llmTarget()?.label ?? null });
}
