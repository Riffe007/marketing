"use client"; // Error boundaries must be Client Components.

import { useEffect } from "react";

/**
 * Last resort, shown when the root layout itself fails. It replaces the whole
 * document, so the app's stylesheet and fonts are not available: styles are inline.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : undefined;

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1rem",
          boxSizing: "border-box",
          fontFamily: "Poppins, system-ui, -apple-system, 'Segoe UI', sans-serif",
          color: "#f6f8fc",
          background:
            "radial-gradient(120% 80% at 20% 0%, #0b6fae 0%, transparent 60%), radial-gradient(100% 70% at 90% 100%, #c9820f 0%, transparent 55%), #04235c",
        }}
      >
        <title>Something went wrong · SAVI Marketing Hub</title>
        <div
          role="alert"
          style={{
            maxWidth: "26rem",
            width: "100%",
            textAlign: "center",
            padding: "1.5rem",
            borderRadius: "1.25rem",
            border: "1px solid rgb(255 255 255 / 0.16)",
            background: "rgb(3 24 64 / 0.7)",
            boxShadow: "0 10px 30px -12px rgb(0 0 0 / 0.45)",
          }}
        >
          <p style={{ margin: 0, fontSize: "0.875rem", fontWeight: 600, letterSpacing: "0.05em", color: "#faa61a" }}>
            SAVI Marketing Hub
          </p>
          <h1 style={{ margin: "0.75rem 0", fontSize: "1.25rem", fontWeight: 600 }}>Something went wrong</h1>
          <p style={{ margin: "0 0 1.25rem", fontSize: "0.875rem", lineHeight: 1.5, color: "rgb(255 255 255 / 0.8)" }}>
            The hub did not load properly. It is usually a passing problem, so please try again. Nothing you had saved
            has been lost.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", justifyContent: "center" }}>
            <button
              type="button"
              onClick={() => retry()}
              style={{
                cursor: "pointer",
                border: 0,
                borderRadius: "0.75rem",
                padding: "0.5rem 1rem",
                fontSize: "0.875rem",
                fontWeight: 500,
                fontFamily: "inherit",
                background: "#ffffff",
                color: "#04235c",
              }}
            >
              Try again
            </button>
            {/* A full page load, not a client navigation: the app around this page is broken. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{
                borderRadius: "0.75rem",
                padding: "0.5rem 1rem",
                fontSize: "0.875rem",
                fontWeight: 500,
                textDecoration: "none",
                color: "#ffffff",
                border: "1px solid rgb(255 255 255 / 0.24)",
                background: "rgb(255 255 255 / 0.1)",
              }}
            >
              Go to the home screen
            </a>
          </div>
          {digest && (
            <p style={{ margin: "1.25rem 0 0", fontSize: "0.75rem", color: "rgb(255 255 255 / 0.6)" }}>
              If it keeps happening, send this reference to an admin:{" "}
              <span style={{ fontFamily: "ui-monospace, monospace" }}>{digest}</span>
            </p>
          )}
        </div>
      </body>
    </html>
  );
}
