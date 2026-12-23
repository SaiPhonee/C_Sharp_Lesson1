import { requireAccess, type Access } from "./access";
import { can, type Action } from "./roles";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

export async function guard(request: Request, action?: Action): Promise<Extract<Access, { ok: true }> | Response> {
  const access = await requireAccess(request);
  if (!access.ok) return json({ error: access.message }, access.status);
  if (action && !can(access.member.role, action)) {
    return json({ error: "Для этой роли действие закрыто." }, 403);
  }
  return access;
}

export function isGuard(value: Extract<Access, { ok: true }> | Response): value is Response {
  return value instanceof Response;
}

export function readPeriod(url: URL): { from: string; to: string } | null {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return null;
  return { from, to };
}
