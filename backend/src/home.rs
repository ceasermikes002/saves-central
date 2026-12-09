//! Public landing page for the Saves Central backend service.

use axum::response::Html;

const HOME_PAGE: &str = r##"<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#fffdf8">
    <meta name="description" content="Saves Central keeps your saved posts organized in one private library.">
    <title>Saves Central — Your saves, in one place</title>
    <style>
      :root {
        color-scheme: light;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: #141412;
        background: #fffdf8;
        font-synthesis: none;
        text-rendering: optimizeLegibility;
        -webkit-font-smoothing: antialiased;
      }

      * { box-sizing: border-box; }
      body { margin: 0; }
      a { color: inherit; }
      .page { min-height: 100vh; display: flex; flex-direction: column; }
      .wrap { width: min(100% - 48px, 1080px); margin-inline: auto; }
      header { height: 76px; display: flex; align-items: center; border-bottom: 1px solid #e8e7e1; }
      .brand { display: inline-flex; align-items: center; gap: 10px; text-decoration: none; font-size: 15px; font-weight: 750; letter-spacing: -.04em; }
      .mark { width: 30px; height: 30px; display: grid; place-items: center; border-radius: 9px; background: #b4f81a; color: #050406; font-size: 18px; font-weight: 900; }
      main { flex: 1; }
      .hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, .7fr); gap: 64px; align-items: center; padding-block: clamp(72px, 12vw, 140px); }
      .eyebrow { display: inline-flex; align-items: center; gap: 8px; margin: 0 0 22px; color: #62625d; font-size: 12px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #7ab300; box-shadow: 0 0 0 4px #b4f81a55; }
      h1 { max-width: 640px; margin: 0; font-size: clamp(42px, 6.5vw, 72px); line-height: .99; letter-spacing: -.075em; }
      .lead { max-width: 550px; margin: 24px 0 0; color: #62625d; font-size: 17px; line-height: 1.7; }
      .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 30px; }
      .button { min-height: 46px; display: inline-flex; align-items: center; justify-content: center; padding: 0 18px; border: 1px solid #deded7; border-radius: 10px; background: #fff; font-size: 13px; font-weight: 650; text-decoration: none; transition: transform 160ms ease, border-color 160ms ease; }
      .button:hover { transform: translateY(-1px); border-color: #999991; }
      .button.primary { border-color: #b4f81a; background: #b4f81a; }
      .button:focus-visible, a:focus-visible { outline: 3px solid #75a900; outline-offset: 3px; }
      .card { padding: 26px; border: 1px solid #e8e7e1; border-radius: 18px; background: linear-gradient(145deg, #fff 5%, #f6f6f1 100%); box-shadow: 0 20px 60px #17170f0a; }
      .card-label { margin: 0 0 18px; color: #777770; font-size: 11px; font-weight: 750; letter-spacing: .12em; text-transform: uppercase; }
      .feature { display: flex; gap: 14px; padding-block: 15px; border-top: 1px solid #e8e7e1; }
      .feature-icon { width: 34px; height: 34px; flex: 0 0 34px; display: grid; place-items: center; border-radius: 10px; background: #eff8dd; color: #344d00; font-size: 15px; font-weight: 750; }
      .feature h2 { margin: 0; font-size: 14px; letter-spacing: -.02em; }
      .feature p { margin: 5px 0 0; color: #777770; font-size: 12px; line-height: 1.55; }
      .api { padding-block: 24px 68px; }
      .api h2 { margin: 0; font-size: 20px; letter-spacing: -.04em; }
      .api p { margin: 8px 0 18px; color: #777770; font-size: 13px; line-height: 1.6; }
      code { padding: 3px 6px; border-radius: 5px; background: #efefe9; color: #30302b; font-size: .92em; }
      footer { padding-block: 20px; border-top: 1px solid #e8e7e1; color: #777770; font-size: 12px; }
      @media (max-width: 720px) {
        .wrap { width: min(100% - 36px, 560px); }
        header { height: 64px; }
        .hero { grid-template-columns: 1fr; gap: 40px; padding-block: 72px 54px; }
        .lead { font-size: 15px; }
        .card { padding: 22px; }
      }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; }
      }
    </style>
  </head>
  <body>
    <div class="page">
      <header>
        <div class="wrap">
          <a class="brand" href="/" aria-label="Saves Central home">
            <span class="mark" aria-hidden="true">s</span>
            <span>Saves Central</span>
          </a>
        </div>
      </header>
      <main>
        <section class="hero wrap" aria-labelledby="headline">
          <div>
            <p class="eyebrow"><span class="dot" aria-hidden="true"></span> Your library, ready</p>
            <h1 id="headline">Everything you save, in one quiet place.</h1>
            <p class="lead">Saves Central brings your saved posts together so you can organize collections, revisit ideas, and spend less time searching through feeds.</p>
            <div class="actions">
              <a class="button primary" href="#api">Explore the API</a>
              <a class="button" href="https://github.com/ceasermikes002/saves-central">View the project</a>
            </div>
          </div>
          <aside class="card" aria-label="Saves Central features">
            <p class="card-label">A calmer way to collect</p>
            <div class="feature">
              <span class="feature-icon" aria-hidden="true">01</span>
              <div><h2>Bring your saves together</h2><p>Import Instagram exports and sync X bookmarks.</p></div>
            </div>
            <div class="feature">
              <span class="feature-icon" aria-hidden="true">02</span>
              <div><h2>Keep your collections</h2><p>Browse saved posts with their organization intact.</p></div>
            </div>
            <div class="feature">
              <span class="feature-icon" aria-hidden="true">03</span>
              <div><h2>Make it your own</h2><p>Move and organize items in your personal library.</p></div>
            </div>
          </aside>
        </section>
        <section class="api wrap" id="api" aria-labelledby="api-heading">
          <h2 id="api-heading">Built for the Saves Central app</h2>
          <p>The backend API is available under <code>/api/v1</code>. Most library endpoints require a signed-in session.</p>
          <p>Start with <code>POST /api/v1/auth/signup</code> or <code>POST /api/v1/auth/login</code>, then manage saved content through <code>/api/v1/collections</code>.</p>
        </section>
      </main>
      <footer><div class="wrap">A home for what you save. <span aria-hidden="true">·</span> Saves Central</div></footer>
    </div>
  </body>
</html>"##;

/// Serves the public Saves Central landing page at the backend root.
pub async fn homepage() -> Html<&'static str> {
    Html(HOME_PAGE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn homepage_describes_the_app_and_api() {
        assert!(HOME_PAGE.contains("<title>Saves Central"));
        assert!(HOME_PAGE.contains("Everything you save"));
        assert!(HOME_PAGE.contains("/api/v1/auth/signup"));
        assert!(HOME_PAGE.contains("aria-labelledby=\"headline\""));
    }
}
