import { getIdentity, type PersonIdentity } from "../../cursor/identity";
import { sql } from "./db";
import { seedDemoShop } from "./demo";
import { newId } from "./ids";
import { isRole, type Role } from "./roles";
import { writeAudit } from "./audit";

export type Member = {
  id: string;
  workspaceId: string;
  subject: string | null;
  email: string;
  name: string;
  role: Role;
  status: string;
};

export type Access =
  | { ok: true; identity: PersonIdentity; member: Member; simulated: boolean }
  | { ok: false; status: 401 | 403; message: string };

function workspaceIdFor(stage: string): string {
  return stage === "preview" ? "ws_preview" : "ws_main";
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function requireAccess(request: Request): Promise<Access> {
  const identity = await getIdentity(request);
  if (!identity.verified) {
    return { ok: false, status: 401, message: "Нужно войти, чтобы открыть кабинет." };
  }
  if (identity.kind !== "person") {
    return { ok: false, status: 403, message: "Этот кабинет открывается только для людей, не для ключей доступа." };
  }
  const person = identity;

  const workspaceId = workspaceIdFor(person.stage);
  const email = normalizeEmail(person.email);
  const displayName = person.name.trim() || email || "Участник";

  await sql(
    `insert into workspaces (id, name) values ($1, $2) on conflict (id) do nothing`,
    [workspaceId, person.stage === "preview" ? "Предпросмотр" : "Кабинет продавца"],
  );

  const owners = await sql<{ count: string }>(
    `select count(*)::text as count from members where workspace_id = $1 and role = 'owner' and status = 'active'`,
    [workspaceId],
  );
  const hasOwner = Number(owners[0]?.count ?? 0) > 0;

  let member = await findMember(workspaceId, person.sub, email);

  if (!member && !hasOwner) {
    const id = newId("mem");
    await sql(
      `insert into members (id, workspace_id, subject, email, name, role, status)
       values ($1, $2, $3, $4, $5, 'owner', 'active')`,
      [id, workspaceId, person.sub, email || person.sub, displayName],
    );
    const shopId = newId("shop");
    await sql(
      `insert into shops (id, workspace_id, name, mode) values ($1, $2, $3, 'demo')`,
      [shopId, workspaceId, "Демо-магазин «Северная полка»"],
    );
    await seedDemoShop(shopId);
    await writeAudit({
      workspaceId,
      actorSubject: person.sub,
      actorName: displayName,
      action: "workspace_created",
      detail: "Создан кабинет и загружен демо-магазин",
    });
    member = await findMember(workspaceId, person.sub, email);
  }

  if (!member && email) {
    const invited = await sql<MemberRow>(
      `select id, workspace_id, subject, email, name, role, status
       from members where workspace_id = $1 and email = $2 and status = 'invited'`,
      [workspaceId, email],
    );
    if (invited[0] && isRole(invited[0].role)) {
      await sql(
        `update members set subject = $2, name = $3, status = 'active' where id = $1`,
        [invited[0].id, person.sub, displayName],
      );
      await writeAudit({
        workspaceId,
        actorSubject: person.sub,
        actorName: displayName,
        action: "invite_accepted",
        detail: `Принято приглашение с ролью ${invited[0].role}`,
      });
      member = await findMember(workspaceId, person.sub, email);
    }
  }

  if (!member || member.status !== "active") {
    return {
      ok: false,
      status: 403,
      message: "Вас ещё не добавили в этот кабинет. Попросите владельца пригласить ваш email.",
    };
  }

  if (member.subject !== person.sub || member.name !== displayName) {
    await sql(`update members set subject = $2, name = $3 where id = $1`, [member.id, person.sub, displayName]);
    member = { ...member, subject: person.sub, name: displayName };
  }

  return { ok: true, identity: person, member, simulated: person.simulated };
}

type MemberRow = {
  id: string;
  workspace_id: string;
  subject: string | null;
  email: string;
  name: string;
  role: string;
  status: string;
};

async function findMember(workspaceId: string, subject: string, email: string): Promise<Member | null> {
  const rows = await sql<MemberRow>(
    `select id, workspace_id, subject, email, name, role, status
     from members
     where workspace_id = $1 and status <> 'disabled' and (subject = $2 or ($3 <> '' and email = $3))
     order by case when subject = $2 then 0 else 1 end
     limit 1`,
    [workspaceId, subject, email],
  );
  const row = rows[0];
  if (!row || !isRole(row.role)) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    subject: row.subject,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
  };
}

export async function listShops(workspaceId: string) {
  return sql<{
    id: string;
    name: string;
    mode: string;
    client_id_hint: string | null;
    last_sync_at: string | null;
    last_sync_status: string | null;
    last_sync_error: string | null;
  }>(
    `select id, name, mode, client_id_hint, last_sync_at::text, last_sync_status, last_sync_error
     from shops where workspace_id = $1 order by created_at`,
    [workspaceId],
  );
}

export async function requireShop(workspaceId: string, shopId: string | null) {
  const shops = await listShops(workspaceId);
  const shop = shopId ? shops.find((item) => item.id === shopId) : shops[0];
  return shop ?? null;
}
