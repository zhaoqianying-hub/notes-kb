-- ============================================================
--  墨记 · 个人笔记知识库  |  Supabase 建表脚本
--  用法：Supabase 控制台 → SQL Editor → New query → 粘贴 → Run
-- ============================================================

-- 1. 笔记表 -------------------------------------------------
create table if not exists public.notes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null default '无标题笔记',
  content     text not null default '',
  tags        text[] not null default '{}',
  is_pinned   boolean not null default false,
  is_favorite boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.notes is '个人笔记知识库：每条笔记只属于一个用户';

-- 2. 索引 ---------------------------------------------------
create index if not exists notes_user_updated_idx on public.notes (user_id, updated_at desc);
create index if not exists notes_tags_idx on public.notes using gin (tags);

-- 3. 自动维护 updated_at ------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists notes_touch_updated_at on public.notes;
create trigger notes_touch_updated_at
  before update on public.notes
  for each row execute function public.touch_updated_at();

-- 4. 行级安全（RLS）：每人只能看到并修改自己的笔记 -------------
alter table public.notes enable row level security;

drop policy if exists "notes_owner_all" on public.notes;
create policy "notes_owner_all"
  on public.notes
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 5. 授权给已登录角色 ---------------------------------------
grant select, insert, update, delete on public.notes to authenticated;

-- 完成。Table Editor 中应能看到 notes 表（空表）。
