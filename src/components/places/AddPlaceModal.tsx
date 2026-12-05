"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { X, MapPin, Phone, Globe, Clock, Star, Send, Loader2, Search, ChevronDown } from "lucide-react";
import type { Place, PlaceCategory } from "@/types/places";
import { PLACE_CATEGORY_LABELS, PLACE_CATEGORY_COLORS, VISIBLE_CATEGORIES } from "@/types/places";
import { useSession } from "@/lib/useSession";
import { signInWithGoogle } from "@/lib/sign-in";
import { track } from "@/lib/analytics";
import { clearAddDraft, clearAddReopen, markAddReopen, readAddDraft, saveAddDraft } from "@/lib/add-place-draft";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CATEGORY_EMOJI: Record<PlaceCategory, string> = {
  doctor: "🩺", clinic: "🏥", cafe: "☕", kids: "🧸",
  sport: "⚽", attraction: "🎭", food: "🍴",
  cosmetics: "💄",
};

const ALL_CATEGORIES = VISIBLE_CATEGORIES;

interface GeoSuggestion {
  id: string;
  place_name: string;
  lon: number;
  lat: number;
}

function StarInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [hover, setHover] = useState(0);
  return (
    <div className="flex gap-1" dir="ltr">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          onMouseEnter={() => setHover(n)}
          onMouseLeave={() => setHover(0)}
          onClick={() => onChange(n)}
          className="transition-transform active:scale-90"
        >
          <Star style={{ width: 26, height: 26, fill: (hover || value) >= n ? "#C8A24B" : "none", color: (hover || value) >= n ? "#C8A24B" : "#CBD5E0" }} />
        </button>
      ))}
    </div>
  );
}

interface Draft {
  location: { lon: number; lat: number } | null;
  locationLabel: string;
  name: string;
  category: PlaceCategory | null;
  address: string;
  description: string;
  phone: string;
  website: string;
  hours: string;
  showMoreFields: boolean;
  isPrivate: boolean;
  consentContact: string;
  showReview: boolean;
  reviewRating: number;
  reviewText: string;
  reviewAnonymous: boolean;
  reviewerName: string;
}

// ─── Component ────────────────────────────────────────────────────────────────

export interface AddPlaceModalProps {
  initialLocation?: { lon: number; lat: number } | null;
  onClose: () => void;
  onSuccess: (place: Place) => void;
  onPickPin: () => void;
}

export function AddPlaceModal({ initialLocation, onClose, onSuccess, onPickPin }: AddPlaceModalProps) {
  const { user, session, loading } = useSession();
  const [draft] = useState(() => readAddDraft<Draft>());

  // Location state — can come from initialLocation (pin) or from geocode search
  const [resolvedLocation, setResolvedLocation] = useState<{ lon: number; lat: number } | null>(
    initialLocation ?? draft.location ?? null
  );
  const [locationLabel, setLocationLabel] = useState<string>(
    initialLocation ? `${initialLocation.lat.toFixed(5)}, ${initialLocation.lon.toFixed(5)}` : draft.locationLabel ?? ""
  );

  // Sync when parent passes a new pin location (after map pick)
  useEffect(() => {
    if (!initialLocation) return;
    setResolvedLocation(initialLocation);
    // Reverse geocode to get a human-readable label
    fetch(`/api/geocode/reverse?lon=${initialLocation.lon}&lat=${initialLocation.lat}`)
      .then((r) => r.json())
      .then((d) => { if (d.place_name) setLocationLabel(d.place_name); })
      .catch(() => setLocationLabel(`${initialLocation.lat.toFixed(5)}, ${initialLocation.lon.toFixed(5)}`));
  }, [initialLocation]);

  // Address autocomplete
  const [locationSearch, setLocationSearch] = useState("");
  const [suggestions, setSuggestions] = useState<GeoSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    if (locationSearch.trim().length < 3) { setSuggestions([]); setShowSuggestions(false); return; }
    setSuggestLoading(true);
    suggestTimer.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/geocode/suggest?q=${encodeURIComponent(locationSearch)}&city=גבעתיים`);
        const d = await res.json();
        setSuggestions(d.suggestions ?? []);
        setShowSuggestions(true);
      } catch {
        setSuggestions([]);
      } finally {
        setSuggestLoading(false);
      }
    }, 350);
    return () => { if (suggestTimer.current) clearTimeout(suggestTimer.current); };
  }, [locationSearch]);

  const selectSuggestion = (s: GeoSuggestion) => {
    setResolvedLocation({ lon: s.lon, lat: s.lat });
    setLocationLabel(s.place_name);
    setAddress(s.place_name.split(",")[0] ?? s.place_name);
    setLocationSearch("");
    setSuggestions([]);
    setShowSuggestions(false);
  };

  const clearLocation = () => {
    setResolvedLocation(null);
    setLocationLabel("");
    setLocationSearch("");
  };

  // Form state
  const [name, setName] = useState(draft.name ?? "");
  const [category, setCategory] = useState<PlaceCategory | null>(draft.category ?? null);
  const [address, setAddress] = useState(draft.address ?? "");
  const [description, setDescription] = useState(draft.description ?? "");
  const [phone, setPhone] = useState(draft.phone ?? "");
  const [website, setWebsite] = useState(draft.website ?? "");
  const [hours, setHours] = useState(draft.hours ?? "");
  const [showMoreFields, setShowMoreFields] = useState(draft.showMoreFields ?? false);
  // A private person (babysitter, caregiver) is saved hidden until she agrees; we need a way to ask her
  const [isPrivate, setIsPrivate] = useState(draft.isPrivate ?? false);
  const [consentContact, setConsentContact] = useState(draft.consentContact ?? "");
  const [savedHidden, setSavedHidden] = useState(false);
  const [savedHeld, setSavedHeld] = useState(false); // a normal place the automatic check held for a quick look
  const isPrivatePerson = category === "kids" && isPrivate;

  // Review
  const [showReview, setShowReview] = useState(draft.showReview ?? false);
  const [reviewRating, setReviewRating] = useState(draft.reviewRating ?? 0);
  const [reviewText, setReviewText] = useState(draft.reviewText ?? "");
  const [reviewAnonymous, setReviewAnonymous] = useState(draft.reviewAnonymous ?? true);
  const [reviewerName, setReviewerName] = useState(draft.reviewerName ?? "");

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = name.trim().length > 0 && category !== null && !submitting
    && (isPrivatePerson ? consentContact.trim().length > 0 : resolvedLocation !== null);

  const signedOut = !loading && !user;
  const missing = [
    !isPrivatePerson && !resolvedLocation ? "מיקום" : null,
    !name.trim() ? "שם המקום" : null,
    !category ? "קטגוריה" : null,
    isPrivatePerson && !consentContact.trim() ? "מייל או טלפון לבקשת הסכמה" : null,
  ].filter(Boolean) as string[];

  const keepDraft = () => saveAddDraft({
    location: resolvedLocation, locationLabel, name, category, address, description, phone, website, hours,
    showMoreFields, isPrivate, consentContact, showReview, reviewRating, reviewText, reviewAnonymous, reviewerName,
  } satisfies Draft);

  const startSignIn = () => {
    keepDraft();
    markAddReopen();
    track("add_place_signin_click", undefined, null);
    void signInWithGoogle("/");
  };

  // Signed in without a reload (Google's window on our page): nothing to reopen later
  useEffect(() => { if (user) clearAddReopen(); }, [user]);

  // The send button never does nothing: it signs in, says what is missing, or sends
  const handleSend = () => {
    if (loading || submitting) return;
    if (!user) { startSignIn(); return; }
    if (missing.length > 0) {
      track("add_place_missing", { fields: missing }, null);
      setError(`כדי לשלוח חסר: ${missing.join(", ")}`);
      return;
    }
    void submit();
  };

  const submit = useCallback(async () => {
    if (!canSubmit || !user || !session) return;
    if (!isPrivatePerson && !resolvedLocation) { setError("נא לבחור מיקום"); return; }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/places", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          name: name.trim(),
          place_category: category,
          lon: isPrivatePerson ? null : resolvedLocation?.lon ?? null,
          lat: isPrivatePerson ? null : resolvedLocation?.lat ?? null,
          address: isPrivatePerson ? null : address.trim() || locationLabel || null,
          description: description.trim() || null,
          phone: phone.trim() || null,
          website: website.trim() || null,
          hours: hours.trim() || null,
          review_rating: showReview && reviewRating > 0 ? reviewRating : null,
          review_text: showReview ? reviewText.trim() || null : null,
          review_is_anonymous: reviewAnonymous,
          reviewer_public_name: !reviewAnonymous ? reviewerName.trim() || null : null,
          is_private_person: isPrivatePerson,
          consent_contact: isPrivatePerson ? consentContact.trim() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "שגיאה בשמירה");
      track("add_place_sent", { category: category ?? "" }, null);
      clearAddDraft();
      if (data.hidden) { setSavedHeld(!!data.held); setSavedHidden(true); return; }
      onSuccess(data.place as Place);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "שגיאה";
      track("add_place_failed", { message }, null);
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, user, session, resolvedLocation, name, category, address, locationLabel, description, phone, website, hours, showReview, reviewRating, reviewText, reviewAnonymous, reviewerName, isPrivatePerson, consentContact, onSuccess]);

  const inputStyle = {
    background: "#fff", border: "1px solid #E5E9F0", borderRadius: 12,
    padding: "11px 14px", fontSize: 14, color: "#0F1A2E", outline: "none",
    width: "100%", boxSizing: "border-box" as const,
  };

  if (savedHidden) {
    return (
      <div className="flex flex-col h-full bg-white items-center justify-center text-center" dir="rtl" style={{ padding: 28 }}>
        <span style={{ fontSize: 36 }}>🙏</span>
        <h2 className="font-hebrew font-bold mt-3" style={{ fontSize: 17, color: "#0A2B6B" }}>{savedHeld ? "תודה! המקום נשמר" : "תודה! ההמלצה נשמרה"}</h2>
        <p className="font-hebrew mt-2" style={{ fontSize: 14, color: "#4A5568", lineHeight: 1.7, maxWidth: 320 }}>
          {savedHeld ? "נעבור עליו בקצרה והוא יופיע באתר. תודה שאתם עוזרים להשלים את המפה. ⭐ +5 נקודות אחרי האישור." : "נפנה אליה לבקש הסכמה, והיא תופיע באתר רק אחרי שתאשר."}
        </p>
        <button type="button" onClick={onClose} className="font-hebrew font-bold mt-5"
          style={{ padding: "11px 28px", borderRadius: 14, background: "linear-gradient(135deg, #0A2B6B, #1F5BB5)", color: "#fff", fontSize: 14, border: "none", cursor: "pointer" }}>
          סגירה
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-white" dir="rtl">

      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 shrink-0" style={{ borderBottom: "1px solid #E5E9F0" }}>
        <button type="button" onClick={onClose} className="flex items-center justify-center"
          style={{ width: 32, height: 32, borderRadius: "50%", background: "#F5F6FA", border: "none", cursor: "pointer" }}>
          <X style={{ width: 16, height: 16, color: "#4A5568" }} />
        </button>
        <h2 className="font-hebrew font-bold" style={{ fontSize: 16, color: "#0A2B6B", }}>
          הוסף מקום
        </h2>
        <button type="button" onClick={handleSend} disabled={loading || submitting}
          className="flex items-center gap-1.5 font-hebrew font-bold"
          style={{ padding: "8px 18px", borderRadius: 12, fontSize: 13, border: "none", cursor: "pointer", background: signedOut || canSubmit ? "linear-gradient(135deg, #0A2B6B, #1F5BB5)" : "#C5CDD8", color: "#fff" }}>
          {submitting ? <Loader2 style={{ width: 14, height: 14 }} className="animate-spin" /> : <><Send style={{ width: 13, height: 13 }} />{signedOut ? "התחברות" : "שלח"}</>}
        </button>
      </div>

      {/* Scrollable form */}
      <div className="flex-1 overflow-y-auto" style={{ padding: "20px 20px 48px" }}>

        {signedOut && (
          <div className="mb-4 rounded-xl p-3" style={{ background: "#FFF8E6", border: "1px solid #F2D9A0" }}>
            <p className="font-hebrew text-sm font-semibold" style={{ color: "#0A2B6B", lineHeight: 1.6 }}>
              כדי להוסיף מקום צריך להתחבר עם Google. מה שכבר כתבתם יישמר.
            </p>
            <button type="button" onClick={startSignIn} className="font-hebrew font-bold w-full mt-2"
              style={{ padding: "11px 0", borderRadius: 12, background: "linear-gradient(135deg, #0A2B6B, #1F5BB5)", color: "#fff", fontSize: 14, border: "none", cursor: "pointer" }}>
              התחברות עם Google
            </button>
          </div>
        )}

        {/* ── Location (none for a private person: we never show where she lives) ── */}
        {!isPrivatePerson && <div className="mb-4">
          <label className="font-hebrew font-bold text-xs mb-1.5 block" style={{ color: "#8A95A8" }}>
            מיקום <span style={{ color: "#C53030" }}>*</span>
          </label>

          {resolvedLocation ? (
            // Location is set
            <div className="flex items-start gap-2 rounded-xl p-3" style={{ background: "#F0F7FF", border: "1px solid #C3DCF8" }}>
              <MapPin style={{ width: 15, height: 15, color: "#1F5BB5", flexShrink: 0, marginTop: 2 }} />
              <p className="font-hebrew text-sm flex-1 leading-snug" style={{ color: "#0A2B6B" }}>
                {locationLabel || `${resolvedLocation.lat.toFixed(5)}, ${resolvedLocation.lon.toFixed(5)}`}
              </p>
              <button type="button" onClick={clearLocation}
                className="font-hebrew font-semibold shrink-0 text-xs" style={{ color: "#8A95A8", background: "none", border: "none", cursor: "pointer" }}>
                שנה
              </button>
            </div>
          ) : (
            // No location — show search + pin option
            <div className="relative">
              <div className="relative">
                <Search style={{ width: 15, height: 15, color: "#8A95A8", position: "absolute", top: "50%", transform: "translateY(-50%)", insetInlineStart: 13, pointerEvents: "none" }} />
                <input
                  type="text"
                  value={locationSearch}
                  onChange={(e) => setLocationSearch(e.target.value)}
                  onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
                  placeholder="חפש כתובת בגבעתיים..."
                  className="w-full font-hebrew"
                  style={{ ...inputStyle, paddingInlineStart: 40 }}
                />
                {suggestLoading && (
                  <Loader2 style={{ width: 14, height: 14, color: "#8A95A8", position: "absolute", top: "50%", transform: "translateY(-50%)", insetInlineEnd: 12 }} className="animate-spin" />
                )}
              </div>

              {/* Suggestions dropdown */}
              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute w-full z-10 rounded-xl overflow-hidden" style={{ top: "calc(100% + 4px)", border: "1px solid #E5E9F0", background: "#fff", boxShadow: "0 8px 24px rgba(10,43,107,.12)" }}>
                  {suggestions.map((s) => (
                    <button key={s.id} type="button" onMouseDown={() => selectSuggestion(s)}
                      className="w-full flex items-start gap-2.5 px-3 py-2.5 text-start hover:bg-[#F6F9FE] font-hebrew">
                      <MapPin style={{ width: 13, height: 13, color: "#8A95A8", flexShrink: 0, marginTop: 3 }} />
                      <span className="text-sm text-[#374151] leading-snug">{s.place_name}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Pin on map fallback */}
              <button type="button" onClick={() => { keepDraft(); onPickPin(); }}
                className="flex items-center gap-1.5 font-hebrew font-semibold mt-2"
                style={{ fontSize: 12, color: "#1F5BB5", background: "none", border: "none", cursor: "pointer", padding: "4px 0" }}>
                <MapPin style={{ width: 13, height: 13 }} />
                סמן על המפה במקום
              </button>
            </div>
          )}
        </div>}

        {/* ── Name ─────────────────────────────────────────────────────────── */}
        <div className="mb-4">
          <label className="font-hebrew font-bold text-xs mb-1.5 block" style={{ color: "#8A95A8" }}>
            שם המקום <span style={{ color: "#C53030" }}>*</span>
          </label>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="לדוגמה: ד״ר כהן, בית קפה הפינה..."
            className="w-full font-hebrew" style={inputStyle}
            onFocus={(e) => { e.target.style.borderColor = "#1F5BB5"; }}
            onBlur={(e) => { e.target.style.borderColor = "#E5E9F0"; }} />
        </div>

        {/* ── Category ─────────────────────────────────────────────────────── */}
        <div className="mb-4">
          <label className="font-hebrew font-bold text-xs mb-2 block" style={{ color: "#8A95A8" }}>
            קטגוריה <span style={{ color: "#C53030" }}>*</span>
          </label>
          <div className="flex flex-wrap gap-2">
            {ALL_CATEGORIES.map((cat) => {
              const active = category === cat;
              const color = PLACE_CATEGORY_COLORS[cat];
              return (
                <button key={cat} type="button" onClick={() => setCategory(cat)}
                  className="flex items-center gap-1.5 font-hebrew font-semibold"
                  style={{ padding: "7px 13px", borderRadius: 999, fontSize: 12, border: "1.5px solid", cursor: "pointer", whiteSpace: "nowrap", background: active ? color : "#fff", color: active ? "#fff" : "#4A5568", borderColor: active ? color : "#E5E9F0", boxShadow: active ? `0 2px 8px ${color}40` : "none", transition: "all .15s" }}>
                  <span>{CATEGORY_EMOJI[cat]}</span>{PLACE_CATEGORY_LABELS[cat]}
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Private person (kids only) ───────────────────────────────────── */}
        {category === "kids" && (
          <div className="mb-4 rounded-xl p-3" style={{ background: "#F6F9FE", border: "1px solid #E5E9F0" }}>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} style={{ accentColor: "#0A2B6B" }} />
              <span className="font-hebrew text-sm font-semibold" style={{ color: "#0A2B6B" }}>זה אדם פרטי (בייביסיטר / מטפלת)</span>
            </label>
            {isPrivate && (
              <>
                <p className="font-hebrew text-xs mt-2" style={{ color: "#4A5568", lineHeight: 1.6 }}>
                  אנחנו לא מפרסמים אנשים פרטיים בלי הסכמתם. ההמלצה תישמר, ונפנה אליה לבקש אישור לפני שתופיע באתר.
                  לא צריך מיקום: לא נציג איפה היא גרה.
                </p>
                <input type="text" value={consentContact} onChange={(e) => setConsentContact(e.target.value)}
                  placeholder="מייל או טלפון שלה, כדי שנבקש הסכמה *" dir="auto"
                  className="w-full font-hebrew mt-2" style={inputStyle} />
                <p className="font-hebrew mt-1" style={{ fontSize: 12, color: "#8A95A8" }}>הפרטים האלה נשארים אצלנו ולא מוצגים באתר.</p>
              </>
            )}
          </div>
        )}

        {/* ── More details toggle ───────────────────────────────────────────── */}
        {!isPrivatePerson && <button type="button" onClick={() => setShowMoreFields(!showMoreFields)}
          className="flex items-center gap-1.5 font-hebrew font-semibold mb-3 w-full"
          style={{ fontSize: 13, color: "#1F5BB5", background: "none", border: "none", cursor: "pointer", padding: "6px 0", borderTop: "1px solid #F0F3FA" }}>
          <ChevronDown style={{ width: 15, height: 15, transform: showMoreFields ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
          {showMoreFields ? "הסתר פרטים נוספים" : "הוסף פרטים (כתובת, טלפון, שעות...)"}
        </button>}

        {showMoreFields && !isPrivatePerson && (
          <div className="space-y-3 mb-4">
            {/* Address */}
            <input type="text" value={address} onChange={(e) => setAddress(e.target.value)}
              placeholder="כתובת מלאה (לתצוגה על הכרטיס)"
              className="w-full font-hebrew" style={inputStyle}
              onFocus={(e) => { e.target.style.borderColor = "#1F5BB5"; }}
              onBlur={(e) => { e.target.style.borderColor = "#E5E9F0"; }} />

            <div className="grid grid-cols-2 gap-2">
              <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
                placeholder="📞 טלפון" className="font-hebrew" style={inputStyle}
                onFocus={(e) => { e.target.style.borderColor = "#1F5BB5"; }}
                onBlur={(e) => { e.target.style.borderColor = "#E5E9F0"; }} />
              <input type="url" value={website} onChange={(e) => setWebsite(e.target.value)}
                placeholder="🌐 אתר" className="font-hebrew" dir="ltr" style={inputStyle}
                onFocus={(e) => { e.target.style.borderColor = "#1F5BB5"; }}
                onBlur={(e) => { e.target.style.borderColor = "#E5E9F0"; }} />
            </div>

            <input type="text" value={hours} onChange={(e) => setHours(e.target.value)}
              placeholder="🕐 שעות פעילות (לדוגמה: א׳-ה׳ 9-18, או א׳,ג׳ 10-12, ב׳ 10-14)"
              className="w-full font-hebrew" style={inputStyle}
              onFocus={(e) => { e.target.style.borderColor = "#1F5BB5"; }}
              onBlur={(e) => { e.target.style.borderColor = "#E5E9F0"; }} />

            <textarea value={description} onChange={(e) => setDescription(e.target.value)}
              placeholder="תיאור קצר..." rows={2}
              className="w-full font-hebrew resize-none"
              style={{ ...inputStyle, lineHeight: 1.6 }}
              onFocus={(e) => { e.target.style.borderColor = "#1F5BB5"; }}
              onBlur={(e) => { e.target.style.borderColor = "#E5E9F0"; }} />
          </div>
        )}

        {/* ── Review ───────────────────────────────────────────────────────── */}
        <div className="rounded-2xl overflow-hidden" style={{ border: "1px solid #E5E9F0" }}>
          <button type="button" onClick={() => setShowReview(!showReview)}
            className="w-full flex items-center justify-between font-hebrew font-bold px-4 py-3"
            style={{ background: "#F6F9FE", border: "none", cursor: "pointer", fontSize: 13, color: "#0A2B6B" }}>
            <span className="flex items-center gap-2">
              <Star style={{ width: 14, height: 14, fill: showReview ? "#C8A24B" : "none", color: showReview ? "#C8A24B" : "#0A2B6B" }} />
              הוסף המלצה ראשונה (אופציונלי)
            </span>
            <span style={{ fontSize: 12, color: "#8A95A8", fontWeight: 500 }}>{showReview ? "▲" : "▼"}</span>
          </button>

          {showReview && (
            <div className="px-4 py-3 space-y-3">
              <StarInput value={reviewRating} onChange={setReviewRating} />
              <textarea value={reviewText} onChange={(e) => setReviewText(e.target.value)}
                placeholder="שתפו את הניסיון שלכם..." rows={2}
                className="w-full font-hebrew resize-none"
                style={{ ...inputStyle, lineHeight: 1.6 }} />
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input type="checkbox" checked={reviewAnonymous} onChange={(e) => setReviewAnonymous(e.target.checked)} style={{ accentColor: "#0A2B6B" }} />
                <span className="font-hebrew text-xs" style={{ color: "#4A5568" }}>שליחה אנונימית</span>
              </label>
              {!reviewAnonymous && (
                <input type="text" value={reviewerName} onChange={(e) => setReviewerName(e.target.value)}
                  placeholder="שם לתצוגה" className="w-full font-hebrew" style={inputStyle} />
              )}
            </div>
          )}
        </div>

        {error && <p className="font-hebrew text-sm mt-3" style={{ color: "#C53030" }}>{error}</p>}
        {signedOut && (
          <button type="button" onClick={startSignIn} className="font-hebrew font-bold w-full mt-4"
            style={{ padding: "12px 0", borderRadius: 14, background: "linear-gradient(135deg, #0A2B6B, #1F5BB5)", color: "#fff", fontSize: 14, border: "none", cursor: "pointer" }}>
            התחברות עם Google כדי לשלוח
          </button>
        )}
      </div>
    </div>
  );
}
