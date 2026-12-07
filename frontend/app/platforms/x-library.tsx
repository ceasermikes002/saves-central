export function XLibraryUnavailable() {
  return (
    <div className="platform-empty">
      <header className="platform-empty-header">
        <p className="section-label">Your library</p>
        <h1>X</h1>
      </header>
      <div className="platform-empty-content">
        <p>X posts aren’t available here yet.</p>
        <span>
          Your X saves will have their own viewer when support is ready.
        </span>
      </div>
    </div>
  );
}
