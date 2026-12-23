export const ROLES = ["owner", "admin", "manager", "analyst", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Владелец",
  admin: "Администратор",
  manager: "Менеджер",
  analyst: "Аналитик",
  viewer: "Наблюдатель",
};

export const ROLE_HINT: Record<Role, string> = {
  owner: "Полный доступ, включая роли и ключ Ozon",
  admin: "Команда, синхронизация, себестоимость и журнал",
  manager: "Отчёты, чат, себестоимость и синхронизация",
  analyst: "Отчёты и вопросы по данным магазина",
  viewer: "Только просмотр отчётов и прибыли",
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function can(role: Role, action: Action): boolean {
  return PERMISSIONS[action].includes(role);
}

export type Action =
  | "reports"
  | "chat"
  | "costs"
  | "sync"
  | "connect"
  | "team"
  | "audit";

const PERMISSIONS: Record<Action, Role[]> = {
  reports: ["owner", "admin", "manager", "analyst", "viewer"],
  chat: ["owner", "admin", "manager", "analyst"],
  costs: ["owner", "admin", "manager"],
  sync: ["owner", "admin", "manager"],
  connect: ["owner", "admin"],
  team: ["owner", "admin"],
  audit: ["owner", "admin"],
};
