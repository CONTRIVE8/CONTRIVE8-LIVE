import { Link } from "react-router-dom";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { registerTarget } from "@/lib/hackradarRules";
import { recordHackathonEvent } from "@/hooks/useHackRadar";

type Props = {
  hackathon: { id: string; registration_url?: string | null; external_url?: string | null; source_slug?: string | null; hosted_on_platform?: boolean | null };
  /** "card" = compact, "detail" = the big call to action */
  variant?: "card" | "detail";
  className?: string;
};

/**
 * The official Register button. It opens ONLY the link we stored for the organiser (never one we build), and says which
 * platform it is. Clicking it is recorded as "opened the registration page" - we cannot know whether the person then
 * finished registering on the other site, and nothing here says they did.
 */
export default function RegisterButton({ hackathon, variant = "card", className }: Props) {
  const target = registerTarget(hackathon);
  // An event hosted through the Organizer Portal registers people on CONTRIVE8 itself: the detail page has the form.
  if (hackathon.hosted_on_platform && !target) {
    return (
      <Button asChild size={variant === "detail" ? "lg" : "sm"} variant={variant === "detail" ? "default" : "secondary"} className={className}>
        <Link to={`/dashboard/hackathon/${hackathon.id}`} onClick={(e) => e.stopPropagation()} data-testid="register-hosted">View &amp; register</Link>
      </Button>
    );
  }
  if (!target) {
    return (
      <Button variant="outline" size={variant === "detail" ? "lg" : "sm"} disabled className={className} aria-disabled>
        Registration link unavailable
      </Button>
    );
  }
  return (
    <Button
      asChild
      size={variant === "detail" ? "lg" : "sm"}
      variant={variant === "detail" ? "default" : "secondary"}
      className={className}
    >
      <a
        href={target.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => { e.stopPropagation(); void recordHackathonEvent(hackathon.id, "register_click"); }}
        data-testid="register-link"
      >
        {variant === "detail" ? `${target.label} →` : target.short}
        <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden />
        {variant === "card" && <span className="sr-only"> on {target.platform}</span>}
      </a>
    </Button>
  );
}
