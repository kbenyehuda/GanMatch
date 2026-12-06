"use client";

import { useEffect, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { onInAppSignInBlocked } from "@/lib/sign-in";
import { track } from "@/lib/analytics";
import { phoneKind, type PhoneKind } from "@/lib/install-prompt";

/**
 * Shown when someone taps "sign in" inside Facebook / Instagram / WhatsApp's built-in browser.
 * Google often refuses to sign in there, so we show how to open the page in the real browser:
 * one tap on Android, the app's own ⋯ menu on iPhone, copy-link as the backup.
 */
export function InAppSignInSheet() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [kind, setKind] = useState<PhoneKind>("other");

  useEffect(() => onInAppSignInBlocked(() => {
    setCopied(false);
    const k = phoneKind();
    setKind(k);
    track("inapp_sheet_shown", { kind: k }, null);
    setOpen(true);
  }), []);

  if (!open) return null;

  const url = typeof window !== "undefined" ? window.location.href : "";
  const intentUrl = typeof window !== "undefined"
    ? `intent://${window.location.host}${window.location.pathname}${window.location.search}#Intent;scheme=https;package=com.android.chrome;end`
    : "#";

  const copy = async () => {
    track("inapp_sheet_copy", { kind }, null);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Clipboard blocked: show the link so a long-press can copy it
      window.prompt("העתיקו את הקישור:", url);
    }
  };

  const primary = { padding: "12px 16px", borderRadius: 14, background: "linear-gradient(135deg,#0A2B6B,#1F5BB5)", color: "#fff", border: "none", fontSize: 15, cursor: "pointer" } as const;
  const secondary = { padding: "12px 16px", borderRadius: 14, background: "#fff", color: "#0A2B6B", border: "1.5px solid #C7D2E6", fontSize: 15, cursor: "pointer" } as const;

  return (
    <div className="fixed inset-0 flex items-end justify-center" dir="rtl" style={{ zIndex: 500, background: "rgba(10,20,40,.55)" }}
      onClick={() => setOpen(false)}>
      <div className="font-hebrew w-full" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="התחברות בדפדפן הרגיל"
        style={{ maxWidth: 460, background: "#fff", borderRadius: "22px 22px 0 0", padding: "20px 20px calc(20px + env(safe-area-inset-bottom, 0px))", boxShadow: "0 -12px 40px rgba(10,43,107,.25)" }}>
        <div style={{ fontSize: 17, fontWeight: 800, color: "#0A2B6B" }}>כדי להתחבר, פתחו בדפדפן הרגיל</div>
        <p style={{ fontSize: 14, color: "#4A5568", lineHeight: 1.6, marginTop: 8 }}>
          Google לא תמיד מאפשר להתחבר מהדפדפן שבתוך פייסבוק / וואטסאפ.
        </p>

        {kind === "ios" && (
          <ol style={{ margin: "14px 0 0", padding: 0, listStyle: "none", fontSize: 15, color: "#0F1A2E", lineHeight: 1.5 }}>
            <Step n={1}>
              לחצו על
              <span className="inline-flex items-center justify-center align-middle" style={{ margin: "0 6px", width: 34, height: 24, borderRadius: 7, border: "1.5px solid #C7D2E6" }}>
                <MoreHorizontal style={{ width: 18, height: 18 }} aria-label="תפריט" />
              </span>
              בפינת המסך
            </Step>
            <Step n={2}>בחרו <b>״פתיחה בדפדפן״</b> או <b>״פתיחה ב-Safari״</b></Step>
            <Step n={3}>שם לחצו שוב על <b>״התחברות״</b></Step>
          </ol>
        )}

        <div className="flex flex-col gap-2.5" style={{ marginTop: 14 }}>
          {kind === "android" && (
            <a href={intentUrl} onClick={() => track("inapp_sheet_open_chrome", { kind }, null)}
              className="text-center font-bold" style={{ ...primary, textDecoration: "none" }}>
              פתיחה ב-Chrome
            </a>
          )}
          {kind === "ios" && (
            <p style={{ fontSize: 13, color: "#6B7A99", margin: 0, textAlign: "center" }}>אין אפשרות כזו בתפריט?</p>
          )}
          <button type="button" onClick={copy} className="font-bold" style={kind === "other" ? primary : secondary}>
            {copied ? "הקישור הועתק ✓" : "העתקת קישור"}
          </button>
          {copied && (
            <p style={{ fontSize: 13, color: "#4A5568", lineHeight: 1.5, margin: 0 }}>
              עכשיו פותחים {kind === "ios" ? "את Safari" : "את הדפדפן"} ומדביקים בשורת הכתובת.
            </p>
          )}
          <button type="button" onClick={() => setOpen(false)}
            style={{ background: "none", border: 0, color: "#6B7A99", fontSize: 13, textDecoration: "underline", cursor: "pointer", padding: 4 }}>
            להמשיך לגלוש בלי להתחבר
          </button>
        </div>
      </div>
    </div>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2.5" style={{ marginTop: n === 1 ? 0 : 10 }}>
      <span className="flex items-center justify-center shrink-0 font-bold" style={{ width: 24, height: 24, borderRadius: "50%", background: "#0A2B6B", color: "#fff", fontSize: 13 }}>{n}</span>
      <span>{children}</span>
    </li>
  );
}
