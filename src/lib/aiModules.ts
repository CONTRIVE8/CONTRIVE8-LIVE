import { Bot, Compass, Target, Gauge, Presentation, Lightbulb, Sparkles, type LucideIcon } from "lucide-react";

export type AIModuleKey =
  | "general"
  | "mentor"
  | "explorer"
  | "strategy"
  | "market"
  | "pitch_feedback"
  | "ideas";

export interface AIModule {
  key: AIModuleKey;
  title: string;
  short: string;
  description: string;
  icon: LucideIcon;
  accent: string; // tailwind gradient classes
  placeholder: string;
  suggestions: string[];
}

/** The conversation-first entry point. The original modules remain addressable. */
export const GENERAL_MODULE: AIModule = {
  key: "general",
  title: "CONTRIVER AI",
  short: "General conversation",
  description: "Your workspace for learning, innovation, research and execution.",
  icon: Sparkles,
  accent: "from-primary to-primary",
  placeholder: "Ask CONTRIVER AI anything…",
  suggestions: [
    "Explain a concept I want to learn",
    "Help me understand a coding problem",
    "Help me develop a startup idea",
    "Help me write and refine a document",
  ],
};

export const AI_MODULES: AIModule[] = [
  {
    key: "mentor",
    title: "AI Co-Founder",
    short: "Your startup advisor",
    description: "Advice, decisions and next steps, using what CONTRIVE8 already knows about your startup.",
    icon: Bot,
    accent: "from-primary to-primary",
    placeholder: "Ask anything about your startup journey…",
    suggestions: [
      "How do I validate my idea?",
      "How do I find product-market fit?",
      "How do I raise a pre-seed round?",
      "What KPIs should I track at MVP stage?",
    ],
  },
  {
    key: "explorer",
    title: "Idea Explorer",
    short: "Refine your idea",
    description: "Analyze weaknesses, competitors, differentiation.",
    icon: Compass,
    accent: "from-primary to-primary",
    placeholder: "Paste your idea and I'll stress-test it…",
    suggestions: [
      "Analyze my idea and find weaknesses",
      "Who are my direct and indirect competitors?",
      "How do I differentiate from incumbents?",
      "What objections will investors raise?",
    ],
  },
  {
    key: "strategy",
    title: "Strategy & Execution",
    short: "Plans and numbers",
    description: "Business model, go-to-market, pricing, unit economics and roadmaps.",
    icon: Target,
    accent: "from-success to-primary",
    placeholder: "Describe your product and target market…",
    suggestions: [
      "Build a GTM strategy for my SaaS",
      "Suggest a pricing model and tiers",
      "Design a growth loop for my product",
      "Outline a 90-day launch plan",
    ],
  },
  {
    key: "market",
    title: "Startup Intelligence",
    short: "CIOS evaluation",
    description: "CIOS startup evaluation and market sizing, with every score traceable.",
    icon: Gauge,
    accent: "from-warning to-clay",
    placeholder: "Which market should I analyze?",
    suggestions: [
      "Estimate TAM/SAM/SOM for AI tutors in India",
      "Top market trends in fintech for 2026",
      "Competitive landscape for vertical SaaS",
      "Find underserved niches in healthtech",
    ],
  },
  {
    key: "pitch_feedback",
    title: "Pitch Studio",
    short: "Pitch and decks",
    description: "Evaluate a pitch, improve slides, rewrite the story, prepare for questions or start a deck.",
    icon: Presentation,
    accent: "from-clay to-clay",
    placeholder: "Paste your pitch or deck summary…",
    suggestions: [
      "Review my elevator pitch",
      "Score my pitch on clarity and persuasiveness",
      "Make my pitch investor-ready",
      "Rewrite my problem slide",
    ],
  },
  {
    key: "ideas",
    title: "Ideas & Validation",
    short: "Discover and validate",
    description: "Discover opportunities, then test the problem, market, competitors and monetization.",
    icon: Lightbulb,
    accent: "from-warning to-warning",
    placeholder: "Which domain should I brainstorm?",
    suggestions: [
      "10 AI startup ideas for education",
      "Hackathon ideas using LLMs",
      "Problems worth solving in climate tech",
      "B2B SaaS ideas for SMBs in India",
    ],
  },
];

/** Suggestion chips. `start` launches the matching guided task right away; the others only prefill the box. */
export const QUICK_ACTIONS: { label: string; module: AIModuleKey; prompt: string; start?: boolean }[] = [
  { label: "Validate My Idea", module: "ideas", prompt: "Help me validate my idea", start: true },
  { label: "Analyze My Market", module: "market", prompt: "Size my market (TAM, SAM, SOM)", start: true },
  { label: "Build My Strategy", module: "strategy", prompt: "Build a go-to-market strategy for my startup", start: true },
  { label: "Evaluate My Pitch", module: "pitch_feedback", prompt: "Evaluate my pitch", start: true },
  { label: "Discover Startup Ideas", module: "ideas", prompt: "Find startup ideas for me", start: true },
];

/** The five modules shown in the workspace sidebar, in order. `keys` are the stored module types that belong to each (the first is the default). */
/** `href`: a module that opens another page instead of a chat. Pitch Studio lives at /dashboard/pitch-evaluation (benchmark-based); "pitch_feedback" stays a stored type so old chats still open. */
export interface WorkspaceModule { id: string; keys: AIModuleKey[]; label: string; href?: string }
export const WORKSPACE_MODULES: WorkspaceModule[] = [
  { id: "cofounder", keys: ["mentor"], label: "AI Co-Founder" },
  { id: "ideas", keys: ["ideas", "explorer"], label: "Ideas & Validation" },
  { id: "cios", keys: ["market"], label: "Startup Intelligence: CIOS" },
  { id: "strategy", keys: ["strategy"], label: "Strategy & Execution" },
  { id: "pitch", keys: ["pitch_feedback"], label: "Pitch Studio", href: "/dashboard/pitch-evaluation" },
];
export function workspaceModuleOf(key: string): WorkspaceModule {
  return WORKSPACE_MODULES.find((m) => (m.keys as string[]).includes(key)) ?? WORKSPACE_MODULES[0];
}

export type DateGroup = "Pinned" | "Today" | "Yesterday" | "Previous 7 days" | "Older";
export const DATE_GROUP_ORDER: DateGroup[] = ["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"];
/** Calendar-day grouping in the viewer's own time zone. */
export function groupByDate<T extends { updated_at: string; is_pinned?: boolean }>(items: T[], now = new Date()): { group: DateGroup; items: T[] }[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86400000;
  const buckets = new Map<DateGroup, T[]>();
  for (const it of items) {
    const t = new Date(it.updated_at).getTime();
    const g: DateGroup = it.is_pinned ? "Pinned" : t >= startOfToday ? "Today" : t >= startOfToday - day ? "Yesterday" : t >= startOfToday - 7 * day ? "Previous 7 days" : "Older";
    buckets.set(g, [...(buckets.get(g) ?? []), it]);
  }
  return DATE_GROUP_ORDER.filter((g) => buckets.has(g)).map((group) => ({ group, items: (buckets.get(group) as T[]).sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at)) }));
}

export function getModule(key: string | undefined): AIModule {
  return key === "general" ? GENERAL_MODULE : AI_MODULES.find((m) => m.key === key) ?? AI_MODULES[0];
}