create table if not exists app_secrets (
  name text primary key,
  value text not null
);

create table if not exists workspaces (
  id text primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists members (
  id text primary key,
  workspace_id text not null references workspaces (id),
  subject text,
  email text not null,
  name text not null default '',
  role text not null,
  status text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

create index if not exists members_subject_idx on members (subject);
create index if not exists members_workspace_idx on members (workspace_id);

create table if not exists shops (
  id text primary key,
  workspace_id text not null references workspaces (id),
  name text not null,
  mode text not null,
  client_id_enc text,
  api_key_enc text,
  client_id_hint text,
  last_sync_at timestamptz,
  last_sync_status text,
  last_sync_error text,
  created_at timestamptz not null default now()
);

create table if not exists products (
  shop_id text not null references shops (id),
  sku text not null,
  offer_id text not null,
  name text not null,
  price numeric not null default 0,
  stock integer not null default 0,
  reserved integer not null default 0,
  cost numeric,
  primary key (shop_id, sku)
);

create table if not exists daily_metrics (
  shop_id text not null references shops (id),
  day date not null,
  sku text not null,
  units integer not null default 0,
  revenue numeric not null default 0,
  returns_units integer not null default 0,
  returns_amount numeric not null default 0,
  commission numeric not null default 0,
  logistics numeric not null default 0,
  ads numeric not null default 0,
  other_fees numeric not null default 0,
  primary key (shop_id, day, sku)
);

create index if not exists daily_metrics_shop_day_idx on daily_metrics (shop_id, day);

create table if not exists audit_log (
  id text primary key,
  workspace_id text not null references workspaces (id),
  actor_subject text,
  actor_name text not null,
  action text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists audit_log_workspace_idx on audit_log (workspace_id, created_at desc);

create table if not exists chat_messages (
  id text primary key,
  workspace_id text not null references workspaces (id),
  shop_id text not null,
  author_subject text not null,
  role text not null,
  content text not null,
  engine text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_author_idx on chat_messages (workspace_id, author_subject, created_at desc);

create table if not exists sync_runs (
  id text primary key,
  shop_id text not null references shops (id),
  status text not null,
  detail text not null default '',
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
