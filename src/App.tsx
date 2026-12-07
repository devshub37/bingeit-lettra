import { useEffect, useRef, useState } from 'react';
import { BINGEIT_LAKE_NOTE, JOURNEY_STOPS, NoteBlock, TV_CONFIG } from './gl/config';
import { createExperience, ExperienceController } from './gl/experience';
import { ScreenId, ScreenScreenInfo, TvHit } from './gl/tvFinale';
import { Soundscape } from './audio/soundscape';
import { Header } from './components/Header';
import { LakeSheetOverlay } from './components/LakeSheetOverlay';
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

  const [sheetAnchor, setSheetAnchor] = useState({ x: 0, y: 0, scale: 1, visible: false });
  const [sheetEditing, setSheetEditing] = useState(false);
  const [sheetBlocks, setSheetBlocks] = useState<NoteBlock[]>(BINGEIT_LAKE_NOTE);

  const [screenInfos, setScreenInfos] = useState<ScreenScreenInfo[]>([]);
  const [terminalFocused, setTerminalFocused] = useState(false);
  const [muted, setMuted] = useState(true);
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
      onSheetAnchor: (anchor) => setSheetAnchor(anchor),
      onScreenInfos: (infos) => setScreenInfos(infos),
      onVeilChange: (op) => setVeilOpacity(op),
      onHoverHit: (hit: TvHit | null) => {
        if (!hit) setCursorMode('default');
        else if (hit.kind === 'screen' && hit.screenId === 'hero') setCursorMode('text');
        else setCursorMode('pointer');
      },
      onPondClick: () => sound.playPondDrop(),
      onPosterCycle: () => sound.playTvStatic(),
      onKeyClick: () => sound.playKeyClack(),
      onTerminalFocus: (focused) => setTerminalFocused(focused),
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

  // Scroll -> unified 3D progress j in [0.0 .. 3.0]
  useEffect(() => {
    let ticking = false;

    const computeScrollProgress = () => {
      ticking = false;
      const scrollY = window.scrollY;
      const pondEl = pondSecRef.current;
      const noteEl = noteSecRef.current;
      const tvEl = tvSecRef.current;
      if (!pondEl || !noteEl || !tvEl) return;

      const pondTop = pondEl.offsetTop;
      const noteTop = noteEl.offsetTop;
      const tvTop = tvEl.offsetTop;
      const tvBottom = tvTop + tvEl.offsetHeight - window.innerHeight * 0.4;

      let j = 0;
      if (scrollY < noteTop) {
        const u = (scrollY - pondTop) / Math.max(noteTop - pondTop, 1);
        j = Math.max(0, Math.min(1, u)) * 1.15;
      } else if (scrollY < tvTop) {
        const u = (scrollY - noteTop) / Math.max(tvTop - noteTop, 1);
        j = 1.15 + Math.max(0, Math.min(1, u)) * (1.88 - 1.15);
      } else {
        const u = (scrollY - tvTop) / Math.max(tvBottom - tvTop, 1);
        j = 1.88 + Math.max(0, Math.min(1, u)) * (JOURNEY_STOPS.tvEnd - 1.88);
      }

      setProgressJ(j);
      expRef.current?.setProgress(j);
    };

    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(computeScrollProgress);
      }
    };

    computeScrollProgress();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Desktop keyboard typing directly into the main 3D CRT monitor when in TV section
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (progressJ < 2.2) return;
      if (sheetEditing || passModalOpen) return;
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Backspace') {
        e.preventDefault();
        expRef.current?.backspace();
        soundRef.current?.playKeyClack();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const res = expRef.current?.submitCommand();
        soundRef.current?.playKeyClack();
        if (res === 'posters' || res === 'static') soundRef.current?.playTvStatic();
        return;
      }
      if (e.key.length === 1 && /^[\x20-\x7E]$/.test(e.key)) {
        expRef.current?.typeChar(e.key);
        soundRef.current?.playKeyClack();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [progressJ, sheetEditing, passModalOpen]);

  function jumpToSection(targetId: string) {
    const el = document.getElementById(targetId);
    if (!el) return;
    const absTop = el.getBoundingClientRect().top + window.scrollY;
    const offset =
      targetId === 'rich-text'
        ? absTop + el.offsetHeight * 0.28
        : targetId === 'surfaces'
          ? absTop + el.offsetHeight * 0.56
          : absTop;
    window.scrollTo({ top: offset, behavior: 'smooth' });
  }

  function runQuickCommand(cmd: string) {
    const exp = expRef.current;
    if (!exp) return;
    // Clear existing buffer cleanly by backspacing before typing command
    const cur = exp.getTerminalText();
    for (let i = 0; i < cur.length; i++) exp.backspace();
    for (const ch of cmd) exp.typeChar(ch);
    const res = exp.submitCommand();
    soundRef.current?.playKeyClack();
    if (res === 'posters' || res === 'static' || res === 'degauss') {
      soundRef.current?.playTvStatic();
    }
  }

  const activeChapter: 'pond' | 'note' | 'tv' | 'ending' =
    progressJ < 0.88
      ? 'pond'
      : progressJ < 1.82
        ? 'note'
        : progressJ < 2.94
          ? 'tv'
          : 'ending';

  const stageOpacity = progressJ > 2.96 ? Math.max(0.18, 1 - (progressJ - 2.96) * 18) : 1;

  return (
    <>
      <Header
        activeChapter={activeChapter}
        muted={muted}
        onJump={jumpToSection}
        onToggleMute={() => {
          if (!soundRef.current) return;
          setMuted(soundRef.current.toggleMute());
        }}
        onOpenPassModal={() => setPassModalOpen(true)}
      />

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

      {/* Chapter cues */}
      {activeChapter === 'pond' && (
        <div className="chapter-hint-pill">
          <span className="chapter-hint-dot" aria-hidden="true" />
          <span>Move cursor or click water to ripple leaves &amp; scatter koi · Scroll to continue</span>
        </div>
      )}

      {/* Floating Lake Note Interactive Overlay */}
      <LakeSheetOverlay
        visible={progressJ >= 0.92 && progressJ <= 1.84}
        anchor={sheetAnchor}
        editing={sheetEditing}
        blocks={sheetBlocks}
        onToggleEdit={(editing) => {
          setSheetEditing(editing);
          expRef.current?.setSheetEditing(editing);
        }}
        onUpdateBlocks={(next) => {
          setSheetBlocks(next);
          expRef.current?.setSheetBlocks(next);
        }}
      />

      {/* Interactive TV Wall Hitboxes & Quick Controls */}
      <TvOverlay
        visible={progressJ >= TV_CONFIG.timing.monitorsFrom - 0.1 && progressJ < 2.98}
        screenInfos={screenInfos}
        terminalFocused={terminalFocused}
        onFocusTerminal={(focused) => {
          setTerminalFocused(focused);
          expRef.current?.setTerminalFocus(focused);
        }}
        onTypeChar={(ch) => {
          expRef.current?.typeChar(ch);
          soundRef.current?.playKeyClack();
        }}
        onBackspace={() => {
          expRef.current?.backspace();
          soundRef.current?.playKeyClack();
        }}
        onSubmitCommand={() => {
          const res = expRef.current?.submitCommand();
          soundRef.current?.playKeyClack();
          if (res === 'posters' || res === 'static') soundRef.current?.playTvStatic();
        }}
        onRunQuickCommand={runQuickCommand}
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
            {sheetBlocks.map((b, i) =>
              b.kind === 'heading' ? <h2 key={i}>{b.text}</h2> : <p key={i}>{b.text}</p>,
            )}
          </article>
        </section>

        <section
          id="surfaces"
          ref={tvSecRef}
          className="story-chapter story-chapter--tv"
          aria-label="TV Wall — bingeIT Terminal & Movie Posters"
        >
          <span className="sr-only">
            Interactive bingeIT main CRT terminal with 4 surrounding CRT screens playing theatrical movie posters.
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
