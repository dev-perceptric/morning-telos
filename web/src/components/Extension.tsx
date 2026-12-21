"use client";

// Settings, Chrome extension: connects the Morning Telos extension in this browser, the way Omniscient's Settings,
// Chrome extension does. The extension opens this page from its side panel. A click on Connect this browser makes the
// browser its own sign-in session (POST /api/extension/connect) and hands it to the extension on this page only
// (src/lib/extensionConnect.ts). The extension never asks for a password.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { EXTENSION_MARK, handoverMessage, isConnected, type ConnectAnswer } from "@/lib/extensionConnect";
import { callApi } from "./nav";
import { ArtAsk, ArtButton, ArtSidePanel, ArtToolbar, HowItWorks } from "./HowItWorks";
import { Icon } from "./icons";
import { ErrorText, Notice } from "./ui";

export function ExtensionSettings({ sb }: { sb: SupabaseClient }) {
  const [found, setFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  // The extension marks the page as it loads. Look again for a moment in case it is still starting.
  useEffect(() => {
    const look = () => setFound(document.documentElement.dataset[EXTENSION_MARK] === "1");
    look();
    const t = window.setInterval(look, 500);
    const stop = window.setTimeout(() => window.clearInterval(t), 4000);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(stop);
    };
  }, []);

  async function connect() {
    setBusy(true);
    setError("");
    try {
      const out = await callApi<ConnectAnswer>(sb, "/api/extension/connect", {});
      const msg = handoverMessage(out);
      if (!msg) throw new Error("We couldn't connect this browser. Try again.");
      const ok = await new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => {
          window.removeEventListener("message", on);
          resolve(false);
        }, 5000);
        function on(e: MessageEvent) {
          if (e.source !== window || e.origin !== window.location.origin || !isConnected(e.data)) return;
          window.clearTimeout(timer);
          window.removeEventListener("message", on);
          resolve(true);
        }
        window.addEventListener("message", on);
        window.postMessage(msg, window.location.origin);
      });
      if (!ok) throw new Error("The extension didn't answer. Reload this page and try again.");
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <HowItWorks
        steps={[
          {
            title: "Add the extension",
            text: "Add Morning Telos to Chrome. Its button sits in your toolbar.",
            art: <ArtToolbar />,
          },
          {
            title: "Connect this browser",
            text: "Click Connect on this page. You never type a password in the extension.",
            art: <ArtButton label="Connect this browser" />,
          },
          {
            title: "Chat from any page",
            text: "Open the side panel and attach the page you're on, so your team sees what you see.",
            art: <ArtSidePanel agents={["chief", "sales", "support"]} />,
          },
          {
            title: "Approve without switching tabs",
            text: "Say yes or no to your team's work right from the panel.",
            art: <ArtAsk ask="Help me answer this review" agent="support" result="Reply ready" />,
          },
        ]}
      />
      <section className="card pad">
        <div className="ext-status">
          <span className={`ext-dot${done ? " on" : found ? " found" : ""}`} aria-hidden="true">
            <Icon name={done ? "tick" : "puzzle"} small />
          </span>
          <span className="min-w-0 flex-1">
            <b className="block text-[14px]">{done ? "This browser is connected" : found ? "We found the extension in this browser" : "We don't see the extension in this browser yet"}</b>
            <small className="block text-[12.5px] text-ink-4">
              {done
                ? "You can close this tab and open Morning Telos from the toolbar."
                : found
                  ? "Connect it to sign the extension in as you. You can sign out in the extension at any time."
                  : "Add the Morning Telos extension to Chrome, then open this page again."}
            </small>
          </span>
          {found && !done ? (
            <button type="button" className="btn primary" disabled={busy} onClick={connect}>
              {busy ? "Connecting" : "Connect this browser"}
            </button>
          ) : null}
        </div>
        <p className="hint-s mt-3">It reads a page only when you click, and it never sends anything on its own.</p>
        {done ? (
          <div className="mt-3">
            <Notice>All set. Your team is one click away on any page.</Notice>
          </div>
        ) : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
      </section>
    </>
  );
}
