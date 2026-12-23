import { guard, isGuard, json } from "@/lib/http";
import { listShops } from "@/lib/access";
import { can } from "@/lib/roles";
import { llmTarget } from "@/lib/llm";
import { defaultPeriod } from "@/lib/dates";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await guard(request);
  if (isGuard(access)) return access;
  const shops = await listShops(access.member.workspaceId);
  return json({
    name: access.member.name,
    email: access.member.email,
    role: access.member.role,
    simulated: access.simulated,
    period: defaultPeriod(),
    model: llmTarget()?.label ?? null,
    ozonSecretsReady: Boolean(process.env.OZON_CLIENT_ID?.trim() && process.env.OZON_API_KEY?.trim()),
    permissions: {
      chat: can(access.member.role, "chat"),
      costs: can(access.member.role, "costs"),
      sync: can(access.member.role, "sync"),
      connect: can(access.member.role, "connect"),
      team: can(access.member.role, "team"),
      audit: can(access.member.role, "audit"),
    },
    shops,
  });
}
