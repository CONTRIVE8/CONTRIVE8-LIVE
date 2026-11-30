import { Eye, Link2 } from "lucide-react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { StepProps } from "./StepDetails";
import { canDownload, dataString } from "./studioModel";

/** Step 4: who can find it, whether people can comment or download, and what counts as finishing it. */
export function StepSettings({ draft, set, disabled }: StepProps) {
  return (
    <div className="space-y-8">
      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">Visibility</legend>
        <RadioGroup value={draft.visibility} onValueChange={(v) => set({ visibility: v === "unlisted" ? "unlisted" : "public" })} disabled={disabled} className="grid gap-3 sm:grid-cols-2">
          <Label htmlFor="v-public" className="flex cursor-pointer items-start gap-3 rounded-md border p-4 font-normal has-[:checked]:border-primary has-[:checked]:ring-2 has-[:checked]:ring-primary/30">
            <RadioGroupItem value="public" id="v-public" className="mt-0.5" />
            <span><span className="flex items-center gap-1.5 font-medium"><Eye className="h-4 w-4" aria-hidden />Public</span><span className="mt-0.5 block text-xs text-muted-foreground">Appears in browse, search and recommendations.</span></span>
          </Label>
          <Label htmlFor="v-unlisted" className="flex cursor-pointer items-start gap-3 rounded-md border p-4 font-normal has-[:checked]:border-primary has-[:checked]:ring-2 has-[:checked]:ring-primary/30">
            <RadioGroupItem value="unlisted" id="v-unlisted" className="mt-0.5" />
            <span><span className="flex items-center gap-1.5 font-medium"><Link2 className="h-4 w-4" aria-hidden />Unlisted</span><span className="mt-0.5 block text-xs text-muted-foreground">Only people with the link can open it.</span></span>
          </Label>
        </RadioGroup>
      </fieldset>

      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4 rounded-md border p-4">
          <div><Label htmlFor="s-comments" className="font-medium">Allow comments</Label><p className="text-xs text-muted-foreground">Learners can ask questions and discuss.</p></div>
          <Switch id="s-comments" checked={draft.allow_comments} disabled={disabled} onCheckedChange={(allow_comments) => set({ allow_comments })} />
        </div>
        {canDownload(draft.type) && (
          <div className="flex items-center justify-between gap-4 rounded-md border p-4">
            <div><Label htmlFor="s-download" className="font-medium">Allow downloads</Label><p className="text-xs text-muted-foreground">Learners can save a copy of the file.</p></div>
            <Switch id="s-download" checked={draft.allow_download} disabled={disabled} onCheckedChange={(allow_download) => set({ allow_download })} />
          </div>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="s-rules">Completion rules (optional)</Label>
        <Textarea id="s-rules" rows={3} maxLength={500} disabled={disabled} value={dataString(draft.data, "completion_rules")}
          onChange={(e) => set({ data: { ...draft.data, completion_rules: e.target.value } })}
          placeholder="e.g. Watch the full video, then finish the quiz with at least 60%." />
        <p className="text-xs text-muted-foreground">Shown to learners so they know what finishing means.</p>
      </div>
    </div>
  );
}
