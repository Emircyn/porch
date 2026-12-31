-- Porch on Cloudflare D1 (SQLite). Visitors and users never reach the database directly: every query goes through
-- src/lib/db, which holds the rules (own rows only, plan limits, the read-only demo). The checks below are the
-- last line of defence for the shape of the data.
--
-- Times are ISO 8601 text in UTC ("2026-12-31T10:00:00.000Z"), so they sort as text. Ids are UUIDs made in code.

create table users (
  id text primary key,
  email text not null unique check (email = lower(email) and length(email) <= 254),
  -- Null for people who only sign in with GitHub, and for the demo account. See src/lib/auth/password.ts.
  password_hash text,
  github_id integer unique,
  github_username text,
  created_at text not null
);

-- Only a SHA-256 of the cookie's token is stored, so a copy of this table signs nobody in.
create table sessions (
  token_hash text primary key,
  user_id text not null references users (id) on delete cascade,
  created_at text not null,
  expires_at text not null
) without rowid;
create index sessions_user_idx on sessions (user_id);
create index sessions_expires_idx on sessions (expires_at);

-- Fixed-window counters for sign-in, sign-up and the demo (src/lib/db/rate-limit.ts).
create table rate_limits (
  key text primary key,
  count integer not null,
  resets_at text not null
) without rowid;
create index rate_limits_resets_idx on rate_limits (resets_at);

create table profiles (
  id text primary key references users (id) on delete cascade,
  -- Null until chosen (GitHub sign-ups pick one during onboarding). Always lower case, so "unique" ignores case.
  -- Reserved names and theme ids are checked in code: src/lib/usernames.ts and src/lib/themes.ts.
  username text unique check (length(username) between 3 and 30 and username not glob '*[^a-z0-9_.]*'),
  display_name text not null default '' check (length(display_name) <= 60),
  bio text not null default '' check (length(bio) <= 160),
  avatar_url text check (length(avatar_url) <= 500),
  theme_id text not null default 'vercel',
  -- Social icons: [{ "platform": "instagram", "url": "https://..." }], at most 8.
  socials text not null default '[]'
    check (json_valid(socials) and json_type(socials) = 'array' and json_array_length(socials) <= 8),
  is_demo integer not null default 0 check (is_demo in (0, 1)),
  -- Written only by the Stripe webhook and checkout (src/lib/db/billing.ts).
  plan text not null default 'free' check (plan in ('free', 'pro')),
  stripe_customer_id text unique,
  stripe_subscription_id text,
  subscription_status text,
  current_period_end text,
  cancel_at_period_end integer not null default 0 check (cancel_at_period_end in (0, 1)),
  created_at text not null,
  updated_at text not null
);
-- At most one demo account, and /demo finds it without reading every profile.
create unique index profiles_demo_idx on profiles (is_demo) where is_demo = 1;

create table links (
  id text primary key,
  user_id text not null references profiles (id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 80),
  url text not null
    check ((url like 'http://_%' or url like 'https://_%') and url not glob '*[ ' || char(9, 10, 13) || ']*' and length(url) <= 2048),
  layout text not null default 'classic' check (layout in ('classic', 'featured')),
  position integer not null default 0,
  enabled integer not null default 1 check (enabled in (0, 1)),
  created_at text not null
);
create index links_user_position_idx on links (user_id, position);

create table clicks (
  id integer primary key,
  link_id text not null references links (id) on delete cascade,
  user_id text not null references profiles (id) on delete cascade,
  created_at text not null,
  referrer_host text check (length(referrer_host) <= 255),
  country text check (length(country) = 2)
);
-- Covers every query behind the analytics panel, so they never touch the table (D1 bills by rows read).
create index clicks_stats_idx on clicks (user_id, created_at, link_id, referrer_host, country);
-- Deleting a link deletes its clicks; without this SQLite would scan the whole table to find them.
create index clicks_link_idx on clicks (link_id);

-- Written through reportPage(); read by hand (wrangler d1 execute).
create table reports (
  id integer primary key,
  profile_id text not null references profiles (id) on delete cascade,
  reason text not null check (reason in ('phishing', 'impersonation', 'spam', 'adult', 'other')),
  details text check (length(details) <= 500),
  created_at text not null
);
create index reports_profile_idx on reports (profile_id);

-- Profile photos: one 400 x 400 WebP per person, served by /api/avatars/<user id>.
create table avatars (
  user_id text primary key references profiles (id) on delete cascade,
  data blob not null check (length(data) between 1 and 524288),
  -- Milliseconds of the upload; the ?v= in the photo's address.
  version integer not null
);
