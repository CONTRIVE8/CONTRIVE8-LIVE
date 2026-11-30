import { Rocket, Users, Lightbulb, Trophy, MessageSquare, TrendingUp, BrainCircuit, Target } from "lucide-react";

const features = [
  { icon: Rocket, title: "Startup Showcase", description: "Launch your startup profile, share your journey, and get discovered by mentors and investors worldwide." },
  { icon: Users, title: "Expert Mentorship", description: "Book 1-on-1 sessions with verified industry mentors. Get personalized guidance to accelerate your growth." },
  { icon: Trophy, title: "Hackathons & Challenges", description: "Compete in innovation challenges, win prizes, and showcase your problem-solving skills to the community." },
  { icon: Lightbulb, title: "Idea Hub", description: "Share and discover breakthrough ideas. Get feedback, find co-founders, and turn concepts into reality." },
  { icon: BrainCircuit, title: "AI-Powered Insights", description: "Get instant feedback on your pitch deck, business model analysis, and personalized startup advice." },
  { icon: TrendingUp, title: "Investor Connect", description: "Access a curated network of investors actively looking to fund the next generation of startups." },
  { icon: Target, title: "Problem Bank", description: "Explore real-world problems from industries and organizations. Find your next startup opportunity." },
  { icon: MessageSquare, title: "Community Feed", description: "Engage with founders, share learnings from failures, and build meaningful connections in the ecosystem." },
];

export function Features() {
  return (
    <section id="features" className="border-t border-border py-24 sm:py-32">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="max-w-3xl mx-auto text-center mb-14 sm:mb-16">
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground mb-5">Everything You Need</p>
          <h2 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-foreground">
            One platform. <span className="text-primary">Every step.</span>
          </h2>
          <p className="mt-5 text-lg text-muted-foreground max-w-2xl mx-auto">
            From ideation to funding, we provide all the tools and connections you need to build and scale your startup.
          </p>
        </div>

        {/* A ruled two-column list instead of a grid of cards. */}
        <ul className="mx-auto grid max-w-5xl gap-x-12 md:grid-cols-2">
          {features.map((f) => (
            <li key={f.title} className="flex gap-4 border-t border-border py-6">
              <f.icon className="mt-1 h-5 w-5 shrink-0 text-primary" aria-hidden />
              <div>
                <h3 className="font-display text-lg font-semibold text-foreground">{f.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">{f.description}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
