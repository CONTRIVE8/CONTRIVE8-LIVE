import { useNavigate } from "react-router-dom";
import { ProfileStrengthCard } from "@/components/profile/ProfileStrengthCard";
import { useAchievements } from "@/hooks/useAchievements";
import type { ProfileData } from "@/hooks/useProfilePage";
import { computeStrength, type StrengthAction } from "@/lib/profileStrength";
import type { ProfileTab } from "@/lib/profileRules";

export const STRENGTH_PANEL_ID = "profile-strength-panel";

/**
 * The profile's side column. It holds ONE thing: the owner's private "Profile strength" panel, and only while the owner has
 * it open (the toggle button in the header controls that). Visitors never get this column, and when it is closed nothing
 * is rendered at all - no empty box. Mutual connections live in the header, not here.
 */
export function ProfileSideCards({ profile, isOwner, open, connections, onEditField, onSelectTab, onChangePhoto }: {
  profile: ProfileData; isOwner: boolean; open: boolean; connections: number | null | undefined;
  onEditField: (target?: string) => void; onSelectTab: (tab: ProfileTab, target?: string) => void; onChangePhoto: () => void;
}) {
  const navigate = useNavigate();
  const achievements = useAchievements(profile.id);
  if (!isOwner || !open) return null;
  // wait for the numbers, so the panel never flashes a step that is actually done
  if (achievements.isLoading || connections == null) return null;

  const strength = computeStrength({ ...profile, achievements: achievements.achievements.length, connections });
  const act = (a: StrengthAction, target?: string) => {
    if (a === "photo") onChangePhoto();
    else if (a === "edit") onEditField(target);
    else if (a === "about") onSelectTab("about", target);
    else navigate("/dashboard/search");
  };
  return (
    <aside id={STRENGTH_PANEL_ID} aria-label="Profile strength panel" className="space-y-4 xl:sticky xl:top-4 xl:col-start-2 xl:row-span-3 xl:row-start-1 xl:ml-6 xl:w-80 xl:self-start">
      <ProfileStrengthCard strength={strength} onAction={act} />
    </aside>
  );
}
