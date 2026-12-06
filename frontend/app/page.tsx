
"use client";

import { useState } from "react";

const platforms = ["TT", "IG", "X"];

const collections = [
  "Talent",
  "TECKSTUFF",
  "Cooking",
  "Fashion",
  "Editing",
  "Startups",
  "Other",
];

export default function Home() {
  const [platform, setPlatform] = useState("IG");
  const [activeCollection, setActiveCollection] = useState("TECKSTUFF");
  const [menuOpen, setMenuOpen] = useState(false);
  const [currentItem, setCurrentItem] = useState(1);

  const navigate = (direction: number) => {
    setCurrentItem((current) => Math.max(1, current + direction));
  };

  return (
    <main className="flex h-screen w-full bg-white text-black overflow-hidden font-sans">
      {/* Left navigation rail */}
      <aside className="w-[76px] shrink-0 border-r border-black/10 flex flex-col items-center py-7">
        <button
          onClick={() => setMenuOpen(!menuOpen)}
          aria-label="Open menu"
          className="mb-20 flex flex-col gap-[5px] p-2"
        >
          <span className="h-px w-5 bg-black" />
          <span className="h-px w-5 bg-black" />
          <span className="h-px w-5 bg-black" />
        </button>

        <nav className="flex flex-col items-center gap-9">
          {platforms.map((item) => (
            <button
              key={item}
              onClick={() => {
                setPlatform(item);
                setCurrentItem(1);
              }}
              className={`text-xs tracking-widest transition-opacity ${
                platform === item
                  ? "font-bold opacity-100"
                  : "opacity-35 hover:opacity-100"
              }`}
            >
              {item}
            </button>
          ))}
        </nav>

        <div className="mt-auto">
          <button
            aria-label="Profile"
            className="w-8 h-8 rounded-full border border-black/40 flex items-center justify-center"
          >
            <span className="text-xs">C</span>
          </button>
        </div>
      </aside>

      {/* Main workspace */}
      <section className="relative flex flex-1 flex-col min-w-0">
        {/* Top navigation */}
        <header className="h-[76px] shrink-0 border-b border-black/10 flex items-center justify-center px-8 relative">
          <nav className="flex items-center gap-8 overflow-x-auto">
            {collections.map((collection) => (
              <button
                key={collection}
                onClick={() => {
                  setActiveCollection(collection);
                  setCurrentItem(1);
                }}
                className="flex flex-col items-center gap-2 shrink-0"
              >
                <span
                  className={`h-[3px] w-8 transition-all ${
                    activeCollection === collection
                      ? "bg-black"
                      : "bg-black/15"
                  }`}
                />
                <span
                  className={`text-[10px] tracking-wide ${
                    activeCollection === collection
                      ? "font-semibold"
                      : "text-black/40"
                  }`}
                >
                  {collection}
                </span>
              </button>
            ))}
          </nav>
        </header>

        {/* Viewer area */}
        <div className="flex flex-1 items-center justify-center px-6 py-8">
          <div className="flex items-center justify-center gap-8 md:gap-12 w-full">
            {/* Previous */}
            <button
              onClick={() => navigate(-1)}
              disabled={currentItem === 1}
              aria-label="Previous post"
              className="shrink-0 p-3 opacity-40 hover:opacity-100 disabled:opacity-10 transition-opacity"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              >
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>

            {/* Content viewer */}
            <div className="relative h-[min(76vh,760px)] aspect-[9/16] max-w-[calc(100vw-180px)] border border-black/15 rounded-xl overflow-hidden flex items-center justify-center">
              <span className="text-xs tracking-widest text-black/25">
                {platform} / {activeCollection}
              </span>

              <div className="absolute bottom-4 left-0 right-0 text-center">
                <span className="text-[10px] tracking-widest text-black/40">
                  {currentItem}
                </span>
              </div>
            </div>

            {/* Next */}
            <button
              onClick={() => navigate(1)}
              aria-label="Next post"
              className="shrink-0 p-3 opacity-40 hover:opacity-100 transition-opacity"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              >
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          </div>
        </div>

        {/* Bottom information */}
        <footer className="h-12 shrink-0 flex items-center justify-center text-[10px] tracking-widest text-black/35">
          {platform} — {activeCollection} — {currentItem}
        </footer>

        {/* Menu overlay */}
        {menuOpen && (
          <div className="absolute left-4 top-16 z-20 w-48 border border-black/15 bg-white p-5 shadow-sm">
            <button
              onClick={() => setMenuOpen(false)}
              className="absolute right-3 top-3 text-xs"
              aria-label="Close menu"
            >
              ✕
            </button>

            <nav className="mt-5 flex flex-col gap-5 text-xs">
              <button className="text-left">Library</button>
              <button className="text-left">Import saves</button>
              <button className="text-left">Settings</button>
            </nav>
          </div>
        )}
      </section>
    </main>
  );
}
