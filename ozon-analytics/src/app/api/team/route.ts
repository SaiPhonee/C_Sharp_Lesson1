import { writeAudit } from "@/lib/audit";
import { sql } from "@/lib/db";
import { guard, isGuard, json } from "@/lib/http";
import { newId } from "@/lib/ids";
import { isRole, ROLE_LABEL } from "@/lib/roles";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await guard(request, "team");
  if (isGuard(access)) return access;
  const members = await sql(
    `select id, email, name, role, status, created_at::text
     from members where workspace_id = $1 and status <> 'disabled'
     order by created_at`,
    [access.member.workspaceId],
  );
  return json({ members, me: access.member.id });
}

export async function POST(request: Request) {
  const access = await guard(request, "team");
  if (isGuard(access)) return access;
  const body = (await request.json().catch(() => null)) as { email?: string; role?: string; name?: string } | null;
  const email = body?.email?.trim().toLowerCase() ?? "";
  const role = body?.role ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Укажите email" }, 400);
  if (!isRole(role) || role === "owner") return json({ error: "Выберите роль: администратор, менеджер, аналитик или наблюдатель" }, 400);
  if (access.member.role !== "owner" && role === "admin") return json({ error: "Администратора может добавить только владелец" }, 403);

  const existing = await sql<{ id: string; status: string }>(
    `select id, status from members where workspace_id = $1 and email = $2`,
    [access.member.workspaceId, email],
  );
  if (existing[0]?.status === "active") return json({ error: "Этот человек уже в кабинете" }, 409);
  if (existing[0]) {
    await sql(`update members set role = $2, status = 'invited', name = $3 where id = $1`, [
      existing[0].id,
      role,
      body?.name?.trim() || email,
    ]);
  } else {
    await sql(
      `insert into members (id, workspace_id, email, name, role, status) values ($1, $2, $3, $4, $5, 'invited')`,
      [newId("mem"), access.member.workspaceId, email, body?.name?.trim() || email, role],
    );
  }
  await writeAudit({
    workspaceId: access.member.workspaceId,
    actorSubject: access.identity.sub,
    actorName: access.member.name,
    action: "member_invited",
    detail: `${email}: ${ROLE_LABEL[role]}`,
  });
  return json({ ok: true });
}

export async function PATCH(request: Request) {
  const access = await guard(request, "team");
  if (isGuard(access)) return access;
  const body = (await request.json().catch(() => null)) as { id?: string; role?: string; disable?: boolean } | null;
  if (!body?.id) return json({ error: "Не указан участник" }, 400);
  const rows = await sql<{ id: string; role: string; email: string }>(
    `select id, role, email from members where id = $1 and workspace_id = $2`,
    [body.id, access.member.workspaceId],
  );
  const target = rows[0];
  if (!target) return json({ error: "Участник не найден" }, 404);
  if (target.role === "owner") return json({ error: "Роль владельца менять нельзя" }, 400);
  if (target.id === access.member.id) return json({ error: "Нельзя изменить свою роль" }, 400);

  if (body.disable) {
    await sql(`update members set status = 'disabled' where id = $1`, [target.id]);
    await writeAudit({
      workspaceId: access.member.workspaceId,
      actorSubject: access.identity.sub,
      actorName: access.member.name,
      action: "member_disabled",
      detail: target.email,
    });
    return json({ ok: true });
  }

  const role = body.role ?? "";
  if (!isRole(role) || role === "owner") return json({ error: "Некорректная роль" }, 400);
  if (access.member.role !== "owner" && (role === "admin" || target.role === "admin")) {
    return json({ error: "Роли администраторов меняет владелец" }, 403);
  }
  await sql(`update members set role = $2 where id = $1`, [target.id, role]);
  await writeAudit({
    workspaceId: access.member.workspaceId,
    actorSubject: access.identity.sub,
    actorName: access.member.name,
    action: "member_role",
    detail: `${target.email}: ${ROLE_LABEL[role]}`,
  });
  return json({ ok: true });
}
