import { useState } from 'react';
import {
  ArrowRightIcon,
  BrandMark,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  GiftIcon,
  PlatformIcon,
  ShieldIcon,
  UsersIcon,
} from './Icons';
import { BingeWord } from './BingeWord';

export type LegalDocKey = 'terms' | 'privacy' | 'refund' | 'contact' | 'pricing';

interface EndingSectionProps {
  onJump: (id: string) => void;
  passModalOpen: boolean;
  onSetPassModalOpen: (open: boolean) => void;
}

const PLATFORM_DOWNLOADS = [
  {
    id: 'macos',
    name: 'macOS Universal',
    artifact: 'bingeIT-2.4.0-universal.dmg',
    meta: 'Apple Silicon + Intel · 64 MB',
  },
  {
    id: 'windows',
    name: 'Windows 10 / 11',
    artifact: 'bingeIT-Setup-2.4.0-x64.exe',
    meta: 'x64 & x86 Installer · 58 MB',
  },
  {
    id: 'android',
    name: 'Android APK',
    artifact: 'bingeIT-mobile-2.4.0.apk',
    meta: 'Android 10+ & Google TV · 34 MB',
  },
];

const LEGAL_DOCS: Record<LegalDocKey, { title: string; subtitle: string; paragraphs: string[] }> = {
  terms: {
    title: 'Terms of Service',
    subtitle: 'BINGEIT NATIVE CLIENT · EFFECTIVE DEC 1, 2026',
    paragraphs: [
      'bingeIT provides a unified desktop and mobile launcher interface linking metadata across supported regional catalogs with zero client-side ads or bloat.',
      'Each 15-Day Launch Pass entitles up to 3 active devices registered under the same email pass handle during Dec 1–15, 2026.',
      'You retain full control of your watchlist, preferences, and local playback profiles; accounts may be deactivated at any time.',
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    subtitle: 'ZERO TELEMETRY · LOCAL FIRST',
    paragraphs: [
      'We never request or store third-party platform credentials inside bingeIT servers. Session tokens stay isolated locally on your device.',
      'We collect only the minimal pass identifier required to sync Continue Watching queues and validate up to 3 concurrent devices.',
      'Contact support@bingeitstore.vercel.app to export or purge your pass handle.',
    ],
  },
  refund: {
    title: 'Refund Policy',
    subtitle: 'FAIR BILLING GUARANTEE',
    paragraphs: [
      'The Dec 1–15 Launch Pass is ₹0 with zero card required upfront. Subsequent monthly plans include a full 7-day no-questions-asked refund window from charge date.',
      'Refund requests processed within 3–5 business days via original Razorpay payment instrument.',
    ],
  },
  contact: {
    title: 'Contact & Support',
    subtitle: 'DIRECT TEAM CHANNELS',
    paragraphs: [
      'Support Email: support@bingeitstore.vercel.app',
      'Platform Builds: macOS Universal .dmg, Windows x64/x86 .exe, and signed Android APK.',
      'Response window: within 24 hours on release days.',
    ],
  },
  pricing: {
    title: 'Pricing & Pass Tiers',
    subtitle: 'TRANSPARENT ACCESS',
    paragraphs: [
      'Dec 1–15 Launch Special: ₹0 for 15 full days on up to 3 devices — full 4K/1080p catalog index, zero ads, synced Continue Watching.',
      'Standard Pro Pass after launch window starts at ₹99/month, extendable free (+7 days per paid friend referral) via Invite & Extend.',
    ],
  },
};

export function EndingSection({
  onJump,
  passModalOpen,
  onSetPassModalOpen,
}: EndingSectionProps) {
  const [referralModalOpen, setReferralModalOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocKey | null>(null);
  const [passEmail, setPassEmail] = useState('');
  const [claimedPassCode, setClaimedPassCode] = useState<string | null>(null);
  const [downloadedId, setDownloadedId] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const referralUrl = 'https://bingeitstore.vercel.app/?ref=BINGE-LAUNCH-15';

  function handleClaimPass(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = passEmail.trim() || 'viewer@bingeit.app';
    const hash = Math.abs(
      Array.from(cleaned).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7),
    )
      .toString(36)
      .toUpperCase()
      .slice(0, 6);
    setClaimedPassCode(`BINGE-15D-${hash}`);
  }

  function handleTriggerDownload(platformId: string) {
    setDownloadedId(platformId);
    window.open('https://bingeitstore.vercel.app/#downloads', '_blank', 'noopener,noreferrer');
  }

  async function handleCopyInvite() {
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      setCopiedInvite(true);
    }
  }

  return (
    <div className="bingeit-ending">
      {/* ─── Launch Pass Section (#pricing) ─────────────────────────────────── */}
      <section className="pricing-section" id="pricing">
        <div className="section-head reveal">
          <div className="kicker">LAUNCH OFFER</div>
          <h2>First 15 Days Completely Free.</h2>
          <p className="lead">
            Every account created during Dec 1–15 starts with a 15-day full-access pass across
            Netflix, Prime Video, Disney+, and JioHotstar — up to 3 devices on one pass.
          </p>
        </div>

        <div className="pricing-grid reveal">
          <article className="tier-card tier-card--growth">
            <div className="tier-card-top">
              <div>
                <div className="tier-name">15-DAY LAUNCH PASS</div>
                <div className="tier-price">
                  <strong>₹0</strong>
                  <span> / 15 DAYS · DEC 1–15</span>
                </div>
              </div>
              <span className="tier-badge">FULL ENGINE</span>
            </div>

            <ul className="tier-list">
              <li>
                <span className="tick">
                  <CheckIcon size={15} />
                </span>
                <span>All 4 catalogs in one search — Netflix, Prime, Disney+ &amp; Hotstar</span>
              </li>
              <li>
                <span className="tick">
                  <CheckIcon size={15} />
                </span>
                <span>Up to 3 devices (macOS, Windows, Android) synced under one pass</span>
              </li>
              <li>
                <span className="tick">
                  <CheckIcon size={15} />
                </span>
                <span>Instant Continue Watching queue, IMDb ratings &amp; ad-free playback UI</span>
              </li>
              <li>
                <span className="tick">
                  <CheckIcon size={15} />
                </span>
                <span>Zero platform credentials or bank cards required for Launch Pass</span>
              </li>
            </ul>

            <div className="tier-trust">
              <span>
                <ShieldIcon size={14} /> Up to 3 devices · Zero ads
              </span>
              <span className="tier-trust-sep">·</span>
              <span>Native Apple Silicon, x64 &amp; Android APK</span>
            </div>

            <div className="tier-actions">
              <button
                type="button"
                className="btn-light-invert tier-cta"
                onClick={() => onSetPassModalOpen(true)}
              >
                <span>CLAIM 15-DAY FREE PASS — DEC 1–15</span>
                <ArrowRightIcon size={15} />
              </button>
            </div>
          </article>

          {/* Right companion card: Native Installers quick strip */}
          <article className="tier-card tier-card--glass" id="downloads">
            <div className="tier-card-top">
              <div>
                <div className="tier-name">NATIVE BUILDS · v2.4.0</div>
                <div className="tier-price">
                  <strong>DEC 2026</strong>
                  <span> · SIGNED INSTALLERS</span>
                </div>
              </div>
              <span className="tier-badge tier-badge--bronze">READY</span>
            </div>

            <div className="download-rows">
              {PLATFORM_DOWNLOADS.map((dl) => (
                <button
                  key={dl.id}
                  type="button"
                  className="download-row-btn"
                  onClick={() => handleTriggerDownload(dl.id)}
                >
                  <span className="dl-icon">
                    <PlatformIcon platform={dl.name} />
                  </span>
                  <span className="dl-info">
                    <strong>{dl.name}</strong>
                    <small>{dl.artifact} · {dl.meta}</small>
                  </span>
                  <span className="dl-action">
                    <DownloadIcon size={15} />
                    <span>{downloadedId === dl.id ? 'Opened' : 'Get'}</span>
                  </span>
                </button>
              ))}
            </div>

            <p className="tier-foot-note">
              Prefer starting from web? Claim your 15-day launch key now and paste it into any desktop or mobile build.
            </p>
          </article>
        </div>
      </section>

      {/* ─── Referrals Section (#referrals) ────────────────────────────────── */}
      <section className="referral-section" id="referrals">
        <div className="referral-card reveal">
          <div className="referral-copy">
            <div className="kicker">
              <GiftIcon size={14} />
              <span>INVITE &amp; EXTEND</span>
            </div>
            <h2>+7 Days Per Paid Friend Upgrade.</h2>
            <p className="lead">
              Share your invite code with friends. Every paid upgrade extends your active pass by 7
              full days automatically — stackable with no cap during launch month.
            </p>
          </div>

          <div className="referral-stats">
            <div className="ref-stat-box">
              <span className="ref-val">+7D</span>
              <span className="ref-label">PER UPGRADE</span>
            </div>
            <div className="ref-stat-box">
              <span className="ref-val">3×</span>
              <span className="ref-label">DEVICES / PASS</span>
            </div>
          </div>

          <div className="referral-actions">
            <button
              type="button"
              className="btn-bronze"
              onClick={() => setReferralModalOpen(true)}
            >
              <UsersIcon size={15} />
              <span>OPEN REFERRAL HUB</span>
            </button>
          </div>
        </div>
      </section>

      {/* ─── BingeIt Footer ──────────────────────────────────────────────────── */}
      <footer className="site-footer">
        <div className="footer-wordmark-row">
          <div className="footer-wordmark" aria-label="bingeIT">
            <BingeWord>bingeIT</BingeWord>
          </div>
          <div className="footer-platforms-tag">
            <BrandMark size={18} />
            <span>BINGEIT · MACOS · WINDOWS · ANDROID</span>
          </div>
        </div>

        <div className="footer-grid">
          <div className="footer-col">
            <div className="footer-col-title">EXPERIENCE</div>
            <ul>
              <li>
                <a
                  href="#interaction"
                  onClick={(e) => {
                    e.preventDefault();
                    onJump('interaction');
                  }}
                >
                  The Lake (Interactive Water)
                </a>
              </li>
              <li>
                <a
                  href="#rich-text"
                  onClick={(e) => {
                    e.preventDefault();
                    onJump('rich-text');
                  }}
                >
                  About bingeIT (Floating Note)
                </a>
              </li>
              <li>
                <a
                  href="#surfaces"
                  onClick={(e) => {
                    e.preventDefault();
                    onJump('surfaces');
                  }}
                >
                  TV Wall &amp; Poster Reels
                </a>
              </li>
            </ul>
          </div>

          <div className="footer-col">
            <div className="footer-col-title">PASS &amp; BUILDS</div>
            <ul>
              <li>
                <button type="button" onClick={() => onSetPassModalOpen(true)}>
                  Claim 15-Day Launch Pass
                </button>
              </li>
              <li>
                <button type="button" onClick={() => setReferralModalOpen(true)}>
                  Invite &amp; Extend (+7D)
                </button>
              </li>
              <li>
                <a href="https://bingeitstore.vercel.app" target="_blank" rel="noopener noreferrer">
                  bingeitstore.vercel.app
                </a>
              </li>
            </ul>
          </div>

          <div className="footer-col footer-col--latest">
            <div className="footer-col-title">LATEST RELEASE</div>
            <p className="footer-latest-copy">
              <strong>DEC 1–15 LAUNCH SPECIAL</strong> · First 15 days free across all unified catalogs.
              macOS Universal .dmg, Windows x64 .exe &amp; Android APK available now.
            </p>
          </div>
        </div>

        <div className="footer-compliance">
          <div className="footer-legal-links">
            <button type="button" onClick={() => setLegalDoc('terms')}>
              TERMS
            </button>
            <button type="button" onClick={() => setLegalDoc('privacy')}>
              PRIVACY
            </button>
            <button type="button" onClick={() => setLegalDoc('refund')}>
              REFUND POLICY
            </button>
            <button type="button" onClick={() => setLegalDoc('contact')}>
              CONTACT
            </button>
            <button type="button" onClick={() => setLegalDoc('pricing')}>
              PRICING
            </button>
          </div>

          <div className="footer-copyright">
            © 2026 BINGEIT · ALL RIGHTS RESERVED · BUILT FOR CINEMA
          </div>
        </div>
      </footer>

      {/* ─── Claim Launch Pass & Installer Modal ─────────────────────────────── */}
      {passModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Claim 15-Day Launch Pass">
          <div className="modal-card">
            <button
              type="button"
              className="modal-close"
              onClick={() => onSetPassModalOpen(false)}
              aria-label="Close modal"
            >
              <CloseIcon size={18} />
            </button>

            <div className="modal-kicker">
              <BrandMark size={20} />
              <span>DEC 1–15 LAUNCH PASS</span>
            </div>

            {!claimedPassCode ? (
              <form onSubmit={handleClaimPass} className="modal-form">
                <h3>Activate Your 15-Day Free Pass</h3>
                <p>
                  Enter your email to generate an instant activation pass for macOS, Windows, or
                  Android. Zero card required.
                </p>
                <label className="modal-label">
                  <span>Email Address</span>
                  <input
                    type="email"
                    required
                    placeholder="you@domain.com"
                    value={passEmail}
                    onChange={(e) => setPassEmail(e.target.value)}
                  />
                </label>
                <button type="submit" className="btn-bronze modal-submit">
                  <span>Generate ₹0 Launch Pass</span>
                  <ArrowRightIcon size={15} />
                </button>
              </form>
            ) : (
              <div className="modal-success">
                <h3>Pass Ready: {claimedPassCode}</h3>
                <p>Valid through Dec 15, 2026 on up to 3 devices. Choose your native build:</p>
                <div className="download-rows">
                  {PLATFORM_DOWNLOADS.map((dl) => (
                    <button
                      key={dl.id}
                      type="button"
                      className="download-row-btn"
                      onClick={() => handleTriggerDownload(dl.id)}
                    >
                      <span className="dl-icon">
                        <PlatformIcon platform={dl.name} />
                      </span>
                      <span className="dl-info">
                        <strong>{dl.name}</strong>
                        <small>{dl.artifact}</small>
                      </span>
                      <span className="dl-action">
                        <DownloadIcon size={15} />
                        <span>Download</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── Referral Hub Modal ──────────────────────────────────────────────── */}
      {referralModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Invite & Extend Referral Hub">
          <div className="modal-card">
            <button
              type="button"
              className="modal-close"
              onClick={() => setReferralModalOpen(false)}
              aria-label="Close modal"
            >
              <CloseIcon size={18} />
            </button>

            <div className="modal-kicker">
              <GiftIcon size={18} />
              <span>INVITE &amp; EXTEND</span>
            </div>
            <h3>Share Your Launch Referral Link</h3>
            <p>
              Earn <strong>+7 days free</strong> every time a friend upgrades after trying their
              15-day pass.
            </p>

            <div className="ref-copy-row">
              <code>{referralUrl}</code>
              <button type="button" className="btn-bronze" onClick={handleCopyInvite}>
                {copiedInvite ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
                <span>{copiedInvite ? 'Copied!' : 'Copy'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Legal Document Reader Modal ─────────────────────────────────────── */}
      {legalDoc && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={LEGAL_DOCS[legalDoc].title}>
          <div className="modal-card">
            <button
              type="button"
              className="modal-close"
              onClick={() => setLegalDoc(null)}
              aria-label="Close modal"
            >
              <CloseIcon size={18} />
            </button>
            <div className="modal-kicker">
              <span>{LEGAL_DOCS[legalDoc].subtitle}</span>
            </div>
            <h3>{LEGAL_DOCS[legalDoc].title}</h3>
            <div className="legal-doc-body">
              {LEGAL_DOCS[legalDoc].paragraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
