export function TikTokPostUnavailable() {
  return (
    <div className="platform-empty">
      <header className="platform-empty-header">
        <p className="section-label">Your library</p>
        <h1>TikTok</h1>
      </header>
      <div className="platform-empty-content">
        <p>TikTok posts aren’t available here yet.</p>
        <span>
          Your TikTok saves will have their own viewer when support is ready.
        </span>
      </div>
    </div>
  );
}