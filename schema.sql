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
