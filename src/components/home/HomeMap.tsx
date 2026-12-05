"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapContainer } from "@/components/map/MapContainer";
import { AuthButton } from "@/components/auth/AuthButton";
import { ConnectionGate, SKIP_LOGIN_STORAGE_KEY } from "@/components/auth/ConnectionGate";
import { signInWithGoogle, takeReturnPath } from "@/lib/sign-in";
import { takeAddReopen } from "@/lib/add-place-draft";
import { IntroOverlay, INTRO_SEEN_STORAGE_KEY } from "@/components/home/IntroOverlay";
import { PlaceFeedPanel } from "@/components/places/PlaceFeedPanel";
import { CategoryTabs, FilterPills } from "@/components/places/CategoryFilterBar";
import { buildFacets, setFacetValues, clearCategoryFilters, applyFacetFilters, pinFacetKey } from "@/components/places/filter-facets";
import { PlaceDetail } from "@/components/places/PlaceDetail";
import { NoPinChip } from "@/components/places/NoPinNotice";
import { hasNoPin, kidsTypeOf, KIDS_GAN_TYPE } from "@/lib/apply-place-filters";
import { PlaceCard } from "@/components/places/PlaceCard";
import { AddPlaceModal } from "@/components/places/AddPlaceModal";
import { RequestLocationChangeModal } from "@/components/places/RequestLocationChangeModal";
import { DeleteAccountModal, DeletionScheduledNotice, announceAccountDeletion } from "@/components/auth/AccountDeletion";
import { Toast, useToast } from "@/components/ui/Toast";
import { useAllPlaces } from "@/hooks/useAllPlaces";
import type { Bounds } from "@/lib/places-api";
import type { Place, PlaceCategory } from "@/types/places";
import {
  PLACE_CATEGORY_LABELS,
  NEIGHBORHOOD_LABELS,
  VISIBLE_CATEGORIES,
} from "@/types/places";
import { DEFAULT_PLACE_FILTERS, activeCategory, type PlaceFilters } from "@/types/place-filters";
import { useSession } from "@/lib/useSession";
import { supabase } from "@/lib/supabase";
import { track, setAnalyticsPlace } from "@/lib/analytics";
import { useBackClose } from "@/lib/back-stack";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import {
  Loader2, Star, X, ChevronLeft,
  Map, Home, Plus, Heart, User, MapPin,
  ChevronRight, Send, Shield, Info, Check,
  ClipboardCheck, BarChart3,
} from "lucide-react";

// ─── Constants ────────────────────────────────────────────────────────────────

/** Per-place milestones a user can check off for a saved place — kept in localStorage. */
export interface PlaceProgress {
  contacted?: boolean;
  visited?: boolean;
  applied?: boolean;
}

const PROGRESS_STEPS: { key: keyof PlaceProgress; label: string }[] = [
  { key: "contacted", label: "יצרתי קשר" },
  { key: "visited", label: "ביקרתי" },
  { key: "applied", label: "נרשמתי" },
];

/** Last category the user picked, so the app reopens where they left off. */
const CATEGORY_STORAGE_KEY = "gmt_category";

/** Filters that live in shared PlaceFilters fields but mean something different per category. */
type CategoryScopedFilters = Pick<PlaceFilters, "neighborhoods" | "hmo">;

// ─── Map peek sheet ───────────────────────────────────────────────────────────

function MapPeekSheet({
  place, onClose, onOpenDetail, userLocation,
}: {
  place: Place; onClose: () => void; onOpenDetail: () => void;
  userLocation: { lon: number; lat: number } | null;
}) {
  const dist = useMemo(() => {
    if (!userLocation || place.lat == null || place.lon == null) return null;
    const R = 6371e3;
    const dLat = ((place.lat - userLocation.lat) * Math.PI) / 180;
    const dLon = ((place.lon - userLocation.lon) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos((userLocation.lat * Math.PI) / 180) * Math.cos((place.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    const m = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return m < 1000 ? `${Math.round(m)} מ'` : `${(m / 1000).toFixed(1)} ק"מ`;
  }, [place, userLocation]);

  const neighborhood = place.neighborhood ? NEIGHBORHOOD_LABELS[place.neighborhood] : null;
  const hmoLabel = (place.hmo ?? [])
    .map((h) => ({ maccabi: "מכבי", clalit: "כללית", meuhedet: "מאוחדת", leumit: "לאומית" } as Record<string, string>)[h])
    .filter(Boolean)
    .join(", ") || null;

  return (
    <div
      className="absolute z-[401] inset-x-3.5"
      style={{ bottom: "calc(86px + env(safe-area-inset-bottom, 0px))", transition: "transform .3s cubic-bezier(.22,1,.36,1), opacity .25s ease" }}
      dir="rtl"
    >
      <div
        onClick={onOpenDetail}
        className="relative flex gap-3 items-flex-start cursor-pointer"
        style={{ background: "#fff", borderRadius: 18, padding: 14, boxShadow: "0 16px 36px rgba(10,43,107,.22)", display: "flex", alignItems: "flex-start" }}
      >
        {/* Close button — physical top-right (start in RTL) */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onClose(); }}
          className="absolute flex items-center justify-center"
          style={{ top: 8, insetInlineStart: 8, width: 22, height: 22, borderRadius: "50%", background: "#E8F0FB", border: 0, cursor: "pointer", zIndex: 1 }}
          aria-label="סגור"
        >
          <X style={{ width: 11, height: 11, color: "#4A5568" }} />
        </button>

        {/* Photo only when the place has one (the colored square only repeated the category) */}
        {place.photos?.[0] && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={place.photos[0]} alt="" className="shrink-0" style={{ width: 56, height: 56, borderRadius: 14, objectFit: "cover" }} />
        )}

        {/* Info */}
        <div className="flex-1 min-w-0">
          <h5 className="font-hebrew" style={{ fontSize: 15, fontWeight: 700, color: "#0F1A2E", marginBottom: 2, lineHeight: 1.25 }}>
            {place.name}
          </h5>
          <div className="font-hebrew flex flex-wrap items-center gap-1" style={{ fontSize: 12, color: "#8A95A8", margin: "3px 0" }}>
            {[PLACE_CATEGORY_LABELS[place.place_category], dist, hmoLabel].filter(Boolean).map((t, i, arr) => (
              <span key={i} className="flex items-center gap-1">{t}{i < arr.length - 1 && <span style={{ width: 3, height: 3, borderRadius: "50%", background: "#C5CDD8", display: "inline-block" }} />}</span>
            ))}
          </div>
          {place.avg_rating != null && (
            <div className="flex items-center gap-1 mt-1">
              <svg viewBox="0 0 24 24" fill="#C8A24B" style={{ width: 12, height: 12 }}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26"/></svg>
              <span style={{ fontSize: 12, fontWeight: 700, color: "#0F1A2E" }}>{place.avg_rating.toFixed(1)}</span>
              <span className="font-hebrew" style={{ fontSize: 12, color: "#8A95A8" }}>· {place.rec_count}</span>
            </div>
          )}
        </div>

        {/* Nav arrow */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpenDetail(); }}
          className="flex items-center justify-center shrink-0 self-center"
          style={{ width: 38, height: 38, borderRadius: 12, background: "#0A2B6B", color: "#fff", border: 0, cursor: "pointer" }}
          aria-label="פרטים"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 16, height: 16, transform: "scaleX(-1)" }}>
            <path d="M5 12h14M13 5l7 7-7 7"/>
          </svg>
        </button>
      </div>
    </div>
  );
}

// ─── Cluster list ─────────────────────────────────────────────────────────────

function PlaceClusterList({
  places,
  onSelect,
  onClose,
}: {
  places: Place[];
  onSelect: (p: Place) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="absolute z-20 inset-x-3.5 bg-white rounded-[20px] overflow-hidden"
      style={{
        bottom: "calc(86px + env(safe-area-inset-bottom))",
        boxShadow: "0 16px 36px rgba(10,43,107,.22)",
      }}
      dir="rtl"
    >
      <div className="relative flex items-center justify-between px-4" style={{ paddingTop: 14, paddingBottom: 14, background: "linear-gradient(160deg, #0A2B6B 0%, #1F5BB5 100%)" }}>
        <span className="font-hebrew font-bold text-white" style={{ fontSize: 14 }}>
          {places.length} מקומות באזור
        </span>
        <button
          type="button"
          onClick={onClose}
          className="flex items-center justify-center"
          style={{ width: 26, height: 26, borderRadius: "50%", background: "rgba(255,255,255,.18)", border: 0, cursor: "pointer" }}
          aria-label="סגור"
        >
          <X className="w-3.5 h-3.5 text-white" />
        </button>
      </div>
      <ul className="overflow-y-auto divide-y divide-[#EEF1F6]" style={{ maxHeight: "min(46vh, 340px)" }}>
        {places.map((p) => {
          return (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p)}
                className="w-full flex items-center gap-3 px-4 hover:bg-[#F5F6FA] text-start"
                style={{ paddingTop: 12, paddingBottom: 12 }}
              >
                <div className="flex-1 min-w-0">
                  <p className="font-hebrew font-bold truncate" style={{ fontSize: 14, color: "#0F1A2E" }}>
                    {p.name}
                  </p>
                  <div className="font-hebrew flex items-center gap-1.5" style={{ fontSize: 12, color: "#8A95A8", marginTop: 2 }}>
                    <span>{PLACE_CATEGORY_LABELS[p.place_category]}</span>
                    {p.avg_rating != null && (
                      <>
                        <span style={{ width: 3, height: 3, borderRadius: "50%", background: "#C5CDD8", display: "inline-block" }} />
                        <span className="flex items-center gap-1">
                          <svg viewBox="0 0 24 24" fill="#C8A24B" style={{ width: 11, height: 11 }}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26"/></svg>
                          <span style={{ fontWeight: 700, color: "#0F1A2E" }}>{p.avg_rating.toFixed(1)}</span>
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <ChevronLeft className="w-4 h-4 shrink-0" style={{ color: "#C5CDD8" }} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ─── Bottom tab bar ───────────────────────────────────────────────────────────

type MobileTab = "home" | "map" | "add" | "saved" | "profile";

function BottomTabBar({
  active,
  onChange,
}: {
  active: MobileTab;
  onChange: (t: MobileTab) => void;
}) {
  const tabs: { id: MobileTab; label: string; Icon: React.ElementType }[] = [
    { id: "home",    label: "ראשי",    Icon: Home },
    { id: "map",     label: "מפה",     Icon: Map },
    { id: "add",     label: "",        Icon: Plus },
    { id: "saved",   label: "שמור",    Icon: Heart },
    { id: "profile", label: "פרופיל",  Icon: User },
  ];

  return (
    <nav
      className="fixed bottom-0 inset-x-0 z-30 md:hidden flex items-center justify-around"
      dir="rtl"
      style={{
        height: "calc(72px + var(--safe-bottom))",
        background: "rgba(255,255,255,.95)",
        backdropFilter: "saturate(180%) blur(20px)",
        borderTop: "1px solid rgba(229,233,240,.7)",
        padding: "8px 16px calc(14px + var(--safe-bottom))",
      }}
    >
      {tabs.map(({ id, label, Icon }) => {
        const isActive = active === id;
        const isAdd = id === "add";
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-label={isAdd ? "הוספת מקום" : undefined}
            className="flex flex-col items-center justify-center"
            style={{
              flex: 1, gap: isAdd ? 0 : 3, padding: "6px 0",
              background: "none", border: 0, cursor: "pointer",
              color: isActive ? "#0A2B6B" : "#8A95A8",
              fontSize: 12, fontWeight: 600,
              transition: "color .15s",
            }}
          >
            {isAdd ? (
              <span
                className="flex items-center justify-center"
                style={{
                  width: 46, height: 46, borderRadius: "50%",
                  background: "linear-gradient(135deg, #0A2B6B, #1F5BB5)",
                  color: "#fff",
                  boxShadow: "0 4px 14px rgba(10,43,107,.35)",
                }}
              >
                <Plus style={{ width: 22, height: 22 }} />
              </span>
            ) : (
              <>
                <Icon style={{ width: 22, height: 22 }} />
                <span className="font-hebrew">{label}</span>
              </>
            )}
          </button>
        );
      })}
    </nav>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export interface HomeMapProps {
  seedPlace?: Place | null;
}

export function HomeMap({ seedPlace = null }: HomeMapProps) {
  const { user, loading } = useSession();
  const [skipLogin, setSkipLogin] = useState<boolean | null>(null);
  const [seenIntro, setSeenIntro] = useState<boolean | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [selectedPlace, setSelectedPlace] = useState<Place | null>(() => seedPlace ?? null);
  // A shared /place/<id> link opens that place's window directly.
  const [detailPlace, setDetailPlace] = useState<Place | null>(() => seedPlace ?? null);
  const [shareBannerClosed, setShareBannerClosed] = useState(false);
  const [selectedClusterPlaces, setSelectedClusterPlaces] = useState<Place[] | null>(null);
  const [filters, setFilters] = useState<PlaceFilters>(DEFAULT_PLACE_FILTERS);
  const [fitToAddress, setFitToAddress] = useState<{
    lon: number; lat: number; radiusM?: number; zoom?: number;
  } | null>(null);
  const [currentBounds, setCurrentBounds] = useState<Bounds | null>(null);
  // Default to "home" (feed) tab — map is secondary
  const [activeTab, setActiveTab] = useState<MobileTab>("home");
  const [pickingPin, setPickingPin] = useState(false);
  const [suggestPin, setSuggestPin] = useState<{ lon: number; lat: number } | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [locationRequestPlace, setLocationRequestPlace] = useState<Place | null>(null);
  const [pickingLocationPin, setPickingLocationPin] = useState(false);
  const [locationRequestPin, setLocationRequestPin] = useState<{ lon: number; lat: number } | null>(null);
  const [userLocation, setUserLocation] = useState<{ lon: number; lat: number } | null>(null);

  // ── Saved places (localStorage) ──────────────────────────────────────────────
  const [savedIds, setSavedIds] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try { const s = window.localStorage.getItem("gmt_saved"); return s ? new Set(JSON.parse(s)) : new Set(); }
    catch { return new Set(); }
  });
  // Signed-in people also keep their hearts in the database (works across devices, and lets them
  // switch on email updates per place). Guests stay browser-only.
  const [alertIds, setAlertIds] = useState<Set<string>>(new Set());
  const followsApi = useCallback(async (init?: { method: "POST"; body: unknown }) => {
    if (!supabase) return null;
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      if (!token) return null;
      const res = await fetch("/api/places/follows", {
        method: init?.method ?? "GET",
        headers: { Authorization: `Bearer ${token}`, ...(init ? { "Content-Type": "application/json" } : {}) },
        ...(init ? { body: JSON.stringify(init.body) } : {}),
      });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }, []);
  const savedIdsRef = useRef(savedIds);
  useEffect(() => { savedIdsRef.current = savedIds; }, [savedIds]);
  const toggleSave = useCallback((id: string) => {
    const saved = !savedIdsRef.current.has(id);
    setSavedIds(prev => {
      const next = new Set(prev);
      if (saved) next.add(id); else next.delete(id);
      try { window.localStorage.setItem("gmt_saved", JSON.stringify(Array.from(next))); } catch {}
      return next;
    });
    if (!saved) setAlertIds(prev => { const n = new Set(prev); n.delete(id); return n; });
    void followsApi({ method: "POST", body: { place_id: id, following: saved } });
  }, [followsApi]);
  const toggleAlerts = useCallback((id: string) => {
    if (!user) return;
    const on = !alertIds.has(id);
    setAlertIds(prev => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n; });
    if (on && !savedIdsRef.current.has(id)) {
      setSavedIds(prev => {
        const next = new Set(prev).add(id);
        try { window.localStorage.setItem("gmt_saved", JSON.stringify(Array.from(next))); } catch {}
        return next;
      });
    }
    void followsApi({ method: "POST", body: { place_id: id, email_alerts: on } });
  }, [alertIds, user, followsApi]);
  // On sign-in: pull the saved places from the database and merge the browser's hearts into it
  useEffect(() => {
    if (!user) { setAlertIds(new Set()); return; }
    let cancelled = false;
    (async () => {
      const data = await followsApi();
      if (cancelled || !data?.follows) return;
      const server = new Set<string>(data.follows.map((f: { place_id: string }) => f.place_id));
      const local = Array.from(savedIdsRef.current);
      const missing = local.filter((id) => !server.has(id));
      if (missing.length) void followsApi({ method: "POST", body: { merge_ids: missing } });
      setAlertIds(new Set<string>(data.follows.filter((f: { email_alerts: boolean }) => f.email_alerts).map((f: { place_id: string }) => f.place_id)));
      setSavedIds((prev) => {
        const next = new Set<string>(Array.from(prev).concat(Array.from(server)));
        try { window.localStorage.setItem("gmt_saved", JSON.stringify(Array.from(next))); } catch {}
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, [user, followsApi]);

  // ── Saved-place progress (contacted / visited / applied) ────────────────────
  const [savedProgress, setSavedProgress] = useState<Record<string, PlaceProgress>>(() => {
    if (typeof window === "undefined") return {};
    try { const s = window.localStorage.getItem("gmt_saved_progress"); return s ? JSON.parse(s) : {}; }
    catch { return {}; }
  });
  const togglePlaceProgress = useCallback((id: string, key: keyof PlaceProgress) => {
    setSavedProgress(prev => {
      const cur = prev[id] ?? {};
      const next = { ...prev, [id]: { ...cur, [key]: !cur[key] } };
      try { window.localStorage.setItem("gmt_saved_progress", JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  // ── Toast ─────────────────────────────────────────────────────────────────────
  const { text: toastText, visible: toastVisible, showToast } = useToast();

  // ── Map overlay state ─────────────────────────────────────────────────────────
  const [mapSearchQuery, setMapSearchQuery] = useState("");

  // ── Desktop/tablet feed panel collapse ──────────────────────────────────────
  const [feedCollapsed, setFeedCollapsed] = useState(false);


  useEffect(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setUserLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 }
    );
  }, []);

  // "Center the map on me": uses the known location, or asks for it when it isn't known yet
  const [locating, setLocating] = useState(false);
  const centerOnMe = useCallback(() => {
    if (locating) return;
    if (userLocation) {
      setFitToAddress({ lon: userLocation.lon, lat: userLocation.lat, zoom: 15 });
      return;
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      showToast("המכשיר לא מאפשר לקבל מיקום");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setUserLocation(loc);
        setFitToAddress({ lon: loc.lon, lat: loc.lat, zoom: 15 });
        setLocating(false);
      },
      () => {
        setLocating(false);
        showToast("לא הצלחנו לקבל את המיקום. אפשר לאשר גישה למיקום בהגדרות הדפדפן");
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  }, [locating, userLocation, showToast]);

  // Every place in the city, loaded once. Like Google Maps, the list doesn't follow
  // the map: zooming or panning never hides places from the list or the filters.
  const {
    places,
    loading: placesLoading,
    error: fetchError,
    addPlace,
    refetch: refetchPlaces,
  } = useAllPlaces();
  const placesPending = false;

  // Desktop: the card under the pointer gets a raised pin on the map.
  const [hoveredPlaceId, setHoveredPlaceId] = useState<string | null>(null);
  // …or, when it has no pin, a note on the map saying so.
  const hoveredUnpinned = useMemo(() => {
    if (!hoveredPlaceId) return null;
    const p = places.find((x) => x.id === hoveredPlaceId);
    return p && (p.lat == null || p.lon == null) ? p : null;
  }, [hoveredPlaceId, places]);

  // Don't let a background refresh swap `places` out from under someone mid-flow
  // (filling out a modal, or actively picking a pin on the map).
  const suppressBackgroundRefreshRef = useRef(false);
  useEffect(() => {
    suppressBackgroundRefreshRef.current =
      showAddModal || !!locationRequestPlace || pickingPin || pickingLocationPin;
  }, [showAddModal, locationRequestPlace, pickingPin, pickingLocationPin]);

  // Keep pins fresh for tabs left open a while: quietly re-fetch the current
  // viewport (no spinner) periodically and whenever the tab regains focus,
  // so background edits (location fixes, price corrections) show up without
  // a manual reload.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const REFRESH_INTERVAL_MS = 120_000;
    const trySilentRefetch = () => {
      if (document.visibilityState === "visible" && !suppressBackgroundRefreshRef.current) {
        refetchPlaces({ silent: true });
      }
    };
    const interval = setInterval(trySilentRefetch, REFRESH_INTERVAL_MS);
    document.addEventListener("visibilitychange", trySilentRefetch);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", trySilentRefetch);
    };
  }, [refetchPlaces]);

  useEffect(() => {
    if (places.length === 0) return;
    if (selectedPlace) {
      const updated = places.find((p) => p.id === selectedPlace.id);
      if (updated && updated !== selectedPlace) setSelectedPlace(updated);
    }
    if (detailPlace) {
      const updated = places.find((p) => p.id === detailPlace.id);
      if (updated && updated !== detailPlace) setDetailPlace(updated);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places]);

  const handlePlaceUpdated = useCallback((updated: Place) => {
    addPlace(updated);
    setSelectedPlace((prev) => (prev?.id === updated.id ? updated : prev));
    setDetailPlace((prev) => (prev?.id === updated.id ? updated : prev));
  }, [addPlace]);

  useEffect(() => {
    if (!seedPlace) return;
    addPlace(seedPlace);
    if (seedPlace.lon != null && seedPlace.lat != null) {
      setFitToAddress({ lon: seedPlace.lon, lat: seedPlace.lat, zoom: 16 });
    }
    const t = setTimeout(() => setFitToAddress(null), 700);
    return () => clearTimeout(t);
  }, [seedPlace, addPlace]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setSkipLogin(window.localStorage.getItem(SKIP_LOGIN_STORAGE_KEY) === "1");
    } catch {
      setSkipLogin(false);
    }
  }, []);

  // Google sign-in always lands on "/"; go back to the page it started from (e.g. a shared place).
  useEffect(() => {
    if (!user) return;
    const path = takeReturnPath();
    if (path && path !== window.location.pathname + window.location.search) window.location.replace(path);
  }, [user]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setSeenIntro(window.localStorage.getItem(INTRO_SEEN_STORAGE_KEY) === "1");
    } catch {
      setSeenIntro(true);
    }
  }, []);

  useEffect(() => {
    if (!supabase || !user) { setIsAdmin(false); return; }
    let cancelled = false;
    (async () => {
      try {
        const token = await supabase.auth.getSession().then((r) => r.data.session?.access_token ?? null);
        if (!token) return;
        const res = await fetch("/api/admin/me", {
          headers: { authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled) setIsAdmin(Boolean(data?.is_admin));
      } catch {
        if (!cancelled) setIsAdmin(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  // Back from signing in with a full page reload: reopen "add a place" (what was typed is restored)
  useEffect(() => { if (takeAddReopen()) setShowAddModal(true); }, []);

  // Open add modal immediately — no pin-picking required first
  const startAddFlow = useCallback(() => {
    track("add_place_open", undefined, null);
    setShowAddModal(true);
  }, []);

  // Called from inside AddPlaceModal when user wants to pick a pin on the map
  const handlePickPin = useCallback(() => {
    setShowAddModal(false);
    setSuggestPin(null);
    setPickingPin(true);
    setActiveTab("map");
  }, []);

  // Location request sent. An approved owner's move is already live (decision 2026-11-07).
  const handleLocationSuccess = useCallback((result?: { applied?: boolean; lat?: number; lon?: number; address?: string | null }) => {
    if (result?.applied && locationRequestPlace) {
      handlePlaceUpdated({ ...locationRequestPlace, lat: result.lat ?? null, lon: result.lon ?? null, address: result.address ?? locationRequestPlace.address });
    }
    setLocationRequestPlace(null);
    setLocationRequestPin(null);
    showToast(result?.applied ? "המיקום עודכן" : "הבקשה נשלחה, ממתינה לאישור מנהל 🙏");
  }, [locationRequestPlace, handlePlaceUpdated, showToast]);

  // Called from inside RequestLocationChangeModal when user wants to pick a pin on the map
  const handlePickLocationPin = useCallback(() => {
    setLocationRequestPin(null);
    setPickingLocationPin(true);
    setActiveTab("map");
  }, []);

  const handleMapPinPicked = useCallback(
    (pos: { lon: number; lat: number }) => {
      if (pickingPin) {
        setSuggestPin(pos);
        setPickingPin(false);
        setShowAddModal(true);
        setActiveTab("home");
      } else if (pickingLocationPin) {
        setLocationRequestPin(pos);
        setPickingLocationPin(false);
        setActiveTab("home");
      }
    },
    [pickingPin, pickingLocationPin]
  );

  const handleBoundsChange = useCallback(
    (bounds: Bounds) => setCurrentBounds(bounds),
    []
  );

  // ── Category (exactly one at a time) ─────────────────────────────────────────
  const category = activeCategory(filters);
  const scopedByCategoryRef = useRef<Partial<Record<PlaceCategory, CategoryScopedFilters>>>({});

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CATEGORY_STORAGE_KEY) as PlaceCategory | null;
      if (saved && VISIBLE_CATEGORIES.includes(saved)) setFilters(f => ({ ...f, categories: [saved] }));
    } catch {}
  }, []);

  // Neighborhood and health fund are stored per category: a Borochov filter makes
  // sense for a gan, not for a dermatologist (and hmo would empty any non-doctor list).
  const selectCategory = useCallback((next: PlaceCategory) => {
    if (next === category) return;
    track("category_selected", { category: next }, null);
    scopedByCategoryRef.current[category] = { neighborhoods: filters.neighborhoods, hmo: filters.hmo };
    const restored = scopedByCategoryRef.current[next] ?? { neighborhoods: null, hmo: null };
    setFilters({ ...filters, categories: [next], ...restored, pin_status: null });
    setSelectedClusterPlaces(null);
    try { window.localStorage.setItem(CATEGORY_STORAGE_KEY, next); } catch {}
  }, [category, filters]);

  // Search looks across every category and ignores the category's filters.
  const searching = mapSearchQuery.trim() !== "";
  const effectiveFilters = useMemo<PlaceFilters>(
    () => (searching ? { ...DEFAULT_PLACE_FILTERS, categories: null, search_query: filters.search_query } : filters),
    [searching, filters]
  );

  const filteredPlaces = useMemo(
    () => applyFacetFilters(places, effectiveFilters, selectedPlace?.id ?? null),
    [places, effectiveFilters, selectedPlace?.id]
  );
  const filteredCountRef = useRef(0);
  filteredCountRef.current = filteredPlaces.length;

  // ── Places without a pin ──────────────────────────────────────────────────────
  // The map can't show them, so the phone map says how many there are (same category and filters).
  // Not in the list: with no "מיקום" filter the list already includes them.
  // Hidden once the "מיקום" filter is set: then it's already a choice.
  const noPin = useMemo(() => {
    if (searching || filters.pin_status) return { count: 0, ganim: 0 };
    const list = filteredPlaces.filter(hasNoPin);
    const ganim = list.filter((p) => p.place_category === "kids" && kidsTypeOf(p) === KIDS_GAN_TYPE).length;
    return { count: list.length, ganim };
  }, [searching, filters.pin_status, filteredPlaces]);
  const showNoPin = useCallback(() => {
    track("no_pin_show", { category }, null);
    setFilters((f) => setFacetValues(f, pinFacetKey(category), ["no_pin"]));
  }, [category]);
  const noPinProps = {
    count: noPin.count,
    ganimCount: category === "kids" ? noPin.ganim : 0,
    ganimOnly: category === "kids" && (filters.kids_specialty ?? []).includes(KIDS_GAN_TYPE),
  };

  // ── Filter facets (pills) ─────────────────────────────────────────────────────
  const facets = useMemo(
    () => buildFacets(category, filters, places, places),
    [category, filters, places]
  );

  const handleFacetChange = useCallback(
    (key: string, values: string[]) => {
      // Only what was switched on (removals aren't demand), with the labels people saw.
      const facet = facets.find(f => f.key === key);
      const added = values.filter(v => !facet?.selected.includes(v));
      if (added.length) {
        track("filter_changed", {
          category, key, label: facet?.label ?? key, values: added,
          labels: added.map(v => facet?.options.find(o => o.id === v)?.label ?? v),
        }, null);
      }
      setFilters(f => setFacetValues(f, key, values));
    },
    [category, facets]
  );

  // ── Analytics: which places people look at, what they search, which category ──
  useEffect(() => {
    if (!selectedPlace || selectedPlace.id === detailPlace?.id) return;
    track("place_preview", { name: selectedPlace.name, category: selectedPlace.place_category }, selectedPlace.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPlace?.id]);
  useEffect(() => {
    setAnalyticsPlace(detailPlace && { id: detailPlace.id, name: detailPlace.name, category: detailPlace.place_category });
    if (detailPlace) track("place_opened", { name: detailPlace.name, category: detailPlace.place_category }, detailPlace.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailPlace?.id]);
  useEffect(() => {
    const q = mapSearchQuery.trim();
    if (q.length < 2) return;
    // Only what they stopped typing at; results = 0 feeds the "zero-result searches" list.
    const t = setTimeout(() => track("search", { q, results: filteredCountRef.current }, null), 1500);
    return () => clearTimeout(t);
  }, [mapSearchQuery]);

  const handleClearFilters = useCallback(
    () => setFilters(f => clearCategoryFilters(f, activeCategory(f))),
    []
  );

  // ── Phone Back closes what's open, newest first; only the plain feed lets Back leave the app ──
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  const onMapView = isDesktop || activeTab === "map";
  // Wide layout: the side panel shows the list, or the saved places, or the profile (phones use bottom-menu tabs)
  const [panelView, setPanelView] = useState<"feed" | "saved" | "profile">("feed");
  useBackClose(isDesktop && panelView !== "feed", () => setPanelView("feed"));
  useBackClose(!isDesktop && activeTab !== "home", () => setActiveTab("home"));
  useBackClose(searching, () => { setMapSearchQuery(""); setFilters(f => ({ ...f, search_query: null })); });
  useBackClose(onMapView && !!selectedClusterPlaces, () => setSelectedClusterPlaces(null));
  useBackClose(onMapView && !!selectedPlace && !detailPlace, () => setSelectedPlace(null));
  useBackClose(!!detailPlace && !pickingLocationPin, () => {
    setDetailPlace(null);
    if (isDesktop) setSelectedPlace(null);
  });
  useBackClose(!!locationRequestPlace && !pickingLocationPin, () => { setLocationRequestPlace(null); setLocationRequestPin(null); });
  useBackClose(showAddModal, () => { setShowAddModal(false); setSuggestPin(null); });
  useBackClose(pickingPin || pickingLocationPin, () => {
    // Back while choosing a spot on the map returns to the form it came from.
    if (pickingPin) { setPickingPin(false); setShowAddModal(true); }
    setPickingLocationPin(false);
    setActiveTab("home");
  });

  // Count a "looked around" visit for the add-to-home-screen invite.
  const [openedPlace, setOpenedPlace] = useState(false);
  useEffect(() => { if (detailPlace && detailPlace.id !== seedPlace?.id) setOpenedPlace(true); }, [detailPlace, seedPlace?.id]);

  // ─── Auth gate ──────────────────────────────────────────────────────────────
  // Shared place links skip the intro and the sign-in screen; a soft banner offers sign-in instead.

  if (seenIntro === null && !seedPlace) return <ConnectionGate loading />;
  if (seenIntro === false && !seedPlace) {
    return (
      <IntroOverlay
        onContinue={() => {
          try { window.localStorage.setItem(INTRO_SEEN_STORAGE_KEY, "1"); }
          finally { setSeenIntro(true); }
        }}
      />
    );
  }
  if ((loading || skipLogin === null) && !seedPlace) return <ConnectionGate loading />;
  if (!user && !skipLogin && !seedPlace) {
    return (
      <ConnectionGate
        onSkip={() => {
          try { window.localStorage.setItem(SKIP_LOGIN_STORAGE_KEY, "1"); }
          finally { setSkipLogin(true); }
        }}
      />
    );
  }

  // ─── Render ──────────────────────────────────────────────────────────────────

  const showPeek = activeTab === "map" && (selectedPlace || selectedClusterPlaces);
  const showShareBanner = !!seedPlace && !loading && !user && skipLogin === false && !shareBannerClosed;

  return (
    <div className="relative w-full h-screen min-h-[100dvh] overflow-hidden bg-[#F5F6FA]" dir="rtl">

      {/* Loading spinner */}
      {(placesLoading || placesPending) && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center pointer-events-none">
          <div
            className="flex items-center gap-2 rounded-2xl bg-white px-5 py-3 font-hebrew"
            style={{ boxShadow: "0 8px 20px rgba(10,43,107,.18)" }}
          >
            <Loader2 className="h-4 w-4 animate-spin text-[#0A2B6B]" />
            <span className="text-sm font-semibold text-[#0A2B6B]">טוען מקומות...</span>
          </div>
        </div>
      )}

      {/* Shared place link, signed out: a soft sign-in offer instead of the sign-in screen */}
      {showShareBanner && (
        <div
          className="fixed z-[450] flex items-center gap-2.5 font-hebrew"
          style={{
            bottom: "calc(96px + env(safe-area-inset-bottom, 0px))", insetInline: 16, marginInline: "auto", maxWidth: 420,
            background: "#0A2B6B", color: "#fff", borderRadius: 16, padding: "10px 12px",
            boxShadow: "0 10px 26px rgba(10,43,107,.3)",
          }}
          dir="rtl"
        >
          <span className="flex-1" style={{ fontSize: 13, lineHeight: 1.4 }}>התחברו כדי לכתוב המלצה ולשמור מקומות</span>
          <button type="button" onClick={() => signInWithGoogle()} className="font-bold"
            style={{ background: "#fff", color: "#0A2B6B", border: 0, borderRadius: 10, padding: "7px 12px", fontSize: 13, cursor: "pointer", whiteSpace: "nowrap" }}>
            התחברות
          </button>
          <button type="button" onClick={() => setShareBannerClosed(true)} aria-label="סגירה"
            style={{ background: "none", border: 0, color: "rgba(255,255,255,.75)", cursor: "pointer", padding: 2, lineHeight: 0 }}>
            <X style={{ width: 16, height: 16 }} />
          </button>
        </div>
      )}

      {/* ── DESKTOP: side-by-side feed + map ─────────────────────────────────── */}
      <div className="hidden md:flex h-full">
        {/* Feed panel — collapsible so tablets can reclaim map space */}
        <div
          className="shrink-0 h-full border-e border-[#E5E9F0] overflow-hidden"
          style={{ width: feedCollapsed ? 0 : 400, transition: "width .2s ease" }}
        >
          <div style={{ width: 400, height: "100%", position: "relative" }}>
            {/* The list stays mounted (search text, filters, scroll) while saved/profile are open on top */}
            <div style={{ height: "100%", display: panelView === "feed" ? "block" : "none" }}>
            <PlaceFeedPanel
              places={filteredPlaces}
              selectedPlaceId={selectedPlace?.id ?? null}
              onSelectPlace={(p) => { setSelectedClusterPlaces(null); setSelectedPlace(p); setDetailPlace(p); }}
              onHoverPlace={setHoveredPlaceId}
              category={category}
              onSelectCategory={selectCategory}
              facets={facets}
              onFacetChange={handleFacetChange}
              onClearFilters={handleClearFilters}
              variant="desktop"
              userLocation={userLocation}
              isVisible
              savedIds={savedIds}
              onToggleSave={(id) => { const wasSaved = savedIds.has(id); toggleSave(id); showToast(wasSaved ? "הוסר מהמועדפים" : "נשמר למועדפים ❤️"); }}
              searchQuery={mapSearchQuery}
              onSearchQueryChange={(q) => { setMapSearchQuery(q); setFilters(f => ({ ...f, search_query: q.trim() || null })); }}
              savedCount={savedIds.size}
              onOpenSaved={() => setPanelView("saved")}
              onGoProfile={() => setPanelView("profile")}
            />
            </div>
            {panelView === "saved" && (
              <SavedScreen
                places={places}
                savedIds={savedIds}
                onToggleSave={(id) => { toggleSave(id); showToast("הוסר מהמועדפים"); }}
                savedProgress={savedProgress}
                onToggleProgress={togglePlaceProgress}
                onSelectPlace={(p) => { setSelectedClusterPlaces(null); setSelectedPlace(p); setDetailPlace(p); }}
                userLocation={userLocation}
                onGoProfile={() => setPanelView("profile")}
                userInitial={user?.email?.[0]?.toUpperCase() ?? "א"}
                onBack={() => setPanelView("feed")}
              />
            )}
            {panelView === "profile" && (
              <ProfileScreen
                user={user}
                savedIds={savedIds}
                isAdmin={isAdmin}
                onGoSaved={() => setPanelView("saved")}
                onLogout={async () => {
                  await supabase?.auth.signOut();
                  try { window.localStorage.removeItem(SKIP_LOGIN_STORAGE_KEY); } catch {}
                  setSkipLogin(false);
                  setPanelView("feed");
                }}
                onBack={() => setPanelView("feed")}
              />
            )}
          </div>
        </div>

        {/* Collapse/expand handle — sits on the boundary between panel and map */}
        <div className="shrink-0 h-full relative" style={{ width: 0 }}>
          <button
            type="button"
            onClick={() => setFeedCollapsed(v => !v)}
            aria-label={feedCollapsed ? "הצג את רשימת המקומות" : "הסתר את רשימת המקומות"}
            title={feedCollapsed ? "הצג רשימה" : "הסתר רשימה"}
            className="absolute flex items-center justify-center"
            style={{
              top: "50%", insetInlineStart: -13, transform: "translateY(-50%)",
              width: 26, height: 52, borderRadius: 8, background: "#fff",
              border: "1px solid #E5E9F0", boxShadow: "0 2px 8px rgba(10,43,107,.12)",
              cursor: "pointer", zIndex: 5, color: "#4A5568",
            }}
          >
            {feedCollapsed ? <ChevronLeft style={{ width: 14, height: 14 }} /> : <ChevronRight style={{ width: 14, height: 14 }} />}
          </button>
        </div>
        {/* Map */}
        <div className="flex-1 relative">
          <MapContainer
            youAreHere={userLocation}
            places={filteredPlaces}
            selectedPlaceId={selectedPlace?.id ?? null}
            initialMapFocus={seedPlace?.lon != null && seedPlace?.lat != null ? { lon: seedPlace.lon, lat: seedPlace.lat, zoom: 16 } : null}
            fitToAddress={fitToAddress}
            highlightedPlaceId={hoveredPlaceId}
            onSelectPlace={(p) => {
              setSelectedClusterPlaces(null);
              if (!p) { if (!detailPlace) setSelectedPlace(null); return; }
              setSelectedPlace(p);
              setDetailPlace(p);
            }}
            onSelectCluster={(list) => { setSelectedClusterPlaces(list); setSelectedPlace(null); setDetailPlace(null); }}
            onBoundsChange={handleBoundsChange}
            loading={placesLoading || placesPending}
            pendingPin={suggestPin ?? locationRequestPin}
            onMapClick={pickingPin || pickingLocationPin ? handleMapPinPicked : undefined}
          />
          {/* Desktop detail: physical right-side overlay.
              Height is needed even for the compact cards below (MapPeekSheet /
              PlaceClusterList position themselves via `bottom: ...` relative to
              this box), but the shadow/rounded-corner chrome is only correct
              for PlaceDetail, which actually fills the box — the compact cards
              already carry their own shadow/radius, so applying it here too
              left a large empty "ghost" rectangle with its own shadow floating
              over the map whenever a peek sheet or cluster list was open. */}
          {(detailPlace || selectedPlace || selectedClusterPlaces) && !pickingLocationPin && (
            <div
              className="absolute top-4 w-[360px] z-20"
              style={{
                right: 16,
                height: "calc(100dvh - 2rem)",
                ...(detailPlace
                  ? { borderRadius: 20, boxShadow: "0 16px 40px rgba(10,43,107,.22)", overflow: "hidden" as const }
                  : {}),
              }}
            >
              {detailPlace ? (
                // Only one PlaceDetail at a time: the hidden phone copy used to load the reviews again
                isDesktop && <div className="h-full">
                  <PlaceDetail
                    place={detailPlace}
                    onClose={() => { setDetailPlace(null); setSelectedPlace(null); }}
                    isSaved={savedIds.has(detailPlace.id)}
                    alertsOn={alertIds.has(detailPlace.id)}
                    onToggleAlerts={() => { const on = !alertIds.has(detailPlace.id); toggleAlerts(detailPlace.id); showToast(on ? "נעדכן אתכם במייל כשמשהו משתנה" : "העדכונים במייל כובו"); }}
                    onToggleSave={() => { toggleSave(detailPlace.id); showToast(savedIds.has(detailPlace.id) ? "הוסר מהמועדפים" : "נשמר למועדפים ❤️"); }}
                    onShowToast={showToast}
                    onRequestLocationChange={(p) => setLocationRequestPlace(p)}
                    onPlaceUpdated={handlePlaceUpdated}
                    userLocation={userLocation}
                  />
                </div>
              ) : selectedPlace ? (
                <MapPeekSheet
                  place={selectedPlace}
                  onClose={() => { setSelectedPlace(null); setSelectedClusterPlaces(null); }}
                  onOpenDetail={() => setDetailPlace(selectedPlace)}
                  userLocation={userLocation}
                />
              ) : selectedClusterPlaces ? (
                <PlaceClusterList
                  places={selectedClusterPlaces}
                  onClose={() => setSelectedClusterPlaces(null)}
                  onSelect={(p) => { setSelectedPlace(p); setDetailPlace(p); setSelectedClusterPlaces(null); }}
                />
              ) : null}
            </div>
          )}
          {/* Hovered card has no pin — say so instead of showing nothing */}
          {hoveredUnpinned && (
            <div className="absolute inset-x-0 top-20 z-30 flex justify-center pointer-events-none" dir="rtl">
              <div
                role="status"
                className="flex items-start gap-3 font-hebrew"
                style={{ maxWidth: 360, background: "#fff", borderRadius: 16, padding: "12px 16px", border: "1px solid #E5E9F0", boxShadow: "0 12px 30px rgba(10,43,107,.18)" }}
              >
                <span className="flex items-center justify-center shrink-0" style={{ width: 34, height: 34, borderRadius: 10, background: "#FBF1D8", color: "#9C7A21" }}>
                  <MapPin style={{ width: 18, height: 18 }} />
                </span>
                <div className="min-w-0">
                  <div className="truncate" style={{ fontSize: 14, fontWeight: 800, color: "#0F1A2E" }}>{hoveredUnpinned.name}</div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#4A5568", marginTop: 2 }}>למקום הזה עדיין אין מיקום על המפה</div>
                  <div style={{ fontSize: 12, color: "#8A95A8", marginTop: 2, lineHeight: 1.45 }}>
                    ההמלצה הגיעה בלי כתובת מדויקת. אנחנו עובדים על איתור המיקום, ובינתיים כל הפרטים נמצאים בכרטיס.
                  </div>
                </div>
              </div>
            </div>
          )}
          {/* Desktop add-place FAB — hidden while the right-side panel is open so it can't peek out from behind it */}
          {!(detailPlace || selectedPlace || selectedClusterPlaces) && (
            <button
              type="button"
              onClick={startAddFlow}
              className="absolute bottom-24 z-10 hidden md:flex items-center gap-2 font-hebrew font-bold"
              style={{ right: 16, padding: "12px 18px", borderRadius: 999, background: "linear-gradient(135deg, #0A2B6B, #1F5BB5)", color: "#fff", border: "none", cursor: "pointer", fontSize: 14, boxShadow: "0 8px 20px rgba(10,43,107,.35)" }}
            >
              <Plus style={{ width: 18, height: 18 }} />
              הוסף מקום
            </button>
          )}

          {/* Center the map on my location (wide layout; the phone has its own on the map tab) */}
          <button
            type="button"
            onClick={centerOnMe}
            disabled={locating}
            aria-label="מרכז את המפה למיקום שלי"
            title="המיקום שלי"
            className="absolute z-10 hidden md:flex items-center justify-center"
            style={{ right: 16, bottom: 156, width: 44, height: 44, borderRadius: 14, background: "#fff", border: 0, cursor: "pointer", boxShadow: "0 8px 20px rgba(10,43,107,.18)", opacity: locating ? 0.6 : 1 }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="#0A2B6B" strokeWidth="2" style={{ width: 20, height: 20 }}>
              <circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="9" />
              <path d="M12 1v4M12 19v4M1 12h4M19 12h4" />
            </svg>
          </button>

          {/* Auth */}
          {/* wraps inside the map pane: on a tablet the admin shortcuts + about + name chip are wider than it */}
          <div className="absolute top-4 start-4 z-10 flex flex-wrap items-center gap-2 max-w-[calc(100%-2rem)]">
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => (window.location.href = "/admin/whatsapp")}
                  className="bg-white px-3 py-2 rounded-2xl text-xs font-hebrew whitespace-nowrap border border-[#E5E9F0] hover:bg-[#F5F6FA]"
                  style={{ boxShadow: "0 2px 8px rgba(10,43,107,.06)" }}
                >
                  טריאז&apos; WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => (window.location.href = "/admin/triage")}
                  className="bg-white px-3 py-2 rounded-2xl text-xs font-hebrew whitespace-nowrap border border-[#E5E9F0] hover:bg-[#F5F6FA]"
                  style={{ boxShadow: "0 2px 8px rgba(10,43,107,.06)" }}
                >
                  טריאז&apos; גנים
                </button>
                <button
                  type="button"
                  onClick={() => (window.location.href = "/admin/analytics")}
                  className="bg-white px-3 py-2 rounded-2xl text-xs font-hebrew whitespace-nowrap border border-[#E5E9F0] hover:bg-[#F5F6FA]"
                  style={{ boxShadow: "0 2px 8px rgba(10,43,107,.06)" }}
                >
                  מי נכנס ומה לחצו
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => (window.location.href = "/about")}
              className="bg-white px-3 py-2 rounded-2xl text-xs font-hebrew whitespace-nowrap border border-[#E5E9F0] hover:bg-[#F5F6FA]"
              style={{ boxShadow: "0 2px 8px rgba(10,43,107,.06)" }}
            >
              אודות
            </button>
            <AuthButton />
          </div>
        </div>
      </div>

      {/* ── MOBILE ───────────────────────────────────────────────────────────── */}
      <div className="md:hidden h-full">

        {/* HOME TAB: feed */}
        {activeTab === "home" && (
          <div className="absolute inset-0 z-10">
            <PlaceFeedPanel
              places={filteredPlaces}
              selectedPlaceId={selectedPlace?.id ?? null}
              onSelectPlace={(p) => {
                setSelectedClusterPlaces(null);
                setSelectedPlace(p);
                setDetailPlace(p);
              }}
              category={category}
              onSelectCategory={selectCategory}
              facets={facets}
              onFacetChange={handleFacetChange}
              onClearFilters={handleClearFilters}
              variant="phone"
              userLocation={userLocation}
              isVisible
              savedIds={savedIds}
              onToggleSave={(id) => {
                const wasSaved = savedIds.has(id);
                toggleSave(id);
                showToast(wasSaved ? "הוסר מהמועדפים" : "נשמר למועדפים ❤️");
              }}
              searchQuery={mapSearchQuery}
              onSearchQueryChange={(q) => { setMapSearchQuery(q); setFilters(f => ({ ...f, search_query: q.trim() || null })); }}
              onGoProfile={() => setActiveTab("profile")}
            />
          </div>
        )}

        {/* SAVED TAB */}
        {activeTab === "saved" && (
          <SavedScreen
            places={places}
            savedIds={savedIds}
            onToggleSave={(id) => { toggleSave(id); showToast("הוסר מהמועדפים"); }}
            savedProgress={savedProgress}
            onToggleProgress={togglePlaceProgress}
            onSelectPlace={(p) => { setSelectedPlace(p); setDetailPlace(p); }}
            userLocation={userLocation}
            onGoProfile={() => setActiveTab("profile")}
            userInitial={user?.email?.[0]?.toUpperCase() ?? "א"}
          />
        )}

        {/* PROFILE TAB */}
        {activeTab === "profile" && (
          <ProfileScreen
            user={user}
            savedIds={savedIds}
            isAdmin={isAdmin}
            onGoSaved={() => setActiveTab("saved")}
            onLogout={async () => {
              await supabase?.auth.signOut();
              try { window.localStorage.removeItem(SKIP_LOGIN_STORAGE_KEY); } catch {}
              setSkipLogin(false);
              setActiveTab("home");
            }}
          />
        )}

        {/* MAP TAB: full-screen map (always mounted to keep map state) */}
        <div className={`absolute inset-0 ${activeTab === "map" ? "z-0" : "-z-10"}`}>
          <MapContainer
            youAreHere={userLocation}
            places={filteredPlaces}
            selectedPlaceId={selectedPlace?.id ?? null}
            initialMapFocus={seedPlace?.lon != null && seedPlace?.lat != null ? { lon: seedPlace.lon, lat: seedPlace.lat, zoom: 16 } : null}
            fitToAddress={fitToAddress}
            onSelectPlace={(p) => { setSelectedClusterPlaces(null); setSelectedPlace(p); }}
            onSelectCluster={(list) => { setSelectedClusterPlaces(list); setSelectedPlace(null); }}
            onBoundsChange={handleBoundsChange}
            loading={placesLoading || placesPending}
            onMapClick={pickingPin || pickingLocationPin ? handleMapPinPicked : undefined}
            pendingPin={suggestPin ?? locationRequestPin}
          />

          {/* Recenter button — physical right side, hide when peek showing */}
          {activeTab === "map" && !showPeek && (
            <button
              type="button"
              onClick={centerOnMe}
              disabled={locating}
              className="absolute flex items-center justify-center"
              style={{
                insetInlineStart: 14,
                bottom: "calc(86px + env(safe-area-inset-bottom, 0px) + 12px)",
                width: 44, height: 44, borderRadius: 14,
                background: "#fff", border: 0, cursor: "pointer",
                boxShadow: "0 8px 24px rgba(10,43,107,.10)", zIndex: 400, opacity: locating ? 0.6 : 1,
              }}
              aria-label="מרכז את המפה למיקום שלי"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="#0A2B6B" strokeWidth="2" style={{ width: 18, height: 18 }}>
                <circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="9"/>
                <line x1="12" y1="2" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="22"/>
                <line x1="2" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/>
              </svg>
            </button>
          )}

          {/* Map search + category tabs + filter pills (same state as the feed tab) */}
          {activeTab === "map" && (
            <div
              className="absolute z-[401] flex flex-col"
              style={{ top: "calc(var(--safe-top, 0px) + 50px)", insetInline: 14, gap: 8 }}
              dir="rtl"
            >
              <div className="flex items-center gap-2.5" style={{ background: "#fff", borderRadius: 14, padding: "12px 14px", boxShadow: "0 8px 20px rgba(10,43,107,.18)", fontSize: 13 }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8A95A8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                  <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
                </svg>
                <input
                  type="text"
                  value={mapSearchQuery}
                  onChange={(e) => {
                    setMapSearchQuery(e.target.value);
                    setFilters(f => ({ ...f, search_query: e.target.value.trim() || null }));
                  }}
                  placeholder="חיפוש מקומות..."
                  className="font-hebrew flex-1"
                  style={{ border: 0, outline: 0, background: "transparent", fontSize: 13, color: "#0F1A2E", minWidth: 0 }}
                />
                {mapSearchQuery && (
                  <button type="button" aria-label="ניקוי חיפוש" onClick={() => { setMapSearchQuery(""); setFilters(f => ({ ...f, search_query: null })); }} style={{ background: "none", border: 0, cursor: "pointer", color: "#8A95A8", padding: 0, lineHeight: 0 }}>
                    <X style={{ width: 14, height: 14 }} />
                  </button>
                )}
              </div>
              <CategoryTabs
                active={category}
                searching={searching}
                floating
                onSelect={(c) => {
                  if (searching) { setMapSearchQuery(""); setFilters(f => ({ ...f, search_query: null })); }
                  selectCategory(c);
                }}
              />
              {!searching && (
                <FilterPills
                  facets={facets}
                  onChange={handleFacetChange}
                  onClearAll={handleClearFilters}
                  variant="phone"
                  resultCount={filteredPlaces.length}
                  floating
                />
              )}
              {!showPeek && !pickingPin && !pickingLocationPin && (
                <NoPinChip {...noPinProps} onShow={() => { showNoPin(); setActiveTab("home"); }} />
              )}
            </div>
          )}

          {/* Peek sheet / cluster list */}
          {showPeek && selectedPlace && (
            <MapPeekSheet
              place={selectedPlace}
              onClose={() => { setSelectedPlace(null); setSelectedClusterPlaces(null); }}
              onOpenDetail={() => setDetailPlace(selectedPlace)}
              userLocation={userLocation}
            />
          )}
          {showPeek && selectedClusterPlaces && (
            <PlaceClusterList
              places={selectedClusterPlaces}
              onClose={() => setSelectedClusterPlaces(null)}
              onSelect={(p) => { setSelectedPlace(p); setDetailPlace(p); setSelectedClusterPlaces(null); }}
            />
          )}
        </div>
      </div>

      {/* Mobile full-screen PlaceDetail overlay (not mounted on desktop, see above) */}
      {detailPlace && !pickingLocationPin && !isDesktop && (
        <div className="md:hidden absolute inset-x-0 top-0 z-40 overflow-hidden" style={{ background: "#F6F9FE", bottom: "calc(72px + var(--safe-bottom, 0px))" }}>
          <PlaceDetail
            place={detailPlace}
            onClose={() => setDetailPlace(null)}
            isSaved={savedIds.has(detailPlace.id)}
            alertsOn={alertIds.has(detailPlace.id)}
            onToggleAlerts={() => { const on = !alertIds.has(detailPlace.id); toggleAlerts(detailPlace.id); showToast(on ? "נעדכן אתכם במייל כשמשהו משתנה" : "העדכונים במייל כובו"); }}
            onRequestLocationChange={(p) => setLocationRequestPlace(p)}
            onToggleSave={() => {
              const wasSaved = savedIds.has(detailPlace.id);
              toggleSave(detailPlace.id);
              showToast(wasSaved ? "הוסר מהמועדפים" : "נשמר למועדפים ❤️");
            }}
            onShowToast={showToast}
            onPlaceUpdated={handlePlaceUpdated}
            userLocation={userLocation}
          />
        </div>
      )}

      {/* Pin-picking guidance banner */}
      {(pickingPin || pickingLocationPin) && (
        <div
          className="absolute inset-x-4 z-30 pointer-events-none"
          style={{ top: "calc(var(--safe-top, 0px) + 16px)" }}
        >
          <div
            className="flex items-center justify-center gap-2 font-hebrew font-semibold rounded-2xl py-3 px-5"
            style={{
              background: "linear-gradient(135deg, #0A2B6B, #1F5BB5)",
              color: "#fff", fontSize: 14,
              boxShadow: "0 8px 20px rgba(10,43,107,.35)",
            }}
          >
            <MapPin style={{ width: 16, height: 16 }} />
            הקש על המפה כדי לסמן מיקום
          </div>
        </div>
      )}

      {/* RequestLocationChangeModal — full-screen on mobile, centered card on desktop */}
      {locationRequestPlace && !pickingLocationPin && (
        <>
          {/* Desktop backdrop */}
          <div
            className="hidden md:block fixed inset-0 z-50"
            style={{ background: "rgba(10,43,107,.45)", backdropFilter: "blur(4px)" }}
            onClick={() => { setLocationRequestPlace(null); setLocationRequestPin(null); }}
          />
          {/* Mobile: full screen */}
          <div className="md:hidden absolute inset-0 z-50 bg-white overflow-hidden">
            <RequestLocationChangeModal
              place={locationRequestPlace}
              initialLocation={locationRequestPin}
              onClose={() => { setLocationRequestPlace(null); setLocationRequestPin(null); }}
              onPickPin={handlePickLocationPin}
              onSuccess={handleLocationSuccess}
            />
          </div>
          {/* Desktop: centered card */}
          <div className="hidden md:flex fixed inset-0 z-50 items-center justify-center pointer-events-none">
            <div className="pointer-events-auto overflow-hidden"
              style={{ width: "min(520px, 92vw)", maxHeight: "88dvh", borderRadius: 24, boxShadow: "0 24px 60px rgba(10,43,107,.35)", display: "flex", flexDirection: "column" }}>
              <RequestLocationChangeModal
                place={locationRequestPlace}
                initialLocation={locationRequestPin}
                onClose={() => { setLocationRequestPlace(null); setLocationRequestPin(null); }}
                onPickPin={handlePickLocationPin}
                onSuccess={handleLocationSuccess}
              />
            </div>
          </div>
        </>
      )}

      {/* AddPlaceModal — full-screen on mobile, centered card on desktop */}
      {showAddModal && (
        <>
          {/* Desktop backdrop */}
          <div
            className="hidden md:block fixed inset-0 z-50"
            style={{ background: "rgba(10,43,107,.45)", backdropFilter: "blur(4px)" }}
            onClick={() => { setShowAddModal(false); setSuggestPin(null); }}
          />
          {/* Mobile: full screen */}
          <div className="md:hidden absolute inset-0 z-50 bg-white overflow-hidden">
            <AddPlaceModal
              initialLocation={suggestPin}
              onClose={() => { setShowAddModal(false); setSuggestPin(null); }}
              onPickPin={handlePickPin}
              onSuccess={(place) => {
                showToast("תודה! המקום נוסף ⭐ +5 נקודות");
                addPlace(place);
                setSuggestPin(null);
                setShowAddModal(false);
                setSelectedPlace(place);
                setDetailPlace(place);
              }}
            />
          </div>
          {/* Desktop: centered card */}
          <div className="hidden md:flex fixed inset-0 z-50 items-center justify-center pointer-events-none">
            <div className="pointer-events-auto overflow-hidden"
              style={{ width: "min(520px, 92vw)", maxHeight: "88dvh", borderRadius: 24, boxShadow: "0 24px 60px rgba(10,43,107,.35)", display: "flex", flexDirection: "column" }}>
              <AddPlaceModal
                initialLocation={suggestPin}
                onClose={() => { setShowAddModal(false); setSuggestPin(null); }}
                onPickPin={handlePickPin}
                onSuccess={(place) => {
                  showToast("תודה! המקום נוסף ⭐ +5 נקודות");
                  addPlace(place);
                  setSuggestPin(null);
                  setShowAddModal(false);
                  setSelectedPlace(place);
                  setDetailPlace(place);
                }}
              />
            </div>
          </div>
        </>
      )}

      {/* "How it works" promo video — from the desktop header or the profile screen */}

      {/* Error banner */}
      {fetchError && (
        <div className="fixed top-20 inset-x-4 z-50 bg-amber-50 border border-amber-300 text-amber-900 px-4 py-2 rounded-2xl text-sm font-hebrew">
          {fetchError}
        </div>
      )}

      {/* Mobile bottom tab bar */}
      <BottomTabBar
        active={activeTab}
        onChange={(tab) => {
          if (tab === "add") { startAddFlow(); return; }
          // An open place page covers the tabs on phones: close it so the tab you tapped is what you see
          if (detailPlace) setDetailPlace(null);
          setActiveTab(tab);
        }}
      />

      {/* Phone: add to home screen (after looking around) / open in the real browser (in-app browsers) */}
      {/* Always mounted so the "add as an app" button at the top can open it; `suppressed` only stops the automatic showing */}
      <InstallPrompt
        engaged={openedPlace}
        suppressed={!((activeTab === "home" || activeTab === "map") && !detailPlace && !showAddModal && !locationRequestPlace && !pickingPin && !pickingLocationPin && !showShareBanner)}
      />

      {/* Toast */}
      <Toast text={toastText} visible={toastVisible} />
      <DeletionScheduledNotice />
    </div>
  );
}

// ─── SavedScreen ──────────────────────────────────────────────────────────────

function ProgressChips({
  progress, onToggle,
}: {
  progress: PlaceProgress;
  onToggle: (key: keyof PlaceProgress) => void;
}) {
  return (
    <div className="flex flex-wrap" style={{ gap: 6, marginTop: -4, marginBottom: 14 }}>
      {PROGRESS_STEPS.map(step => {
        const active = !!progress[step.key];
        return (
          <button
            key={step.key}
            type="button"
            onClick={() => onToggle(step.key)}
            className="font-hebrew flex items-center"
            style={{
              gap: 4, fontSize: 12, fontWeight: 700, padding: "5px 10px", borderRadius: 999,
              border: "1px solid", borderColor: active ? "#1F5BB5" : "#E5E9F0",
              background: active ? "#E8F0FB" : "#fff", color: active ? "#0A2B6B" : "#8A95A8",
              cursor: "pointer",
            }}
          >
            {active && <Check style={{ width: 11, height: 11 }} />}
            {step.label}
          </button>
        );
      })}
    </div>
  );
}

/** Back arrow for the screens when they sit inside the wide layout's side panel (RTL: points right). */
function PanelBackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} aria-label="חזרה לרשימה" title="חזרה לרשימה"
      className="flex items-center justify-center shrink-0"
      style={{ width: 44, height: 44, borderRadius: "50%", background: "#E8F0FB", color: "#0A2B6B", border: 0, cursor: "pointer" }}>
      <ChevronRight style={{ width: 20, height: 20 }} />
    </button>
  );
}

function SavedScreen({
  places, savedIds, onToggleSave, savedProgress, onToggleProgress, onSelectPlace, userLocation, onGoProfile, userInitial, onBack,
}: {
  places: Place[];
  savedIds: Set<string>;
  onToggleSave: (id: string) => void;
  savedProgress: Record<string, PlaceProgress>;
  onToggleProgress: (id: string, key: keyof PlaceProgress) => void;
  onSelectPlace: (p: Place) => void;
  userLocation: { lon: number; lat: number } | null;
  onGoProfile: () => void;
  userInitial: string;
  /** Set when shown inside the wide layout's side panel (adds a back arrow, no bottom-menu spacing). */
  onBack?: () => void;
}) {
  const saved = places.filter(p => savedIds.has(p.id));

  return (
    <div className="absolute inset-0 z-10 flex flex-col" style={{ background: "#F6F9FE" }} dir="rtl">
      {/* Topbar */}
      <div style={{ background: "#fff", flexShrink: 0, padding: "6px 20px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div className="flex items-center gap-2">
          {onBack ? <PanelBackButton onBack={onBack} /> : (
            <img src="/app-icon.png" alt="GiveMyTime" style={{ width: 36, height: 36, borderRadius: 10, objectFit: "cover", boxShadow: "0 2px 8px rgba(10,43,107,.12)" }} />
          )}
          <div>
            <div className="font-hebrew" style={{ fontSize: 12, color: "#8A95A8", fontWeight: 500, lineHeight: 1.1 }}>מקומות שמורים</div>
            <div className="font-hebrew" style={{ fontSize: 17, fontWeight: 800, color: "#0A2B6B", marginTop: 2 }}>המועדפים שלך</div>
          </div>
        </div>
        <button type="button" onClick={onGoProfile} aria-label="הפרופיל שלי" className="flex items-center justify-center font-hebrew font-bold"
          style={{ width: onBack ? 44 : 38, height: onBack ? 44 : 38, borderRadius: "50%", background: "linear-gradient(135deg,#E59A2C,#C8A24B)", color: "#fff", fontSize: 13, border: "2px solid #fff", boxShadow: "0 2px 8px rgba(10,43,107,.06)", cursor: "pointer" }}>
          {userInitial}
        </button>
      </div>
      {/* Content */}
      <div className="flex-1 overflow-y-auto scrollbar-hide" style={{ padding: onBack ? "0 20px 24px" : "0 20px 96px" }}>
        {saved.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div style={{ width: 60, height: 60, borderRadius: "50%", background: "#E8F0FB", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 16, color: "#1F5BB5" }}>
              <Heart style={{ width: 24, height: 24 }} />
            </div>
            <h4 className="font-hebrew font-bold" style={{ fontSize: 18, color: "#0F1A2E", marginBottom: 4 }}>עדיין לא שמרת מקומות</h4>
            <p className="font-hebrew" style={{ fontSize: 13, color: "#8A95A8", lineHeight: 1.5 }}>הקש על הלב על כל מקום כדי לשמור אותו לכאן</p>
          </div>
        ) : (
          <>
            <div style={{ margin: "6px 0 12px" }}>
              <h3 className="font-hebrew" style={{ fontSize: 13, fontWeight: 800, color: "#0F1A2E" }}>
                {saved.length} מקומות שמורים
              </h3>
            </div>
            {saved.map(place => (
              <div key={place.id}>
                <PlaceCard
                  place={place}
                  onSelect={onSelectPlace}
                  userLocation={userLocation}
                  isSaved
                  onToggleSave={onToggleSave}
                />
                <ProgressChips
                  progress={savedProgress[place.id] ?? {}}
                  onToggle={(key) => onToggleProgress(place.id, key)}
                />
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// ─── ProfileScreen ────────────────────────────────────────────────────────────

function ProfileScreen({
  user, savedIds, isAdmin = false, onGoSaved, onLogout, onBack,
}: {
  user: { id?: string; email?: string | null; created_at?: string } | null;
  savedIds: Set<string>;
  isAdmin?: boolean;
  onGoSaved: () => void;
  onLogout: () => void;
  /** Set when shown inside the wide layout's side panel (adds a back arrow, no bottom-menu spacing). */
  onBack?: () => void;
}) {
  const displayName = user?.email?.split("@")[0] ?? "אורח";
  const initial = displayName[0]?.toUpperCase() ?? "א";
  const [showDelete, setShowDelete] = useState(false);
  const [recCount, setRecCount] = useState<number | null>(null);
  // Admin: how many requests are waiting / arrived since this queue was last opened
  const [inboxCounts, setInboxCounts] = useState<Record<"location" | "detail" | "triage", { pending: number; unseen: number }> | null>(null);
  useEffect(() => {
    if (!isAdmin || !supabase) { setInboxCounts(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const token = await supabase!.auth.getSession().then((r) => r.data.session?.access_token ?? null);
        if (!token) return;
        const qs = new URLSearchParams();
        for (const k of ["location", "detail", "triage"]) {
          let seen: string | null = null;
          try { seen = window.localStorage.getItem("gmt_admin_seen_" + k); } catch {}
          if (seen) qs.set(k, seen);
        }
        const res = await fetch(`/api/admin/inbox-counts?${qs.toString()}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setInboxCounts({ location: data.location, detail: data.detail, triage: data.triage });
      } catch { /* badges are a nicety */ }
    })();
    return () => { cancelled = true; };
  }, [isAdmin]);
  const unseenTotal = inboxCounts ? inboxCounts.location.unseen + inboxCounts.detail.unseen + inboxCounts.triage.unseen : 0;

  // Points for contributions (counted on the server from approved work)
  const [pts, setPts] = useState<{ points: number; pending: number; values: { recommendation: number; newPlace: number; detailEdit: number }; dailyCap: number } | null>(null);
  useEffect(() => {
    if (!user?.id || !supabase) return;
    supabase.auth.getSession()
      .then(({ data }) => {
        const token = data.session?.access_token;
        if (!token) return null;
        return fetch("/api/account/points", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }).then(r => r.json());
      })
      .then(d => { if (typeof d?.points === "number") setPts(d); })
      .catch(() => {});
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !supabase) return;
    supabase.auth.getSession()
      .then(({ data }) => {
        const token = data.session?.access_token;
        if (!token) return null;
        return fetch("/api/place-reviews?mine=1", { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json());
      })
      .then(d => { if (typeof d?.count === "number") setRecCount(d.count); })
      .catch(() => {});
  }, [user?.id]);

  return (
    <div className="absolute inset-0 z-10 flex flex-col overflow-hidden" style={{ background: "#F6F9FE" }} dir="rtl">
      {/* Hero */}
      <div className="relative shrink-0" style={{ background: "linear-gradient(160deg,#0A2B6B,#1F5BB5)", padding: "calc(var(--safe-top, 0px) + 24px) 20px 56px" }}>
        <div className="absolute inset-0 pointer-events-none" style={{ background: "radial-gradient(300px 200px at 90% 10%,rgba(200,162,75,.3),transparent 60%)" }} />
        <div className="flex items-center gap-3.5 relative">
          {onBack ? <PanelBackButton onBack={onBack} /> : (
            <img src="/app-icon.png" alt="GiveMyTime" className="shrink-0" style={{ width: 36, height: 36, borderRadius: 10, objectFit: "cover", boxShadow: "0 2px 8px rgba(10,43,107,.3)", opacity: 0.9 }} />
          )}
          <div className="flex items-center justify-center shrink-0" style={{ width: 64, height: 64, borderRadius: "50%", background: "linear-gradient(135deg,#E59A2C,#C8A24B)", color: "#fff", fontSize: 22, fontWeight: 800, border: "3px solid rgba(255,255,255,.3)" }}>
            {initial}
          </div>
          <div className="flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span style={{ color: "#fff", fontSize: 19, fontWeight: 800 }}>{displayName}</span>
              {/* Only a signed-in account is "verified"; a guest has no account */}
              {user && (
                <span className="flex items-center gap-1" style={{ background: "rgba(200,162,75,.25)", color: "#FCE7B2", fontSize: 12, padding: "3px 7px", borderRadius: 6, fontWeight: 700 }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 10, height: 10 }}><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="9"/></svg>
                  חשבון מאומת
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, opacity: 0.7, color: "#fff", marginTop: 2 }} className="font-hebrew">{["גבעתיים", user?.created_at ? `באפליקציה מאז ${new Date(user.created_at).toLocaleDateString("he-IL", { month: "long", year: "numeric" })}` : null].filter(Boolean).join(" · ")}</div>
          </div>
        </div>
        {/* Floating stats card */}
        <div className="absolute flex" style={{ left: 20, right: 20, bottom: -28, background: "#fff", borderRadius: 18, padding: 14, boxShadow: "0 12px 24px rgba(10,43,107,.20)" }}>
          <div className="flex-1 text-center">
            <div style={{ fontSize: 18, fontWeight: 800, color: "#0A2B6B", lineHeight: 1 }}>
              {recCount ?? "—"}
            </div>
            <div className="font-hebrew" style={{ fontSize: 12, color: "#8A95A8", fontWeight: 700, marginTop: 4 }}>המלצות</div>
          </div>
          <div style={{ width: 1, background: "#E5E9F0", margin: "6px 0" }} />
          <div className="flex-1 text-center">
            <div style={{ fontSize: 18, fontWeight: 800, color: "#0A2B6B", lineHeight: 1 }}>{savedIds.size}</div>
            <div className="font-hebrew" style={{ fontSize: 12, color: "#8A95A8", fontWeight: 700, marginTop: 4 }}>שמור</div>
          </div>
          {user && (<>
            <div style={{ width: 1, background: "#E5E9F0", margin: "6px 0" }} />
            <div className="flex-1 text-center">
              <div style={{ fontSize: 18, fontWeight: 800, color: "#B7791F", lineHeight: 1 }}>⭐ {pts?.points ?? "—"}</div>
              <div className="font-hebrew" style={{ fontSize: 12, color: "#8A95A8", fontWeight: 700, marginTop: 4 }}>נקודות</div>
            </div>
          </>)}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto scrollbar-hide" style={{ padding: onBack ? "50px 20px 32px" : "50px 20px 100px" }}>
        <div className="font-hebrew flex items-center justify-between" style={{ fontSize: 14, fontWeight: 800, color: "#0F1A2E", margin: "18px 0 10px" }}>
          הרשימות שלך
        </div>
        <ProfileListCard icon={<Heart style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#D86B7D,#E8A5B0)" title="מועדפים" sub={`${savedIds.size} מקומות שמורים`} onClick={onGoSaved} />

        {user && <PointsExplainer pts={pts} />}

        {isAdmin && (
          <>
            <div className="font-hebrew flex items-center justify-between" style={{ fontSize: 14, fontWeight: 800, color: "#0F1A2E", margin: "18px 0 10px" }}>
              ניהול
              {unseenTotal > 0 && (
                <span style={{ background: "#DC2626", color: "#fff", borderRadius: 99, padding: "2px 10px", fontSize: 12, fontWeight: 800 }}>
                  {unseenTotal} חדשות
                </span>
              )}
            </div>
            <ProfileListCard icon={<Send style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="טריאז' WhatsApp" sub="אישור המלצות שחולצו מוואטסאפ" onClick={() => (window.location.href = "/admin/whatsapp")} />
            <ProfileListCard icon={<BarChart3 style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="מי נכנס ומה לחצו" sub="כניסות, לחיצות, ומאיזה קישור הגיעו" onClick={() => (window.location.href = "/admin/analytics")} />
            <ProfileListCard icon={<Shield style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="טריאז' גנים" badge={inboxCounts?.triage.unseen} waiting={inboxCounts?.triage.pending} sub="עריכות והמלצות ממתינות" onClick={() => (window.location.href = "/admin/triage")} />
            <ProfileListCard icon={<MapPin style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="בקשות שינוי מיקום" badge={inboxCounts?.location.unseen} waiting={inboxCounts?.location.pending} sub="אישור עדכוני מיקום ממשתמשים" onClick={() => (window.location.href = "/admin/place-location-requests")} />
            <ProfileListCard icon={<ClipboardCheck style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="בקשות עדכון פרטים" badge={inboxCounts?.detail.unseen} waiting={inboxCounts?.detail.pending} sub="אישור פרטים שהורים מילאו בגנים" onClick={() => (window.location.href = "/admin/place-detail-requests")} />
            <ProfileListCard icon={<ClipboardCheck style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="המלצות ממתינות" sub="המלצות שהבדיקה עצרה או בדירוג 1–2" onClick={() => (window.location.href = "/admin/held-reviews")} />
            <ProfileListCard icon={<ClipboardCheck style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="מקומות חדשים ממתינים" sub="מקומות שגולשים הוסיפו והבדיקה עצרה" onClick={() => (window.location.href = "/admin/held-places")} />
            <ProfileListCard icon={<Star style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="נקודות" sub="מי צבר הכי הרבה (להגרלה בהמשך)" onClick={() => (window.location.href = "/admin/points")} />
            <ProfileListCard icon={<ClipboardCheck style={{ width: 18, height: 18 }} />} iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)" title="הסכמות להופיע באתר" sub="בייביסיטרים ומטפלות שמוסתרים עד שיסכימו" onClick={() => (window.location.href = "/admin/consents")} />
          </>
        )}

        <div className="font-hebrew flex items-center justify-between" style={{ fontSize: 14, fontWeight: 800, color: "#0F1A2E", margin: "18px 0 10px" }}>
          כללי
        </div>
        <ProfileListCard
          icon={<Info style={{ width: 18, height: 18 }} />}
          iconBg="linear-gradient(135deg,#0A2B6B,#1F5BB5)"
          title="אודות GiveMyTime"
          sub="סרטון קצר, מאיפה המידע, ופרטיות"
          onClick={() => (window.location.href = "/about")}
        />

        <button
          type="button"
          onClick={onLogout}
          className="w-full font-hebrew flex items-center justify-center gap-2"
          style={{ marginTop: 24, padding: "14px 20px", borderRadius: 16, background: "none", border: "1.5px solid #E5E9F0", fontSize: 14, fontWeight: 700, color: user ? "#E53E3E" : "#0A2B6B", cursor: "pointer" }}
        >
          {/* A guest has no account to sign out of — the same action just takes them back to the sign-in screen. */}
          {user ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 18, height: 18 }}>
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 18, height: 18 }}>
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
              <polyline points="10 17 15 12 10 7"/>
              <line x1="15" y1="12" x2="3" y2="12"/>
            </svg>
          )}
          {user ? "התנתקות" : "התחברות"}
        </button>
        {user && (
          <button type="button" onClick={() => setShowDelete(true)} className="w-full font-hebrew"
            style={{ marginTop: 14, background: "none", border: 0, fontSize: 12.5, color: "#8A95A8", textDecoration: "underline", cursor: "pointer" }}>
            מחיקת חשבון
          </button>
        )}
        {showDelete && <DeleteAccountModal onClose={() => setShowDelete(false)} onScheduled={announceAccountDeletion} />}
      </div>
    </div>
  );
}

function PointsExplainer({ pts }: { pts: { points: number; pending: number; values: { recommendation: number; newPlace: number; detailEdit: number }; dailyCap: number } | null }) {
  const v = pts?.values ?? { recommendation: 5, newPlace: 5, detailEdit: 3 };
  return (
    <div className="font-hebrew" style={{ marginTop: 18, background: "#fff", borderRadius: 16, padding: 14, border: "1px solid #F3E3B5" }}>
      <div style={{ fontSize: 14, fontWeight: 800, color: "#0F1A2E" }}>⭐ נקודות על כל תרומה</div>
      <div style={{ fontSize: 13, color: "#4A5568", marginTop: 6, lineHeight: 1.7 }}>
        <div>המלצה על מקום: <strong>{v.recommendation}</strong></div>
        <div>הוספת מקום חדש: <strong>{v.newPlace}</strong></div>
        <div>השלמת פרט חסר: <strong>{v.detailEdit}</strong></div>
      </div>
      {!!pts?.pending && (
        <div style={{ fontSize: 13, color: "#B7791F", fontWeight: 700, marginTop: 6 }}>
          עוד {pts.pending} נקודות בדרך, מחכות לאישור
        </div>
      )}
      <div style={{ fontSize: 12.5, color: "#8A95A8", marginTop: 8, lineHeight: 1.5 }}>
        הנקודות שלכם יהפכו בקרוב להטבה. נקודות נספרות אחרי שהתרומה אושרה, עד {pts?.dailyCap ?? 20} ביום.
      </div>
    </div>
  );
}

function ProfileListCard({ icon, iconBg, title, sub, onClick, badge, waiting }: { icon: React.ReactNode; iconBg: string; title: string; sub?: string; onClick?: () => void; badge?: number; waiting?: number }) {
  return (
    <button type="button" onClick={onClick}
      className="w-full text-start flex items-center gap-3"
      style={{ background: "#fff", border: "1px solid #E5E9F0", borderRadius: 14, padding: 12, marginBottom: 8, cursor: onClick ? "pointer" : "default", transition: "transform .12s" }}>
      <div className="flex items-center justify-center shrink-0" style={{ width: 42, height: 42, borderRadius: 12, background: iconBg, color: "#fff" }}>{icon}</div>
      <div className="flex-1">
        <h6 className="font-hebrew font-bold" style={{ fontSize: 14, color: "#0F1A2E", margin: "0 0 2px" }}>{title}</h6>
        {sub && <div className="font-hebrew" style={{ fontSize: 12, color: "#8A95A8" }}>{sub}</div>}
        {!!waiting && waiting > 0 && <div className="font-hebrew" style={{ fontSize: 12, color: "#B45309", fontWeight: 700, marginTop: 1 }}>{waiting} ממתינות לאישור</div>}
      </div>
      {!!badge && badge > 0 && (
        <span aria-label={`${badge} חדשות`} className="font-hebrew shrink-0"
          style={{ minWidth: 24, height: 24, padding: "0 7px", borderRadius: 99, background: "#DC2626", color: "#fff", fontSize: 13, fontWeight: 800, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          {badge}
        </span>
      )}
      <ChevronRight style={{ width: 18, height: 18, color: "#8A95A8" }} />
    </button>
  );
}
