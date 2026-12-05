// What someone typed in "add a place", kept in this tab so signing in (full-page redirect) or picking a
// spot on the map doesn't wipe it. Best-effort: if storage is blocked the form just starts empty.

const DRAFT_KEY = "gmt_add_draft";
const REOPEN_KEY = "gmt_add_reopen";
const MAX_AGE_MS = 30 * 60 * 1000;

export function saveAddDraft(draft: object): void {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), draft }));
  } catch {}
}

export function readAddDraft<T>(): Partial<T> {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) ?? "null");
    return saved && Date.now() - saved.at < MAX_AGE_MS ? (saved.draft as Partial<T>) : {};
  } catch {
    return {};
  }
}

export function clearAddDraft(): void {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
    window.sessionStorage.removeItem(REOPEN_KEY);
  } catch {}
}

/** Open the form again if the page reloads on the way back from signing in. */
export function markAddReopen(): void {
  try { window.sessionStorage.setItem(REOPEN_KEY, "1"); } catch {}
}

export function clearAddReopen(): void {
  try { window.sessionStorage.removeItem(REOPEN_KEY); } catch {}
}

export function takeAddReopen(): boolean {
  try {
    const wanted = window.sessionStorage.getItem(REOPEN_KEY) === "1";
    window.sessionStorage.removeItem(REOPEN_KEY);
    return wanted;
  } catch {
    return false;
  }
}
