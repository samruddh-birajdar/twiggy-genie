CREATE TABLE IF NOT EXISTS twiggy_users (
  id uuid PRIMARY KEY,
  token_hash text UNIQUE NOT NULL,
  profile jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  cart jsonb NOT NULL DEFAULT '[]',
  confirmation jsonb
);
CREATE TABLE IF NOT EXISTS twiggy_orders (
  user_id uuid REFERENCES twiggy_users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  created_ms bigint NOT NULL,
  receipt jsonb NOT NULL,
  cancelled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, id)
);

-- Evaluation users have no credentials or address.
CREATE TABLE IF NOT EXISTS twiggy_accounts (
  user_id uuid PRIMARY KEY REFERENCES twiggy_users(id) ON DELETE CASCADE,
  email text UNIQUE NOT NULL CHECK (email = lower(email)),
  password_hash text NOT NULL,
  address text NOT NULL CHECK (length(address) BETWEEN 3 AND 300)
);

ALTER TABLE twiggy_users ADD COLUMN IF NOT EXISTS chat_limits jsonb NOT NULL DEFAULT '{}';
