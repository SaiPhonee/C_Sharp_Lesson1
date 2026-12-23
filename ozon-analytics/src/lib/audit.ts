import { sql } from "./db";
import { newId } from "./ids";

export async function writeAudit(input: {
  workspaceId: string;
  actorSubject: string;
  actorName: string;
  action: string;
  detail?: string;
}): Promise<void> {
  await sql(
    `insert into audit_log (id, workspace_id, actor_subject, actor_name, action, detail)
     values ($1, $2, $3, $4, $5, $6)`,
    [newId("aud"), input.workspaceId, input.actorSubject, input.actorName, input.action, input.detail ?? ""],
  );
}
