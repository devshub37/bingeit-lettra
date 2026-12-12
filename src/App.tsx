import { useEffect, useRef, useState } from 'react';
import { BINGEIT_LAKE_NOTE, HOOK_PROGRESS_STOPS, JOURNEY_STOPS, TV_CONFIG } from './gl/config';
import { createExperience, ExperienceController } from './gl/experience';
import { ScreenId, ScreenScreenInfo, TvHit } from './gl/tvFinale';
import { Soundscape } from './audio/soundscape';
import { TvOverlay } from './components/TvOverlay';
import { EndingSection } from './components/EndingSection';

export function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const expRef = useRef<ExperienceController | null>(null);
  const soundRef = useRef<Soundscape | null>(null);

  const pondSecRef = useRef<HTMLElement | null>(null);
  const noteSecRef = useRef<HTMLElement | null>(null);
  const tvSecRef = useRef<HTMLElement | null>(null);
  const pricingSecRef = useRef<HTMLDivElement | null>(null);

  const [ready, setReady] = useState(false);
  const [glError, setGlError] = useState<string | null>(null);
  const [progressJ, setProgressJ] = useState(0);
  const [veilOpacity, setVeilOpacity] = useState(0);
  const [cursorMode, setCursorMode] = useState<'default' | 'pointer' | 'text'>('default');

  const [screenInfos, setScreenInfos] = useState<ScreenScreenInfo[]>([]);
  const [passModalOpen, setPassModalOpen] = useState(false);

  // Initialize Soundscape & 3D WebGPU/WebGL Experience
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const sound = new Soundscape();
    soundRef.current = sound;

    const exp = createExperience(canvas, {
      onReady: () => setReady(true),
      onError: (err) => {
        console.error('[bingeit-3d]', err);
        setGlError(err instanceof Error ? err.message : 'Unable to initialize 3D scene.');
      },
      onScreenInfos: (infos) => setScreenInfos(infos),
      onVeilChange: (op) => setVeilOpacity(op),
      onHoverHit: (hit: TvHit | null) => {
        setCursorMode(hit ? 'pointer' : 'default');
      },
      onPondClick: () => sound.playPondDrop(),
      onPosterCycle: () => sound.playTvStatic(),
      onKeyClick: () => sound.playKeyClack(),
    });

    expRef.current = exp;

    const onResize = () => exp.resize(window.innerWidth, window.innerHeight);
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      window.removeEventListener('resize', onResize);
      exp.dispose();
      sound.dispose();
      expRef.current = null;
      soundRef.current = null;
    };
  }, []);

  const snapAnimRef = useRef<{
    rafId: number;
    lastProgrammaticY: number | null;
    suppressUntil: number;
    justFinishedUntil: number;
  }>({
    rafId: 0,
    lastProgrammaticY: null,
    suppressUntil: 0,
    justFinishedUntil: 0,
  });

  function resolveTimelineGeometry() {
    const pondEl = pondSecRef.current;
    const noteEl = noteSecRef.current;
    const tvEl = tvSecRef.current;
    if (!pondEl || !noteEl || !tvEl) return null;
    const pondTop = pondEl.offsetTop;
    const noteTop = noteEl.offsetTop;
    const tvTop = tvEl.offsetTop;
    const tvBottom = tvTop + tvEl.offsetHeight - window.innerHeight * 0.15;
    return { pondTop, noteTop, tvTop, tvBottom };
  }

  function computeJFromScroll(scrollY: number): number {
    const g = resolveTimelineGeometry();
    if (!g) return 0;
    const { pondTop, noteTop, tvTop, tvBottom } = g;
    if (scrollY < noteTop) {
      const u = (scrollY - pondTop) / Math.max(noteTop - pondTop, 1);
      return Math.max(0, Math.min(1, u)) * JOURNEY_STOPS.sheet.from;
    }
    if (scrollY < tvTop) {
      const u = (scrollY - noteTop) / Math.max(tvTop - noteTop, 1);
      return (
        JOURNEY_STOPS.sheet.from +
        Math.max(0, Math.min(1, u)) * (JOURNEY_STOPS.tvStart - JOURNEY_STOPS.sheet.from)
      );
    }
    const u = (scrollY - tvTop) / Math.max(tvBottom - tvTop, 1);
    return (
      JOURNEY_STOPS.tvStart +
      Math.max(0, Math.min(1, u)) * (JOURNEY_STOPS.tvEnd - JOURNEY_STOPS.tvStart)
    );
  }

  function scrollYForJ(targetJ: number): number {
    const g = resolveTimelineGeometry();
    if (!g) return 0;
    const { pondTop, noteTop, tvTop, tvBottom } = g;
    if (targetJ <= JOURNEY_STOPS.sheet.from) {
      const u = targetJ / Math.max(JOURNEY_STOPS.sheet.from, 1e-4);
      return Math.round(pondTop + u * (noteTop - pondTop));
    }
    if (targetJ <= JOURNEY_STOPS.tvStart) {
      const u =
        (targetJ - JOURNEY_STOPS.sheet.from) /
        Math.max(JOURNEY_STOPS.tvStart - JOURNEY_STOPS.sheet.from, 1e-4);
      return Math.round(noteTop + u * (tvTop - noteTop));
    }
    const u =
      (targetJ - JOURNEY_STOPS.tvStart) /
      Math.max(JOURNEY_STOPS.tvEnd - JOURNEY_STOPS.tvStart, 1e-4);
    return Math.round(tvTop + u * (tvBottom - tvTop));
  }

  function animateScrollTo(targetY: number, suppressSnap = false): void {
    const anim = snapAnimRef.current;
    if (anim.rafId) {
      cancelAnimationFrame(anim.rafId);
      anim.rafId = 0;
    }

    const startY = window.scrollY;
    const dist = Math.abs(targetY - startY);
    if (dist <= 3) {
      window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      return;
    }

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const duration = reducedMotion ? 16 : Math.min(520, Math.max(240, dist * 0.5));
    const startTs = performance.now();
    if (suppressSnap) {
      anim.suppressUntil = startTs + duration + 260;
    }

    const step = (now: number) => {
      const rawT = Math.min(Math.max((now - startTs) / Math.max(duration, 1), 0), 1);
      const eased = 1 - Math.pow(1 - rawT, 3);
      const nextY = Math.round(startY + (targetY - startY) * eased);
      anim.lastProgrammaticY = nextY;
      window.scrollTo({ top: nextY, behavior: 'instant' as ScrollBehavior });

      if (rawT < 1) {
        anim.rafId = requestAnimationFrame(step);
      } else {
        anim.rafId = 0;
        anim.lastProgrammaticY = null;
        anim.justFinishedUntil = performance.now() + 90;
      }
    };

    anim.rafId = requestAnimationFrame(step);
  }

  // Scroll -> unified 3D progress j in [0.0 .. 3.0] + 4 smooth scroll-snap hooks ([pond, beach note, CRT note, TV wall])
  useEffect(() => {
    let ticking = false;
    let snapTimer = 0;
    let isTouching = false;

    const cancelSnapAnimation = () => {
      const anim = snapAnimRef.current;
      if (anim.rafId) {
        cancelAnimationFrame(anim.rafId);
        anim.rafId = 0;
        anim.lastProgrammaticY = null;
      }
    };

    const scheduleSnapEvaluation = (delayMs = 190) => {
      if (snapTimer) window.clearTimeout(snapTimer);
      snapTimer = window.setTimeout(() => {
        snapTimer = 0;
        if (isTouching) return;
        const anim = snapAnimRef.current;
        if (anim.rafId || performance.now() < anim.suppressUntil) return;

        const y = window.scrollY;
        const hookYs = HOOK_PROGRESS_STOPS.map(scrollYForJ);
        const lastHookY = hookYs[hookYs.length - 1];
        const freeScrollThreshold = lastHookY + Math.min(72, Math.round(window.innerHeight * 0.08));

        // Past Hook 4 (TV Wall): free-scroll cleanly into Ending/Pricing without snapping back
        if (y > freeScrollThreshold) return;

        let nearestY = hookYs[0];
        let bestDist = Math.abs(y - nearestY);
        for (let i = 1; i < hookYs.length; i++) {
          const d = Math.abs(y - hookYs[i]);
          if (d < bestDist) {
            bestDist = d;
            nearestY = hookYs[i];
          }
        }

        if (bestDist > 4) {
          animateScrollTo(nearestY, false);
        }
      }, delayMs);
    };

    const computeScrollProgress = () => {
      ticking = false;
      const j = computeJFromScroll(window.scrollY);
      setProgressJ(j);
      expRef.current?.setProgress(j);
    };

    const onScroll = () => {
      const nowTs = performance.now();
      const anim = snapAnimRef.current;
      const isOwnTick =
        anim.rafId !== 0 &&
        anim.lastProgrammaticY !== null &&
        Math.abs(window.scrollY - anim.lastProgrammaticY) <= 18;

      if (!isOwnTick && nowTs >= anim.justFinishedUntil) {
        if (anim.rafId) cancelSnapAnimation();
        if (!isTouching && nowTs >= anim.suppressUntil) {
          scheduleSnapEvaluation(190);
        }
      }

      if (!ticking) {
        ticking = true;
        requestAnimationFrame(computeScrollProgress);
      }
    };

    const onWheel = () => {
      cancelSnapAnimation();
      if (snapTimer) window.clearTimeout(snapTimer);
      scheduleSnapEvaluation(210);
    };

    const onTouchStart = () => {
      isTouching = true;
      cancelSnapAnimation();
      if (snapTimer) {
        window.clearTimeout(snapTimer);
        snapTimer = 0;
      }
    };

    const onTouchEnd = () => {
      isTouching = false;
      if (performance.now() >= snapAnimRef.current.suppressUntil) {
        scheduleSnapEvaluation(220);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'PageDown' ||
        e.key === 'PageUp' ||
        e.key === ' '
      ) {
        cancelSnapAnimation();
        scheduleSnapEvaluation(240);
      }
    };

    computeScrollProgress();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });

    return () => {
      if (snapTimer) window.clearTimeout(snapTimer);
      cancelSnapAnimation();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  function jumpToSection(targetId: string) {
    if (targetId === 'interaction') {
      animateScrollTo(scrollYForJ(HOOK_PROGRESS_STOPS[0]), true);
      return;
    }
    if (targetId === 'rich-text') {
      animateScrollTo(scrollYForJ(HOOK_PROGRESS_STOPS[1]), true);
      return;
    }
    if (targetId === 'surfaces') {
      animateScrollTo(scrollYForJ(HOOK_PROGRESS_STOPS[3]), true);
      return;
    }
    const el = document.getElementById(targetId);
    if (!el) return;
    const absTop = el.getBoundingClientRect().top + window.scrollY;
    animateScrollTo(Math.max(0, Math.round(absTop - 24)), true);
  }

  const stageOpacity = progressJ > 2.96 ? Math.max(0.18, 1 - (progressJ - 2.96) * 18) : 1;

  return (
    <>
      {/* Persistent WebGPU / WebGL2 Stage */}
      <div className="gl-stage" style={{ opacity: stageOpacity }}>
        <canvas
          ref={canvasRef}
          className="gl-canvas"
          style={{ cursor: cursorMode }}
          aria-label="Interactive bingeIT 3D pond, floating lake note, and CRT movie wall"
        />
      </div>

      {/* Smooth dark cross-dissolve veil between sunlit pond and dark TV desk */}
      <div className="scene-veil" style={{ opacity: veilOpacity }} aria-hidden="true" />

      {/* Interactive TV Wall Movie Poster Hitboxes & Hover Tooltip */}
      <TvOverlay
        visible={progressJ >= TV_CONFIG.timing.monitorsFrom - 0.1 && progressJ < 2.98}
        screenInfos={screenInfos}
        onCyclePoster={(id: ScreenId) => {
          expRef.current?.cyclePosterOnScreen(id);
        }}
        onHoverScreen={(id) => {
          expRef.current?.setHoveredScreen(id);
        }}
      />

      {!ready && !glError && (
        <div className="chapter-hint-pill">
          <span className="chapter-hint-dot" aria-hidden="true" />
          <span>Initializing pond caustics &amp; CRT stack…</span>
        </div>
      )}

      {glError && (
        <div className="chapter-hint-pill">
          <span>3D fallback notice: {glError}</span>
        </div>
      )}

      {/* Scrollable Story Timeline + BingeIt Replacement Ending */}
      <main className="story-main">
        <section
          id="interaction"
          ref={pondSecRef}
          className="story-chapter story-chapter--pond"
          aria-label="The Lake — Interactive Water & Ripples"
        >
          <span className="sr-only">
            Cinema, unbound — Move your pointer across the pond to create ripples and disturb leaves and koi.
          </span>
        </section>

        <section
          id="rich-text"
          ref={noteSecRef}
          className="story-chapter story-chapter--note"
          aria-label="About bingeIT — Note on the Lake"
        >
          <article className="sr-only">
            {BINGEIT_LAKE_NOTE.map((b, i) =>
              b.kind === 'heading' ? <h2 key={i}>{b.text}</h2> : <p key={i}>{b.text}</p>,
            )}
          </article>
        </section>

        <section
          id="surfaces"
          ref={tvSecRef}
          className="story-chapter story-chapter--tv"
          aria-label="TV Wall — bingeIT Beach Note CRT & Movie Poster Reels"
        >
          <span className="sr-only">
            Main CRT displaying the interactive bingeIT Beach Note surrounded by 4 CRT screens playing movie posters.
          </span>
        </section>

        <div ref={pricingSecRef}>
          <EndingSection
            onJump={jumpToSection}
            passModalOpen={passModalOpen}
            onSetPassModalOpen={setPassModalOpen}
          />
        </div>
      </main>
    </>
  );
}

export default App;
