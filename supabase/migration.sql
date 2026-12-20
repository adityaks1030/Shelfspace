-- ReadSpace PostgreSQL / Supabase Migration Reference
-- Note: Live persistence in this environment runs on Cloud Firestore with mirrored security rules.

create table if not exists public.titles (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  author text,
  type text check (type in ('manga','manhwa','manhua','novel','comic')),
  status text check (status in ('Ongoing','Completed','Hiatus','Discontinued')),
  cover_url text,
  description text,
  genres text[] default '{}',
  created_at timestamptz default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique,
  avatar_url text,
  bio text,
  created_at timestamptz default now()
);

create table if not exists public.user_library (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title_id uuid not null references public.titles(id) on delete cascade,
  reading_status text not null default 'Plan to Read'
    check (reading_status in ('Reading','Completed','Plan to Read','On Hold','Dropped')),
  current_chapter int not null default 0,
  total_chapters int,
  updated_at timestamptz default now(),
  unique(user_id, title_id)
);

alter table public.titles enable row level security;
alter table public.profiles enable row level security;
alter table public.user_library enable row level security;

create policy "titles public read" on public.titles for select using (true);
create policy "titles auth insert" on public.titles for insert to authenticated with check (true);

create policy "profiles public read" on public.profiles for select using (true);
create policy "profiles self update" on public.profiles for update using (auth.uid() = id);
create policy "profiles self insert" on public.profiles for insert with check (auth.uid() = id);

create policy "library own read" on public.user_library for select using (auth.uid() = user_id);
create policy "library own insert" on public.user_library for insert with check (auth.uid() = user_id);
create policy "library own update" on public.user_library for update using (auth.uid() = user_id);
create policy "library own delete" on public.user_library for delete using (auth.uid() = user_id);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username)
  values (new.id, split_part(new.email, '@', 1))
  on conflict (id) do nothing;
  return new;
end; $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
