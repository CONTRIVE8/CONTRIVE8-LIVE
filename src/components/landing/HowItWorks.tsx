import { UserPlus, Handshake, Rocket } from "lucide-react";

const steps = [
  { icon: UserPlus, title: "Sign Up", description: "Create your free account in seconds. Tell us about your role: founder, mentor, or investor.", step: "01" },
  { icon: Handshake, title: "Connect", description: "Find mentors, co-founders, and investors who share your vision. Join hackathons and ideation sessions.", step: "02" },
  { icon: Rocket, title: "Launch", description: "Refine your pitch with AI feedback, build your team, and take your startup from idea to reality.", step: "03" },
];

export function HowItWorks() {
  return (
    <section className="border-t border-border py-24 sm:py-32">
      <div className="container mx-auto px-4 sm:px-6">
        <div className="max-w-3xl mx-auto text-center mb-14">
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground mb-5">How It Works</p>
          <h2 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-foreground">
            Three steps to your breakthrough
          </h2>
        </div>

        <ol className="mx-auto max-w-3xl divide-y divide-border border-y border-border">
          {steps.map((s) => (
            <li key={s.title} className="grid grid-cols-[3rem_1fr] gap-x-4 py-7">
              <span className="font-mono text-sm text-muted-foreground pt-1">{s.step}</span>
              <div>
                <h3 className="flex items-center gap-2 font-display text-xl font-semibold text-foreground">
                  <s.icon className="h-5 w-5 text-primary" aria-hidden />
                  {s.title}
                </h3>
                <p className="mt-2 text-muted-foreground leading-relaxed">{s.description}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
