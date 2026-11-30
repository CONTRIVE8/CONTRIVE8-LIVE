import { Link } from "react-router-dom";
import { profilePath } from "@/lib/profileRules";

export interface PersonRef { id: string; username?: string | null; full_name?: string | null }

/**
 * A link to a person's profile: the canonical `@username` address when we know it, the id address otherwise
 * (which redirects to the canonical one). Use this wherever a person's name or photo should open their profile.
 *
 * It is safe inside a clickable card: clicking it opens the profile and does NOT also trigger the card's own click.
 * Give icon-only links (a photo) a `label`; a link that already contains the person's name needs none.
 */
export function PersonLink({ person, children, className, label, onNavigate }: {
  person: PersonRef; children: React.ReactNode; className?: string; label?: boolean;
  /** Called when the link is chosen (a dialog uses this to close itself as the page changes). */
  onNavigate?: () => void;
}) {
  return (
    <Link
      to={profilePath(person)}
      className={className}
      aria-label={label ? `Open ${person.full_name || "this person"}'s profile` : undefined}
      onClick={(e) => { e.stopPropagation(); onNavigate?.(); }}
    >
      {children}
    </Link>
  );
}
