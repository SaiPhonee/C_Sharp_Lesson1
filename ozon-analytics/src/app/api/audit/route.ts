import { sql } from "@/lib/db";
import { guard, isGuard, json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await guard(request, "audit");
  if (isGuard(access)) return access;
  const rows = await sql(
    `select id, actor_name, action, detail, created_at::text
     from audit_log where workspace_id = $1
     order by created_at desc limit 200`,
    [access.member.workspaceId],
  );
  return json({ rows });
}
