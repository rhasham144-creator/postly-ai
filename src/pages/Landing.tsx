import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Bot,
  CalendarDays,
  Check,
  Clock3,
  Hash,
  Heart,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  Megaphone,
  Menu,
  MessageCircle,
  Palette,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { Badge, Button, Skeleton } from './landingParts';
import { useApp, type Plan } from '../context/AppContext';
import { api } from '../lib/api';
import { cn, formatPlanPrice } from '../lib/format';

/* ----------------------------- static content ----------------------------- */

const FEATURES = [
  {
    icon: ImageIcon,
    title: 'AI Poster Generator',
    desc: 'Describe your product and get real AI-generated backgrounds, then fine-tune every word, font and colour on a live canvas.',
  },
  {
    icon: Wand2,
    title: 'Smart Caption Generator',
    desc: 'Platform-perfect captions, hooks, CTAs and hashtag sets in your brand voice — regenerate until it lands.',
  },
  {
    icon: Palette,
    title: 'Brand Kit',
    desc: 'Store your logo, colours, fonts and contact details once. Every new poster starts on-brand automatically.',
  },
  {
    icon: Bot,
    title: 'AI Marketing Assistant',
    desc: 'A strategist that remembers your brand context and turns questions into campaigns, reels and weekly plans.',
  },
  {
    icon: CalendarDays,
    title: 'Content Calendar',
    desc: 'Plan a month of posts on a visual calendar and move every idea from draft to published.',
  },
  {
    icon: BarChart3,
    title: 'Social Media Analytics',
    desc: 'See your real generation volume, caption and poster output, platform mix and calendar pipeline.',
  },
  {
    icon: Megaphone,
    title: 'Ad Creative Generator',
    desc: 'Turn offers into striking ad creatives in story, landscape and banner formats, ready to export.',
  },
  {
    icon: Hash,
    title: 'Hashtag Research',
    desc: 'Relevant, tiered hashtag sets for every post so you widen reach without guessing.',
  },
];

const STYLES = [
  'Luxury',
  'Minimal',
  'Modern',
  'Professional',
  'Streetwear',
  'E-commerce',
  'Restaurant',
  'Technology',
  'Beauty',
  'Agriculture',
  'Corporate',
];

const FALLBACK_PLANS: Plan[] = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'For trying AI content creation',
    priceMonthly: 0,
    priceYearly: 0,
    currency: 'USD',
    features: ['Limited AI generations', 'Basic templates', 'Caption generator', 'Personal workspace'],
    limits: {
      captionsPerMonth: 10,
      postersPerMonth: 4,
      assistantMessagesPerMonth: 0,
      brandKits: 1,
      projects: 15,
      imageVariations: 1,
      premiumStyles: false,
      advancedCaptions: false,
      watermark: true,
    },
    isPopular: false,
    sortOrder: 0,
    active: true,
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'For creators and growing brands',
    priceMonthly: 1900,
    priceYearly: 19000,
    currency: 'USD',
    features: [
      'More AI generations',
      'Premium templates',
      'Brand customization',
      'Advanced caption generation',
      'High-quality export',
      'Marketing assistant',
    ],
    limits: {
      captionsPerMonth: 150,
      postersPerMonth: 60,
      assistantMessagesPerMonth: 300,
      brandKits: 3,
      projects: 200,
      imageVariations: 3,
      premiumStyles: true,
      advancedCaptions: true,
      watermark: false,
    },
    isPopular: true,
    sortOrder: 1,
    active: true,
  },
  {
    id: 'agency',
    name: 'Agency',
    tagline: 'For teams managing multiple brands',
    priceMonthly: 4900,
    priceYearly: 49000,
    currency: 'USD',
    features: [
      'Multiple brand workspaces',
      'Client management',
      'Team collaboration',
      'Campaign creation',
      'Advanced brand kits',
    ],
    limits: {
      captionsPerMonth: 800,
      postersPerMonth: 250,
      assistantMessagesPerMonth: 2000,
      brandKits: 25,
      projects: 1000,
      imageVariations: 4,
      premiumStyles: true,
      advancedCaptions: true,
      watermark: false,
    },
    isPopular: false,
    sortOrder: 2,
    active: true,
  },
];

function limitHighlights(plan: Plan): string[] {
  const out: string[] = [];
  out.push(`${plan.limits.captionsPerMonth.toLocaleString()} captions / month`);
  out.push(`${plan.limits.postersPerMonth.toLocaleString()} AI posters / month`);
  if (plan.limits.assistantMessagesPerMonth > 0) {
    out.push(`${plan.limits.assistantMessagesPerMonth.toLocaleString()} assistant messages / month`);
  }
  out.push(`${plan.limits.brandKits} brand kit${plan.limits.brandKits === 1 ? '' : 's'}`);
  return out;
}

/* --------------------------------- navbar --------------------------------- */

function NavBar() {
  const { user } = useApp();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const links = [
    { href: '#features', label: 'Features' },
    { href: '#tools', label: 'AI Tools' },
    { href: '#pricing', label: 'Pricing' },
    { href: '#about', label: 'About' },
  ];

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-50 transition-all duration-300',
        scrolled ? 'border-b border-white/8 bg-ink-950/80 backdrop-blur-xl' : 'bg-transparent',
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-4 sm:px-6 lg:px-8">
        <Link to="/" className="shrink-0" aria-label="POSTLY AI home">
          <Logo />
        </Link>
        <nav className="ml-4 hidden items-center gap-7 md:flex">
          {links.map((l) => (
            <a key={l.href} href={l.href} className="text-sm text-white/60 transition hover:text-white">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          {user ? (
            <Link to="/app">
              <Button variant="secondary" size="sm" icon={<LayoutDashboard className="h-3.5 w-3.5" />}>
                Open dashboard
              </Button>
            </Link>
          ) : (
            <>
              <Link to="/login" className="rounded-lg px-3 py-2 text-sm text-white/70 transition hover:text-white">
                Login
              </Link>
              <Link to="/signup">
                <Button variant="primary" size="sm" icon={<Sparkles className="h-3.5 w-3.5" />}>
                  Get Started
                </Button>
              </Link>
            </>
          )}
        </div>
        <button
          type="button"
          aria-label="Toggle menu"
          onClick={() => setOpen((v) => !v)}
          className="ml-auto rounded-lg border border-white/10 p-2 text-white/70 md:hidden"
        >
          {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>
      {open && (
        <div className="border-t border-white/8 bg-ink-950/95 px-4 pb-5 pt-3 backdrop-blur-xl md:hidden">
          <nav className="flex flex-col">
            {links.map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                className="rounded-lg px-2 py-2.5 text-sm text-white/70 transition hover:bg-white/5 hover:text-white"
              >
                {l.label}
              </a>
            ))}
          </nav>
          <div className="mt-3 flex flex-col gap-2">
            {user ? (
              <Link to="/app" onClick={() => setOpen(false)}>
                <Button variant="primary" className="w-full">
                  Open dashboard
                </Button>
              </Link>
            ) : (
              <>
                <Link to="/login" onClick={() => setOpen(false)}>
                  <Button variant="secondary" className="w-full">
                    Login
                  </Button>
                </Link>
                <Link to="/signup" onClick={() => setOpen(false)}>
                  <Button variant="primary" className="w-full" icon={<Sparkles className="h-4 w-4" />}>
                    Get Started
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

/* ----------------------------- preview mockups ----------------------------- */

function MiniPoster({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-xl bg-[linear-gradient(150deg,#181a35_0%,#231a44_45%,#0a0a14_100%)]',
        compact ? 'aspect-[4/5]' : 'aspect-[4/5]',
        className,
      )}
    >
      <div className="absolute -right-8 -top-8 h-32 w-32 rounded-full bg-brand-500/35 blur-2xl" />
      <div className="absolute -bottom-10 -left-10 h-32 w-32 rounded-full bg-grape-500/30 blur-2xl" />
      <div
        className="absolute left-1/2 top-[44%] h-[34%] w-[30%] -translate-x-1/2 -translate-y-1/2 rotate-[-10deg] rounded-[22%] bg-[linear-gradient(135deg,#f5d9a8,#c98a34_55%,#7c4a1a)] shadow-[0_18px_40px_-8px_rgba(0,0,0,0.7)]"
        style={{ animation: 'floatSm 6s ease-in-out infinite' }}
      >
        <div className="absolute inset-x-2 top-2 h-1.5 rounded-full bg-white/30" />
        <div className="absolute inset-x-[22%] bottom-3 h-3 rounded-sm bg-black/35" />
      </div>
      <div className="absolute left-3 top-3 flex items-center gap-1 rounded-full border border-white/15 bg-black/45 px-2 py-0.5 text-[9px] font-medium text-white/85 backdrop-blur">
        <Sparkles className="h-2.5 w-2.5 text-brand-300" />
        AI generated
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-3">
        <p className="text-[8px] font-semibold uppercase tracking-[0.22em] text-white/55">New season</p>
        <p className="font-display text-[15px] font-bold leading-tight tracking-tight text-white">Golden Hour Drop</p>
        <div className="mt-1.5 flex items-center justify-between">
          <span className="rounded-md bg-white px-1.5 py-0.5 text-[9px] font-bold text-ink-950">$49</span>
          <span className="rounded-md border border-white/25 px-1.5 py-0.5 text-[8px] font-medium text-white/85">
            Shop now →
          </span>
        </div>
      </div>
    </div>
  );
}

function TypingLine({ text, delay = 0, width }: { text: string; delay?: number; width: string }) {
  return (
    <span
      className="block overflow-hidden whitespace-nowrap text-[11px] leading-5 text-white/75"
      style={{ width, animation: `typing 1.6s steps(34, end) ${delay}s both` }}
    >
      {text}
    </span>
  );
}

function HeroPreview() {
  const bars = [38, 62, 46, 78, 54, 88, 68, 96];
  return (
    <div className="relative mx-auto mt-16 max-w-6xl sm:mt-20">
      <div className="pointer-events-none absolute -inset-x-10 -top-16 h-80 rounded-full bg-brand-500/15 blur-[110px]" />

      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-ink-900/90 shadow-[0_40px_120px_-40px_rgba(0,0,0,0.95)]">
        {/* window chrome */}
        <div className="flex items-center gap-3 border-b border-white/8 px-4 py-3">
          <div className="flex gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
          </div>
          <div className="mx-auto flex items-center gap-1.5 rounded-md border border-white/8 bg-white/[0.04] px-3 py-1 text-[11px] text-white/45">
            <ShieldCheck className="h-3 w-3 text-emerald-400/80" />
            app.postly.ai/dashboard
          </div>
          <div className="hidden w-16 sm:block" />
        </div>

        <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-12">
          {/* mini sidebar */}
          <aside className="hidden flex-col gap-1 rounded-xl border border-white/8 bg-white/[0.02] p-2.5 lg:col-span-2 lg:flex">
            <div className="mb-3 flex items-center gap-2 px-1.5 pt-1">
              <div className="h-5 w-5 rounded-md bg-gradient-to-br from-brand-400 to-grape-500" />
              <span className="text-[11px] font-semibold tracking-tight">POSTLY AI</span>
            </div>
            {[
              { icon: LayoutDashboard, label: 'Overview', active: true },
              { icon: ImageIcon, label: 'Poster' },
              { icon: Wand2, label: 'Captions' },
              { icon: Palette, label: 'Brand kit' },
              { icon: CalendarDays, label: 'Planner' },
              { icon: BarChart3, label: 'Analytics' },
            ].map((item) => (
              <div
                key={item.label}
                className={cn(
                  'flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px]',
                  item.active ? 'bg-brand-500/15 text-white' : 'text-white/45',
                )}
              >
                <item.icon className="h-3.5 w-3.5" />
                {item.label}
              </div>
            ))}
            <div className="mt-auto rounded-lg border border-white/8 bg-white/[0.03] p-2">
              <p className="text-[9px] uppercase tracking-wider text-white/40">Plan</p>
              <p className="text-[11px] font-medium text-white/85">Pro workspace</p>
            </div>
          </aside>

          {/* main */}
          <div className="grid gap-4 sm:grid-cols-2 lg:col-span-10 lg:grid-cols-3">
            {/* Poster generator */}
            <div className="panel-soft flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-brand-400" />
                  <span className="text-[13px] font-medium">AI Poster</span>
                </div>
                <span className="rounded-full border border-brand-500/25 bg-brand-500/10 px-2 py-0.5 text-[9px] font-medium text-brand-300">
                  Generating
                </span>
              </div>
              <MiniPoster />
              <div className="flex gap-1.5">
                {['Luxury', 'Modern', 'Minimal'].map((s, i) => (
                  <span
                    key={s}
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 text-[9px]',
                      i === 0
                        ? 'border-brand-400/40 bg-brand-500/15 text-brand-200'
                        : 'border-white/10 bg-white/[0.03] text-white/45',
                    )}
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>

            {/* Instagram preview */}
            <div className="panel-soft flex flex-col items-center justify-center gap-3 p-4">
              <div className="flex w-full max-w-[236px] items-center justify-between">
                <div className="flex items-center gap-2">
                  <Heart className="h-3.5 w-3.5 text-pink-400" />
                  <span className="text-[13px] font-medium">Feed preview</span>
                </div>
                <span className="text-[9px] text-white/40">Instagram</span>
              </div>
              <div className="w-full max-w-[224px] rounded-2xl border border-white/10 bg-black p-2.5 shadow-xl shadow-black/50">
                <div className="flex items-center gap-2 px-0.5 pb-2">
                  <div className="h-5 w-5 rounded-full bg-gradient-to-br from-brand-400 to-grape-500" />
                  <span className="text-[10px] font-medium text-white/85">yourbrand</span>
                  <span className="ml-auto text-[10px] tracking-widest text-white/30">•••</span>
                </div>
                <MiniPoster className="rounded-lg" />
                <div className="flex items-center gap-3 px-0.5 pt-2 text-white/75">
                  <Heart className="h-3.5 w-3.5 text-pink-400" />
                  <MessageCircle className="h-3.5 w-3.5" />
                  <Send className="h-3.5 w-3.5" />
                  <span className="ml-auto text-[9px] tracking-widest text-white/50">♡</span>
                </div>
                <p className="px-0.5 pt-1 text-[9px] font-medium text-white/80">1,284 likes</p>
                <p className="px-0.5 text-[9px] leading-relaxed text-white/50">
                  <span className="font-medium text-white/85">yourbrand</span> Golden hour, golden drops ✨
                </p>
              </div>
            </div>

            {/* Caption generator */}
            <div className="panel-soft flex flex-col gap-3 p-4 sm:col-span-2 lg:col-span-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Wand2 className="h-4 w-4 text-grape-400" />
                  <span className="text-[13px] font-medium">Caption generator</span>
                </div>
                <span className="text-[9px] text-white/40">Instagram</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {['Friendly', 'Product launch', 'Gen Z'].map((t) => (
                  <span key={t} className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[9px] text-white/55">
                    {t}
                  </span>
                ))}
              </div>
              <div className="flex-1 rounded-lg border border-white/8 bg-black/30 p-3">
                <p className="mb-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-grape-400">Generated</p>
                <div className="space-y-1.5">
                  <TypingLine text="Golden hour hits different ☀️" width="160px" delay={0.3} />
                  <TypingLine text="Meet the drop everyone will" width="185px" delay={0.9} />
                  <TypingLine text="be talking about this week." width="190px" delay={1.4} />
                  <TypingLine text="Limited stock. Tap to shop →" width="170px" delay={1.9} />
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  {['#newdrop', '#goldenhour', '#shopnow'].map((h) => (
                    <span key={h} className="rounded-full bg-brand-500/10 px-1.5 py-0.5 text-[9px] text-brand-300">
                      {h}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="flex h-6 flex-1 items-center justify-center gap-1 rounded-md border border-white/10 bg-white/[0.04] text-[9px] text-white/60">
                  <RefreshCw className="h-2.5 w-2.5" /> Regenerate
                </span>
                <span className="flex h-6 flex-1 items-center justify-center gap-1 rounded-md bg-brand-500/85 text-[9px] font-medium">
                  <Check className="h-2.5 w-2.5" /> Copy caption
                </span>
              </div>
            </div>

            {/* Analytics */}
            <div className="panel-soft p-4 sm:col-span-2 lg:col-span-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-emerald-400" />
                  <span className="text-[13px] font-medium">Marketing analytics</span>
                </div>
                <div className="flex gap-4 text-right">
                  <div>
                    <p className="text-[9px] uppercase tracking-wider text-white/40">Generations</p>
                    <p className="font-display text-sm font-semibold">128</p>
                  </div>
                  <div>
                    <p className="text-[9px] uppercase tracking-wider text-white/40">Captions</p>
                    <p className="font-display text-sm font-semibold">64</p>
                  </div>
                  <div>
                    <p className="text-[9px] uppercase tracking-wider text-white/40">Posters</p>
                    <p className="font-display text-sm font-semibold">38</p>
                  </div>
                </div>
              </div>
              <div className="flex h-24 items-end gap-2 sm:gap-3">
                {bars.map((h, i) => (
                  <div key={i} className="relative flex flex-1 items-end rounded-t-md bg-white/[0.04]">
                    <div
                      className={cn(
                        'w-full rounded-t-md',
                        i === bars.length - 1
                          ? 'bg-gradient-to-t from-grape-500 to-brand-400'
                          : 'bg-gradient-to-t from-brand-600/70 to-brand-400/70',
                      )}
                      style={{
                        height: `${h}%`,
                        animation: `barGrow 1s cubic-bezier(0.22,1,0.36,1) ${0.08 * i}s both`,
                        transformOrigin: 'bottom',
                      }}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex justify-between text-[9px] text-white/35">
                {['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'].map((w) => (
                  <span key={w} className="flex-1 text-center">
                    {w}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* floating annotations */}
      <div
        className="absolute -left-3 top-24 hidden animate-float items-center gap-2 rounded-xl border border-white/10 bg-ink-800/95 px-3 py-2 text-xs shadow-xl shadow-black/50 backdrop-blur lg:flex"
        style={{ animationDuration: '9s' }}
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-500/15">
          <Sparkles className="h-3.5 w-3.5 text-brand-300" />
        </span>
        <span>
          <span className="block font-medium text-white/90">Brand kit applied</span>
          <span className="block text-[10px] text-white/45">Colours · Fonts · Logo</span>
        </span>
      </div>
      <div
        className="absolute -right-3 bottom-16 hidden animate-float items-center gap-2 rounded-xl border border-white/10 bg-ink-800/95 px-3 py-2 text-xs shadow-xl shadow-black/50 backdrop-blur lg:flex"
        style={{ animationDuration: '11s', animationDelay: '1.2s' }}
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500/15">
          <Check className="h-3.5 w-3.5 text-emerald-300" />
        </span>
        <span>
          <span className="block font-medium text-white/90">Exported 2048px PNG</span>
          <span className="block text-[10px] text-white/45">Ready for your feed</span>
        </span>
      </div>
    </div>
  );
}

/* ---------------------------------- hero ---------------------------------- */

function Hero() {
  const { user } = useApp();
  return (
    <section className="bg-hero-glow relative overflow-hidden pb-16 pt-28 sm:pt-36">
      <div className="pointer-events-none absolute inset-0 grid-lines" />
      <div className="relative mx-auto max-w-5xl px-4 text-center sm:px-6">
        <div className="animate-fade-up inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs text-white/65">
          <Sparkles className="h-3.5 w-3.5 text-brand-400" />
          The AI content engine for modern brands
        </div>
        <h1
          className="animate-fade-up mx-auto mt-6 max-w-4xl font-display text-[40px] font-semibold leading-[1.06] tracking-[-0.035em] sm:text-6xl lg:text-[72px]"
          style={{ animationDelay: '0.06s' }}
        >
          Create Content That Makes Your Brand <span className="text-gradient">Impossible to Ignore.</span>
        </h1>
        <p
          className="animate-fade-up mx-auto mt-6 max-w-2xl text-base leading-relaxed text-white/55 sm:text-lg"
          style={{ animationDelay: '0.12s' }}
        >
          Design premium social media posts, generate viral-ready captions, and build marketing campaigns with AI.
        </p>
        <div
          className="animate-fade-up mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row"
          style={{ animationDelay: '0.18s' }}
        >
          <Link to={user ? '/app/poster' : '/signup'} className="w-full sm:w-auto">
            <Button variant="gradient" size="lg" className="w-full sm:w-auto" icon={<Sparkles className="h-4 w-4" />}>
              Start Creating Free
            </Button>
          </Link>
          <a href="#features" className="w-full sm:w-auto">
            <Button variant="outline" size="lg" className="w-full border-white/15 sm:w-auto" icon={<ArrowRight className="h-4 w-4" />}>
              Explore Features
            </Button>
          </a>
        </div>
        <div
          className="animate-fade-up mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-white/40"
          style={{ animationDelay: '0.24s' }}
        >
          <span className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-emerald-400" /> Free plan available
          </span>
          <span className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-emerald-400" /> No credit card required
          </span>
          <span className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-emerald-400" /> Real AI generation
          </span>
        </div>
      </div>
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <HeroPreview />
      </div>
    </section>
  );
}

/* --------------------------------- ticker --------------------------------- */

function Ticker() {
  const items = [...STYLES, 'Instagram', 'TikTok', 'LinkedIn', 'Story', 'Banner', 'Landscape'];
  const doubled = [...items, ...items];
  return (
    <section className="border-y border-white/6 bg-white/[0.015] py-5">
      <div className="mx-auto max-w-7xl overflow-hidden px-4 sm:px-6">
        <div className="flex w-max animate-ticker gap-8 whitespace-nowrap">
          {doubled.map((item, i) => (
            <span key={i} className="flex items-center gap-8 text-xs font-medium uppercase tracking-[0.18em] text-white/30">
              {item}
              <span className="h-1 w-1 rounded-full bg-white/15" />
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

/* --------------------------------- stats --------------------------------- */

function Stats() {
  const stats = [
    { value: '11', label: 'design styles, from Luxury to Streetwear' },
    { value: '8', label: 'social platforms supported out of the box' },
    { value: '12', label: 'caption tones for every audience' },
    { value: '5', label: 'poster formats, ready to export' },
  ];
  return (
    <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="grid gap-8 rounded-2xl border border-white/8 bg-white/[0.02] p-8 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label}>
            <p className="font-display text-4xl font-semibold tracking-tight text-gradient">{s.value}</p>
            <p className="mt-2 max-w-[230px] text-sm leading-relaxed text-white/45">{s.label}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* -------------------------------- features -------------------------------- */

function Features() {
  return (
    <section id="features" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-400">Features</p>
        <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-[42px] sm:leading-[1.1]">
          One workspace for every piece of content your brand ships.
        </h2>
        <p className="mt-4 text-base leading-relaxed text-white/50">
          Stop juggling design tools, caption docs and spreadsheets. POSTLY AI brings creation, planning and
          insight together in one focused workspace.
        </p>
      </div>
      <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map((f) => (
          <div
            key={f.title}
            className="group relative overflow-hidden rounded-xl border border-white/8 bg-ink-850/80 p-5 transition-colors duration-200 hover:border-white/16 hover:bg-ink-800/90"
          >
            <div className="mb-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-brand-400 transition-colors group-hover:border-brand-400/40 group-hover:bg-brand-500/10">
              <f.icon className="h-4.5 w-4.5" style={{ width: 18, height: 18 }} />
            </div>
            <h3 className="text-[15px] font-semibold tracking-tight text-white/95">{f.title}</h3>
            <p className="mt-2 text-[13px] leading-relaxed text-white/45">{f.desc}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* --------------------------------- tools --------------------------------- */

function Tools() {
  return (
    <section id="tools" className="relative scroll-mt-24 border-y border-white/6 bg-white/[0.012] py-16 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-grape-400">AI Tools</p>
          <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-[42px] sm:leading-[1.1]">
            From a rough idea to a finished campaign in minutes.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-white/50">
            Three connected tools share your brand kit, so everything you create looks like it came from the
            same studio.
          </p>
        </div>

        <div className="mt-14 space-y-16 lg:space-y-24">
          {/* Poster studio */}
          <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-16">
            <div>
              <span className="chip text-brand-300">
                <ImageIcon className="h-3.5 w-3.5" /> Poster Studio
              </span>
              <h3 className="mt-4 font-display text-2xl font-semibold tracking-tight sm:text-[32px] sm:leading-tight">
                A poster generator that actually designs — and lets you edit everything.
              </h3>
              <p className="mt-4 text-[15px] leading-relaxed text-white/50">
                Give POSTLY AI your business name, product, price and promotional headline. It builds a
                style-matched background with a real image model, then lays your copy on top in a proper
                editing canvas.
              </p>
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {[
                  '11 design styles & 5 formats',
                  'Upload product image & logo',
                  'Editable text, fonts & colours',
                  'Drag to position, resize & align',
                  'Multiple AI variations',
                  'PNG & JPG export',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm text-white/65">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative">
              <div className="pointer-events-none absolute -inset-8 rounded-full bg-brand-500/10 blur-3xl" />
              <div className="relative mx-auto max-w-sm rounded-2xl border border-white/10 bg-ink-900 p-4 shadow-2xl shadow-black/60">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-medium text-white/70">Canvas · Instagram portrait</span>
                  <span className="chip">1080 × 1350</span>
                </div>
                <MiniPoster className="aspect-[4/5]" />
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {[
                    { label: 'Font', value: 'Oswald' },
                    { label: 'Style', value: 'Luxury' },
                    { label: 'Variations', value: '3' },
                  ].map((c) => (
                    <div key={c.label} className="rounded-lg border border-white/8 bg-white/[0.03] px-2.5 py-2">
                      <p className="text-[10px] uppercase tracking-wider text-white/40">{c.label}</p>
                      <p className="mt-0.5 text-xs font-medium text-white/85">{c.value}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Caption lab */}
          <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-16">
            <div className="order-2 lg:order-1">
              <div className="relative mx-auto max-w-md">
                <div className="pointer-events-none absolute -inset-8 rounded-full bg-grape-500/10 blur-3xl" />
                <div className="relative rounded-2xl border border-white/10 bg-ink-900 p-5 shadow-2xl shadow-black/60">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-sm font-medium">
                      <Wand2 className="h-4 w-4 text-grape-400" /> Caption lab
                    </span>
                    <span className="chip">TikTok</span>
                  </div>
                  <div className="mt-4 space-y-2.5">
                    {[
                      ['Platform', 'TikTok'],
                      ['Niche', 'Skincare'],
                      ['Tone', 'Playful'],
                      ['Objective', 'Product launch'],
                    ].map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between rounded-lg border border-white/8 bg-white/[0.025] px-3 py-2 text-xs">
                        <span className="text-white/40">{k}</span>
                        <span className="font-medium text-white/80">{v}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 rounded-xl border border-grape-500/20 bg-grape-500/[0.06] p-4">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-grape-400">Hook</p>
                    <p className="mt-1.5 text-sm text-white/85">"POV: you finally found the serum that actually works."</p>
                    <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-grape-400">CTA</p>
                    <p className="mt-1.5 text-sm text-white/85">"Tap the link before it sells out again →"</p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {['#skincare', '#glowup', '#skintok'].map((h) => (
                        <span key={h} className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-white/65">
                          {h}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="order-1 lg:order-2">
              <span className="chip text-grape-400">
                <Wand2 className="h-3.5 w-3.5" /> Caption Lab
              </span>
              <h3 className="mt-4 font-display text-2xl font-semibold tracking-tight sm:text-[32px] sm:leading-tight">
                Captions that read like your brand wrote them — in seconds.
              </h3>
              <p className="mt-4 text-[15px] leading-relaxed text-white/50">
                Pick the platform, niche, product and tone. Every generation returns a main caption, a short
                caption, a professional variant, a scroll-stopping hook, a CTA and hashtag suggestions.
              </p>
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {[
                  '12 tones from Friendly to Bold',
                  'Main, short & professional cuts',
                  'Hooks, CTAs & hashtag sets',
                  '8 platforms pre-optimised',
                  'Regenerate, edit, copy, save',
                  'Save straight to projects',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm text-white/65">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-grape-400" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Assistant */}
          <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-16">
            <div>
              <span className="chip text-emerald-300">
                <Bot className="h-3.5 w-3.5" /> Marketing Assistant
              </span>
              <h3 className="mt-4 font-display text-2xl font-semibold tracking-tight sm:text-[32px] sm:leading-tight">
                A marketing strategist that remembers your brand.
              </h3>
              <p className="mt-4 text-[15px] leading-relaxed text-white/50">
                Ask for a launch campaign, a week of reel ideas, a promotional script or an ad angle. The
                assistant uses your saved brand kit as context so the advice fits your business.
              </p>
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {[
                  'Campaign ideas & launch plans',
                  'Reel & story concepts',
                  'Promotional scripts & ad copy',
                  'Weekly content plans',
                  'Engagement & strategy advice',
                  'Persistent chat history',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm text-white/65">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative mx-auto w-full max-w-md">
              <div className="pointer-events-none absolute -inset-8 rounded-full bg-emerald-500/[0.07] blur-3xl" />
              <div className="relative rounded-2xl border border-white/10 bg-ink-900 p-5 shadow-2xl shadow-black/60">
                <div className="flex items-center gap-2 border-b border-white/8 pb-3">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15">
                    <Bot className="h-4 w-4 text-emerald-300" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Marketing Assistant</p>
                    <p className="text-[10px] text-white/40">Brand context: Bloom Skincare</p>
                  </div>
                </div>
                <div className="mt-4 space-y-3">
                  <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-500 px-3.5 py-2 text-[13px] leading-relaxed text-white">
                    Build me a 7-day launch plan for a new vitamin C serum.
                  </div>
                  <div className="w-fit max-w-[90%] rounded-2xl rounded-bl-md border border-white/8 bg-white/[0.04] px-3.5 py-2.5 text-[13px] leading-relaxed text-white/80">
                    Day 1 — Teaser with a 3-frame story poll… Day 2 — Founder story Reel…
                    <span className="mt-2 block text-[10px] text-white/40">
                      Includes captions, hooks and a posting cadence.
                    </span>
                  </div>
                  <div className="flex items-center gap-2 rounded-xl border border-white/8 bg-white/[0.025] px-3 py-2 text-[12px] text-white/40">
                    <span className="h-1.5 w-1.5 rounded-full bg-brand-400" style={{ animation: 'blink 1.1s infinite' }} />
                    Generating campaign plan…
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------- pricing -------------------------------- */

function Pricing() {
  const { user } = useApp();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');

  const load = () => {
    setFailed(false);
    api<{ plans: Plan[] }>('/billing/plans')
      .then((d) => setPlans(d.plans.filter((p) => p.active)))
      .catch(() => {
        setFailed(true);
        setPlans(FALLBACK_PLANS);
      });
  };

  useEffect(load, []);

  const sorted = useMemo(
    () => (plans ? [...plans].sort((a, b) => a.sortOrder - b.sortOrder) : null),
    [plans],
  );

  return (
    <section id="pricing" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-400">Pricing</p>
        <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-[42px] sm:leading-[1.1]">
          Simple plans that grow with your brand.
        </h2>
        <p className="mt-4 text-base leading-relaxed text-white/50">
          Start free. Upgrade when you need more generations, premium styles and the marketing assistant.
        </p>
        <div className="mt-7 inline-flex items-center rounded-xl border border-white/10 bg-white/[0.03] p-1">
          {(['monthly', 'yearly'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCycle(c)}
              className={cn(
                'rounded-lg px-4 py-1.5 text-sm font-medium capitalize transition',
                cycle === c ? 'bg-white text-ink-950 shadow' : 'text-white/55 hover:text-white',
              )}
            >
              {c}
              {c === 'yearly' && <span className="ml-1.5 text-[11px] opacity-70">save 2 months</span>}
            </button>
          ))}
        </div>
      </div>

      {failed && (
        <p className="mt-6 text-center text-xs text-amber-300/80">
          Live pricing could not be loaded — showing the standard plans.{' '}
          <button type="button" onClick={load} className="underline underline-offset-2">
            Retry
          </button>
        </p>
      )}

      <div className="mx-auto mt-12 grid max-w-5xl gap-5 lg:grid-cols-3">
        {!sorted &&
          [0, 1, 2].map((i) => (
            <div key={i} className="panel p-6">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="mt-4 h-10 w-32" />
              <Skeleton className="mt-6 h-4 w-full" />
              <Skeleton className="mt-2 h-4 w-5/6" />
              <Skeleton className="mt-2 h-4 w-2/3" />
              <Skeleton className="mt-8 h-10 w-full" />
            </div>
          ))}
        {sorted?.map((plan) => {
          const amount = cycle === 'yearly' ? plan.priceYearly : plan.priceMonthly;
          const perMonth = cycle === 'yearly' ? Math.round(plan.priceYearly / 12) : plan.priceMonthly;
          const highlights = limitHighlights(plan);
          const popular = plan.isPopular || plan.id === 'pro';
          return (
            <div
              key={plan.id}
              className={cn(
                'relative flex flex-col rounded-2xl border p-6',
                popular
                  ? 'border-brand-500/45 bg-gradient-to-b from-brand-500/[0.12] to-ink-850 shadow-[0_24px_80px_-30px_rgba(79,124,255,0.55)]'
                  : 'border-white/10 bg-ink-850/80',
              )}
            >
              {popular && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full border border-brand-400/40 bg-brand-500 px-3 py-0.5 text-[11px] font-semibold text-white shadow">
                  Most popular
                </span>
              )}
              <div className="flex items-baseline justify-between">
                <h3 className="font-display text-lg font-semibold tracking-tight">{plan.name}</h3>
                <Badge tone={popular ? 'brand' : 'default'}>{plan.id === 'free' ? 'Free forever' : cycle}</Badge>
              </div>
              <p className="mt-1 text-[13px] text-white/45">{plan.tagline}</p>
              <div className="mt-5 flex items-end gap-1.5">
                <span className="font-display text-[38px] font-semibold leading-none tracking-tight">
                  {amount === 0 ? formatPlanPrice(0, plan.currency) : formatPlanPrice(perMonth, plan.currency)}
                </span>
                {amount !== 0 && <span className="pb-1 text-sm text-white/45">/ month</span>}
              </div>
              <p className="mt-1.5 h-4 text-[11px] text-white/35">
                {amount === 0
                  ? 'No credit card needed'
                  : cycle === 'yearly'
                    ? `Billed ${formatPlanPrice(amount, plan.currency)} yearly`
                    : `Billed ${formatPlanPrice(amount, plan.currency)} monthly`}
              </p>

              <ul className="mt-5 space-y-2.5">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-[13px] leading-relaxed text-white/70">
                    <Check className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', popular ? 'text-brand-300' : 'text-emerald-400/80')} />
                    {f}
                  </li>
                ))}
              </ul>

              <div className="mt-5 rounded-lg border border-white/8 bg-black/20 px-3 py-2.5">
                {highlights.map((h) => (
                  <p key={h} className="flex items-center gap-1.5 text-[11px] text-white/45">
                    <Zap className="h-3 w-3 shrink-0 text-amber-400/70" />
                    {h}
                  </p>
                ))}
              </div>

              <div className="mt-6 pt-1">
                {user ? (
                  <Link to={`/app/billing?plan=${plan.id}`}>
                    <Button variant={popular ? 'primary' : 'secondary'} className="w-full">
                      {user ? `Switch to ${plan.name}` : `Choose ${plan.name}`}
                    </Button>
                  </Link>
                ) : (
                  <Link to={`/signup?plan=${plan.id}`}>
                    <Button variant={popular ? 'primary' : 'secondary'} className="w-full">
                      {plan.id === 'free' ? 'Start free' : `Get ${plan.name}`}
                    </Button>
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-8 text-center text-xs text-white/35">
        Prices shown in plan currency. Payment methods depend on your workspace configuration and are never simulated.
      </p>
    </section>
  );
}

/* --------------------------------- about --------------------------------- */

function About() {
  const pillars = [
    {
      icon: Clock3,
      title: 'Speed without shortcuts',
      desc: 'A launch-ready post comes together in minutes — with real AI output you can keep editing, not a locked template.',
    },
    {
      icon: Layers,
      title: 'Consistency by default',
      desc: 'Brand kits flow into posters and captions automatically, so every post looks like it belongs to the same brand.',
    },
    {
      icon: ShieldCheck,
      title: 'Built to run a business',
      desc: 'Accounts, usage limits, projects, payments and an admin console are all part of the product — not an afterthought.',
    },
  ];
  return (
    <section id="about" className="scroll-mt-24 border-t border-white/6 bg-white/[0.012] py-16 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-400">About POSTLY AI</p>
            <h2 className="mt-3 font-display text-3xl font-semibold tracking-[-0.03em] sm:text-[42px] sm:leading-[1.1]">
              Built for the people who make brands grow.
            </h2>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-white/50">
              POSTLY AI was designed for small businesses, agencies, Instagram creators and online brands
              that need to publish consistently without hiring a design studio. It handles the blank-page
              problem: describe what you sell, pick a style, and get a professional post, caption and plan
              you can refine and ship.
            </p>
            <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-white/50">
              Everything lives in one workspace — your brand kits, projects, calendar, assistant history
              and billing — so your team never has to search across five tools for the latest version.
            </p>
            <div className="mt-8 flex flex-wrap gap-2">
              {['Small businesses', 'Agencies', 'Instagram creators', 'Online brands'].map((t) => (
                <span key={t} className="chip px-3 py-1 text-xs">
                  {t}
                </span>
              ))}
            </div>
          </div>
          <div className="space-y-4">
            {pillars.map((p) => (
              <div key={p.title} className="flex gap-4 rounded-xl border border-white/8 bg-ink-850/80 p-5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-brand-400">
                  <p.icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold tracking-tight">{p.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-white/45">{p.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ----------------------------------- CTA ---------------------------------- */

function Cta() {
  const { user } = useApp();
  return (
    <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
      <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(600px_300px_at_20%_0%,rgba(79,124,255,0.28),transparent_65%),radial-gradient(500px_280px_at_85%_100%,rgba(139,92,246,0.22),transparent_65%)] bg-ink-900 px-6 py-14 text-center sm:px-12">
        <div className="pointer-events-none absolute inset-0 grid-lines opacity-60" />
        <h2 className="relative font-display text-3xl font-semibold tracking-[-0.03em] sm:text-[40px] sm:leading-[1.12]">
          Your next post could be ready in two minutes.
        </h2>
        <p className="relative mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-white/55">
          Create your free workspace, save a brand kit, and generate your first AI poster and caption today.
        </p>
        <div className="relative mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link to={user ? '/app' : '/signup'} className="w-full sm:w-auto">
            <Button variant="gradient" size="lg" className="w-full sm:w-auto" icon={<Sparkles className="h-4 w-4" />}>
              {user ? 'Open your dashboard' : 'Start Creating Free'}
            </Button>
          </Link>
          <Link to="/login" className="w-full sm:w-auto">
            <Button variant="outline" size="lg" className="w-full sm:w-auto">
              I already have an account
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------- footer --------------------------------- */

function Footer() {
  const { settings } = useApp();
  const cols = [
    {
      title: 'Product',
      links: [
        { label: 'Features', href: '#features' },
        { label: 'AI Tools', href: '#tools' },
        { label: 'Pricing', href: '#pricing' },
        { label: 'About', href: '#about' },
      ],
    },
    {
      title: 'Tools',
      links: [
        { label: 'AI Poster Generator', to: '/app/poster' },
        { label: 'Caption Generator', to: '/app/caption' },
        { label: 'Brand Kit', to: '/app/brand' },
        { label: 'Marketing Assistant', to: '/app/assistant' },
      ],
    },
    {
      title: 'Workspace',
      links: [
        { label: 'Content Calendar', to: '/app/calendar' },
        { label: 'My Projects', to: '/app/projects' },
        { label: 'Analytics', to: '/app/analytics' },
        { label: 'Billing', to: '/app/billing' },
      ],
    },
    {
      title: 'Account',
      links: [
        { label: 'Login', to: '/login' },
        { label: 'Create account', to: '/signup' },
        { label: 'Reset password', to: '/forgot-password' },
      ],
    },
  ];
  return (
    <footer className="border-t border-white/8 bg-ink-950">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_2.6fr]">
          <div>
            <Logo />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-white/45">
              The AI-powered social media content studio for small businesses, agencies and creators.
            </p>
            {settings?.supportEmail && (
              <p className="mt-4 text-xs text-white/35">
                Support:{' '}
                <a href={`mailto:${settings.supportEmail}`} className="text-white/60 underline-offset-2 hover:underline">
                  {settings.supportEmail}
                </a>
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4">
            {cols.map((col) => (
              <div key={col.title}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/35">{col.title}</p>
                <ul className="mt-3 space-y-2">
                  {col.links.map((l) =>
                    'to' in l && l.to ? (
                      <li key={l.label}>
                        <Link to={l.to} className="text-sm text-white/55 transition hover:text-white">
                          {l.label}
                        </Link>
                      </li>
                    ) : (
                      <li key={l.label}>
                        <a href={l.href} className="text-sm text-white/55 transition hover:text-white">
                          {l.label}
                        </a>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-12 flex flex-col items-center justify-between gap-3 border-t border-white/8 pt-6 text-xs text-white/30 sm:flex-row">
          <span>© {new Date().getFullYear()} {settings?.siteName || 'POSTLY AI'}. All rights reserved.</span>
          <span>Designed for brands that refuse to be ignored.</span>
        </div>
      </div>
    </footer>
  );
}

/* --------------------------------- export --------------------------------- */

export default function Landing() {
  const { settings } = useApp();
  return (
    <div className="min-h-screen bg-ink-950 text-white">
      {settings?.announcement && (
        <div className="relative z-[60] border-b border-brand-500/25 bg-brand-500/10 px-4 py-2 text-center text-xs text-brand-100">
          {settings.announcement}
        </div>
      )}
      <NavBar />
      <main>
        <Hero />
        <Ticker />
        <Stats />
        <Features />
        <Tools />
        <Pricing />
        <About />
        <Cta />
      </main>
      <Footer />
    </div>
  );
}
