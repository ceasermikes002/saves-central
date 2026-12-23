-- Track the initiating client (`web` vs `mobile`) and optional mobile deep-link redirect URI
-- on short-lived X OAuth PKCE state rows so callbacks from ASWebAuthenticationSession /
-- Chrome Custom Tabs redirect back into the native app without relying on browser cookies.

ALTER TABLE platform_oauth_states
    ADD COLUMN IF NOT EXISTS client_type TEXT NOT NULL DEFAULT 'web'
        CHECK (client_type IN ('web', 'mobile')),
    ADD COLUMN IF NOT EXISTS redirect_uri TEXT;
