-- Multi-provider subscription billing, monthly feature quota tracking,
-- webhook deduplication, and 1-year 100%-discount Pro backfill for existing users.

CREATE TABLE IF NOT EXISTS billing_customers (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('polar', 'apple', 'google', 'revenuecat')),
    provider_customer_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, provider),
    UNIQUE (provider, provider_customer_id)
);

CREATE TABLE IF NOT EXISTS billing_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('polar', 'apple', 'google', 'early_adopter')),
    provider_subscription_id TEXT NOT NULL,
    product_id TEXT,
    plan TEXT NOT NULL CHECK (plan IN ('free', 'pro')),
    status TEXT NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'expired')),
    current_period_start TIMESTAMPTZ,
    current_period_end TIMESTAMPTZ,
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
    discount_percent INT CHECK (discount_percent IS NULL OR (discount_percent >= 0 AND discount_percent <= 100)),
    discount_ends_at TIMESTAMPTZ,
    raw_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, provider_subscription_id)
);

CREATE INDEX IF NOT EXISTS idx_billing_subscriptions_user_status
    ON billing_subscriptions (user_id, status);

CREATE TABLE IF NOT EXISTS billing_usage_monthly (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period_ym TEXT NOT NULL,
    metric TEXT NOT NULL,
    used_count INT NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, period_ym, metric)
);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
    provider TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, event_id)
);

-- Grant every pre-existing user 1 year of Pro (100% discount) so early adopters
-- are never abruptly downgraded when billing launches.
INSERT INTO billing_subscriptions (
    user_id,
    provider,
    provider_subscription_id,
    plan,
    status,
    current_period_start,
    current_period_end,
    cancel_at_period_end,
    discount_percent,
    discount_ends_at
)
SELECT
    id,
    'early_adopter',
    'early-adopter-' || id::text,
    'pro',
    'active',
    NOW(),
    NOW() + INTERVAL '1 year',
    TRUE,
    100,
    NOW() + INTERVAL '1 year'
FROM users
ON CONFLICT (provider, provider_subscription_id) DO NOTHING;
