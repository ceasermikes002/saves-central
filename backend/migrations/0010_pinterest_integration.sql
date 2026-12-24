-- Expand OAuth integration tables to support Pinterest alongside X.

ALTER TABLE platform_connections
    DROP CONSTRAINT IF EXISTS platform_connections_platform_check,
    ADD CONSTRAINT platform_connections_platform_check
        CHECK (platform IN ('x', 'pinterest'));

ALTER TABLE platform_oauth_states
    DROP CONSTRAINT IF EXISTS platform_oauth_states_platform_check,
    ADD CONSTRAINT platform_oauth_states_platform_check
        CHECK (platform IN ('x', 'pinterest'));
