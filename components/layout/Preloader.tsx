"use client";

import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type CSSProperties } from "react";
import { useReducedMotion } from "framer-motion";
import { PRELOADER_SKIP_ATTR, markPreloaderDone } from "@/lib/preloader";
import "./preloader.css";

type IntroPhase = "loading" | "ready" | "opening";
type RoutePhase = "closing" | "loading" | "ready" | "opening";

type RouteTransition = {
  id: number;
  sourcePath: string;
  targetPath: string;
  title: string;
  showLanguageLabels: boolean;
  phase: RoutePhase;
  holdUntil: number;
};

const READY_AFTER = 3000;
const REVEAL_AT = 2550;
const FINISH_AT = 3150;
const ROUTE_CLOSE_MS = 820;
const ROUTE_HOLD_MS = 2000;
const ROUTE_READY_HOLD_MS = 360;
const ROUTE_OPEN_MS = 1450;

const MAIN_PAGE_LABELS: Record<string, { english: string; kiswahili: string }> = {
  "/": { english: "Home", kiswahili: "Nyumbani" },
  "/about": { english: "About", kiswahili: "Kuhusu" },
  "/shop": { english: "Shop", kiswahili: "Duka" },
  "/contact": { english: "Contact", kiswahili: "Mawasiliano" },
};

const PAGE_TITLES: Record<string, string> = {
  "/": "Home",
  "/about": "About",
  "/shop": "Shop",
  "/contact": "Contact",
  "/account": "Your Account",
  "/account/update-password": "Update Password",
  "/checkout": "Checkout",
  "/orders": "Order Status",
  "/wishlist": "Wishlist",
  "/policies/terms": "Terms of Service",
  "/policies/privacy": "Privacy Policy",
  "/policies/shipping-returns": "Shipping & Returns",
};

function isMainPage(pathname: string) {
  return pathname in MAIN_PAGE_LABELS;
}

function titleForPath(pathname: string, linkLabel?: string) {
  const knownTitle = PAGE_TITLES[pathname];
  if (knownTitle) return knownTitle;
  if (pathname.startsWith("/orders/")) return "Order Details";

  // Product cards often link from an image with no visible link text. Use the
  // route slug in that case; visible link text is preferred when it is useful.
  const label = linkLabel?.replace(/\s+/g, " ").trim();
  if (label && !/^(view|explore|discover|continue|quick add)/i.test(label)) {
    return label.split(/\s+Ksh\b/i)[0].trim();
  }

  const slug = pathname.split("/").filter(Boolean).at(-1);
  if (!slug) return "Aurum Entonet";
  try {
    return decodeURIComponent(slug)
      .split(/[-_\s]+/)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  } catch {
    return "Aurum Entonet";
  }
}

function AnimatedLetters({ text, className }: { text: string; className: string }) {
  return (
    <span className={className} aria-label={text}>
      {Array.from(text).map((letter, index) => (
        <span
          key={`${letter}-${index}`}
          className="ae-letter"
          aria-hidden="true"
          style={{ "--ae-letter-delay": `${index * 48}ms` } as CSSProperties}
        >
          {letter === " " ? "\u00a0" : letter}
        </span>
      ))}
    </span>
  );
}

function EnvelopeArtwork() {
  return (
    <span className="ae-envelope" aria-hidden="true">
      <span className="ae-bottom-panel" />
      <span className="ae-top-panel">
        <span className="ae-seal-wrap">
          <span className="ae-progress" />
          <Image
            className="ae-seal"
            src="/images/brand/wax-seal.png"
            alt=""
            width={480}
            height={480}
            sizes="122px"
            priority
            draggable={false}
          />
        </span>
      </span>
    </span>
  );
}

function BrandReveal({ mode }: { mode: "intro" | "route" }) {
  return (
    <span className={`ae-brand ae-brand-${mode}`} aria-hidden="true">
      <AnimatedLetters text="Aurum" className="ae-brand-line ae-brand-first" />
      <AnimatedLetters text="Entonet" className="ae-brand-line ae-brand-second" />
      <span className="ae-brand-tagline">A handmade story in Kenya</span>
    </span>
  );
}

function LanguageLabel({ pathname }: { pathname: string }) {
  const label = MAIN_PAGE_LABELS[pathname];
  if (!label) return null;

  return (
    <span className="ae-language-row ae-language-row-route" aria-hidden="true">
      <span className="ae-language-label ae-language-english">{label.english}</span>
      <span className="ae-language-separator">.</span>
      <span className="ae-language-label ae-language-kiswahili">{label.kiswahili}</span>
    </span>
  );
}

function StatusIndicator({
  state,
  label,
  progress,
}: {
  state: "loading" | "ready" | "opening";
  label: string;
  progress?: number;
}) {
  return (
    <span className="ae-status" role="status" aria-live="polite" aria-atomic="true">
      <span className={`ae-status-mark ae-status-${state}`} aria-hidden="true" />
      <span>{label}</span>
      {progress !== undefined && <span aria-hidden="true">{progress}%</span>}
    </span>
  );
}

/**
 * First-visit invitation plus the shared, reversible envelope transition for
 * client-side storefront routes. The curtain covers the current page before
 * navigation starts, then opens after the App Router commits the destination.
 */
export function Preloader() {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const [isPending, startTransition] = useTransition();
  const [introVisible, setIntroVisible] = useState(true);
  const [introPhase, setIntroPhase] = useState<IntroPhase>("loading");
  const [introProgress, setIntroProgress] = useState(0);
  const [routeTransition, setRouteTransition] = useState<RouteTransition | null>(null);
  const introPhaseRef = useRef<IntroPhase>("loading");
  const routeTransitionRef = useRef<RouteTransition | null>(null);
  const previousPathRef = useRef(pathname);
  const nextIdRef = useRef(0);
  const pendingNavigationRef = useRef<{ id: number; href: string } | null>(null);

  const updateRouteTransition = useCallback((id: number, patch: Partial<RouteTransition>) => {
    setRouteTransition((current) => {
      if (!current || current.id !== id) return current;
      const next = { ...current, ...patch };
      routeTransitionRef.current = next;
      return next;
    });
  }, []);

  const beginRouteTransition = useCallback(
    (targetPath: string, title: string, sourcePath = previousPathRef.current) => {
      if (reduceMotion) return null;

      const existing = routeTransitionRef.current;
      const next: RouteTransition = {
        id: existing?.id ?? ++nextIdRef.current,
        sourcePath,
        targetPath,
        title,
        showLanguageLabels: isMainPage(targetPath),
        phase: "closing",
        holdUntil: 0,
      };
      routeTransitionRef.current = next;
      setRouteTransition(next);
      document.documentElement.setAttribute("data-ae-route-transition", "");
      return next.id;
    },
    [reduceMotion],
  );

  // The initial entrance remains click-to-open and is still skipped after it
  // has been completed once in this tab, or when reduced motion is preferred.
  useEffect(() => {
    if (document.documentElement.hasAttribute(PRELOADER_SKIP_ATTR)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIntroVisible(false);
      return;
    }
    const start = performance.now();
    let lastProgress = -1;
    let frame = 0;
    const updateProgress = (now: number) => {
      const nextProgress = Math.min(100, Math.floor(((now - start) / READY_AFTER) * 100));
      if (nextProgress !== lastProgress) {
        lastProgress = nextProgress;
        setIntroProgress(nextProgress);
      }
      if (nextProgress < 100) frame = window.requestAnimationFrame(updateProgress);
    };
    frame = window.requestAnimationFrame(updateProgress);
    const readyTimer = window.setTimeout(() => {
      introPhaseRef.current = "ready";
      setIntroPhase("ready");
    }, READY_AFTER);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(readyTimer);
    };
  }, []);

  useEffect(() => {
    if (introPhase !== "opening") return;
    const revealTimer = window.setTimeout(markPreloaderDone, REVEAL_AT);
    const finishTimer = window.setTimeout(() => {
      document.documentElement.setAttribute(PRELOADER_SKIP_ATTR, "");
      setIntroVisible(false);
    }, FINISH_AT);
    return () => {
      window.clearTimeout(revealTimer);
      window.clearTimeout(finishTimer);
    };
  }, [introPhase]);

  // Close over the current page, navigate only once the envelope has covered it,
  // then keep the closed envelope in place for at least two seconds.
  useEffect(() => {
    if (!routeTransition) return;
    const { id, phase } = routeTransition;

    if (phase === "closing") {
      const timer = window.setTimeout(() => {
        const holdUntil = Date.now() + ROUTE_HOLD_MS;
        updateRouteTransition(id, { phase: "loading", holdUntil });
        const pendingNavigation = pendingNavigationRef.current;
        if (pendingNavigation?.id === id) {
          pendingNavigationRef.current = null;
          startTransition(() => router.push(pendingNavigation.href));
        }
      }, ROUTE_CLOSE_MS);
      return () => window.clearTimeout(timer);
    }

    if (phase === "ready") {
      const timer = window.setTimeout(() => updateRouteTransition(id, { phase: "opening" }), ROUTE_READY_HOLD_MS);
      return () => window.clearTimeout(timer);
    }

    if (phase === "opening") {
      const timer = window.setTimeout(() => {
        routeTransitionRef.current = null;
        setRouteTransition((current) => (current?.id === id ? null : current));
        document.documentElement.removeAttribute("data-ae-route-transition");
      }, ROUTE_OPEN_MS);
      return () => window.clearTimeout(timer);
    }
  }, [routeTransition, router, startTransition, updateRouteTransition]);

  // Wait until the requested path is committed and its React transition has
  // settled. Redirects use the actual committed destination name.
  useEffect(() => {
    if (!routeTransition || routeTransition.phase !== "loading") return;
    if (pathname === routeTransition.sourcePath || isPending) return;

    const remainingHold = routeTransition.holdUntil - Date.now();
    if (remainingHold > 0) {
      const timer = window.setTimeout(() => {
        const title = pathname === routeTransition.targetPath ? routeTransition.title : titleForPath(pathname);
        updateRouteTransition(routeTransition.id, {
          targetPath: pathname,
          title,
          showLanguageLabels: isMainPage(pathname),
          phase: "ready",
        });
      }, remainingHold);
      return () => window.clearTimeout(timer);
    }

    const title = pathname === routeTransition.targetPath ? routeTransition.title : titleForPath(pathname);
    updateRouteTransition(routeTransition.id, {
      targetPath: pathname,
      title,
      showLanguageLabels: isMainPage(pathname),
      phase: "ready",
    });
  }, [isPending, pathname, routeTransition, updateRouteTransition]);

  // Cover browser back/forward and imperative router changes as well as links.
  // For programmatic changes, this layout effect places the envelope before the
  // browser paints the newly committed route.
  useLayoutEffect(() => {
    if (previousPathRef.current === pathname) return;
    const sourcePath = previousPathRef.current;
    previousPathRef.current = pathname;
    if (!routeTransitionRef.current && !reduceMotion) {
      beginRouteTransition(pathname, titleForPath(pathname), sourcePath);
    }
  }, [beginRouteTransition, pathname, reduceMotion]);

  useEffect(() => {
    function onDocumentClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        reduceMotion ||
        !(event.target instanceof Element)
      ) {
        return;
      }

      const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor || anchor.hasAttribute("download") || anchor.dataset.noEnvelopeTransition !== undefined) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (routeTransitionRef.current) {
        event.preventDefault();
        return;
      }

      let destination: URL;
      try {
        destination = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (destination.origin !== window.location.origin || destination.pathname === pathname) return;
      if (destination.pathname.startsWith("/admin")) return;

      event.preventDefault();
      const directLabel = anchor.innerText || anchor.querySelector("img[alt]")?.getAttribute("alt") || "";
      const pairedLinkLabel = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))
        .filter((candidate) => {
          try {
            return new URL(candidate.href, window.location.href).pathname === destination.pathname;
          } catch {
            return false;
          }
        })
        .map((candidate) => candidate.innerText.trim())
        .find((label) => label && !/^(view|explore|discover|continue|quick add)/i.test(label));
      const linkLabel = directLabel.trim() || pairedLinkLabel || anchor.getAttribute("aria-label") || "";
      const id = beginRouteTransition(destination.pathname, titleForPath(destination.pathname, linkLabel));
      const href = `${destination.pathname}${destination.search}${destination.hash}`;
      if (id !== null) pendingNavigationRef.current = { id, href };
    }

    document.addEventListener("click", onDocumentClick, true);
    return () => document.removeEventListener("click", onDocumentClick, true);
  }, [beginRouteTransition, pathname, reduceMotion, router]);

  useEffect(() => {
    function onPopState() {
      const targetPath = window.location.pathname;
      if (targetPath === previousPathRef.current || reduceMotion) return;
      beginRouteTransition(targetPath, titleForPath(targetPath), previousPathRef.current);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [beginRouteTransition, reduceMotion]);

  function openIntro() {
    if (introPhaseRef.current !== "ready") return;
    introPhaseRef.current = "opening";
    setIntroPhase("opening");
  }

  const introTitle = titleForPath(pathname);

  return (
    <>
      {introVisible && (
        <button
          type="button"
          className="ae-preloader ae-initial-preloader"
          data-mode="initial"
          data-phase={introPhase}
          onClick={openIntro}
          aria-label={introPhase === "ready" ? "Open the invitation" : "Aurum Entonet invitation"}
          aria-disabled={introPhase !== "ready"}
          tabIndex={introPhase === "ready" ? 0 : -1}
        >
          <EnvelopeArtwork />
          <span className="ae-invitation-prompt" aria-hidden="true">
            <span className="ae-prompt-destination">{introTitle}</span>
            <span className="ae-prompt-script">Tap to open</span>
            <span className="ae-prompt-rule" />
          </span>
          <BrandReveal mode="intro" />
          <StatusIndicator
            state={introPhase === "opening" ? "opening" : introPhase}
            label={introPhase === "loading" ? "Preparing" : introPhase === "ready" ? "Ready" : "Opening"}
            progress={introPhase === "loading" ? introProgress : undefined}
          />
        </button>
      )}

      {routeTransition && (
        <div
          className="ae-preloader ae-route-preloader"
          data-mode="route"
          data-phase={routeTransition.phase}
          data-page-committed={pathname !== routeTransition.sourcePath ? "true" : "false"}
          aria-busy={routeTransition.phase !== "ready"}
        >
          <span aria-hidden="true">
            <EnvelopeArtwork />
            <BrandReveal mode="route" />
            <span className="ae-route-copy">
              <span className="ae-prompt-script ae-route-title">{routeTransition.title}</span>
              <span className="ae-prompt-rule" />
            </span>
            {routeTransition.showLanguageLabels && <LanguageLabel pathname={routeTransition.targetPath} />}
          </span>
          <StatusIndicator
            state={routeTransition.phase === "ready" ? "ready" : routeTransition.phase === "opening" ? "opening" : "loading"}
            label={
              routeTransition.phase === "ready"
                ? "Ready"
                : routeTransition.phase === "opening"
                  ? "Revealing"
                  : `Loading ${routeTransition.title}`
            }
          />
        </div>
      )}
    </>
  );
}
