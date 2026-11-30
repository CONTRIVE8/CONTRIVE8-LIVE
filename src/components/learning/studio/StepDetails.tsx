import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { THUMB_BUCKET, useCategories, type ContentDraft } from "@/hooks/useLearning";
import { DIFFICULTIES } from "@/lib/learning";
import { FileField } from "./FileField";
import { TagInput } from "./TagInput";
import { parseWhole, validateThumbnail } from "./studioModel";

export interface StepProps { draft: ContentDraft; set: (p: Partial<ContentDraft>) => void; disabled: boolean }

const NONE = "none";

/** Step 2: title, description, category, tags, difficulty, duration and thumbnail. */
export function StepDetails({ draft, set, disabled, titleError }: StepProps & { titleError: string | null }) {
  const categories = useCategories();
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="d-title">Title <span aria-hidden className="text-destructive">*</span></Label>
        <Input id="d-title" value={draft.title} maxLength={160} disabled={disabled} required aria-invalid={!!titleError} aria-describedby={titleError ? "d-title-err" : undefined}
          placeholder="e.g. Validate your startup idea in a week" onChange={(e) => set({ title: e.target.value })} />
        {titleError && <p id="d-title-err" role="alert" className="text-sm font-medium text-destructive">{titleError}</p>}
      </div>

      <div className="space-y-2">
        <Label htmlFor="d-desc">Description</Label>
        <Textarea id="d-desc" rows={4} maxLength={5000} value={draft.description} disabled={disabled} onChange={(e) => set({ description: e.target.value })}
          placeholder="What will learners get out of this? Who is it for?" />
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="d-cat">Category</Label>
          <Select value={draft.category_id ?? NONE} disabled={disabled || categories.isLoading} onValueChange={(v) => set({ category_id: v === NONE ? null : v })}>
            <SelectTrigger id="d-cat"><SelectValue placeholder={categories.isLoading ? "Loading…" : "Choose a category"} /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No category</SelectItem>
              {(categories.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {categories.isError && <p role="alert" className="text-xs text-destructive">Couldn't load categories. You can still save without one.</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="d-diff">Difficulty</Label>
          <Select value={draft.difficulty ?? NONE} disabled={disabled} onValueChange={(v) => set({ difficulty: v === NONE ? null : v })}>
            <SelectTrigger id="d-diff"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Not specified</SelectItem>
              {DIFFICULTIES.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <TagInput label="Topics" value={draft.topics} onChange={(topics) => set({ topics })} disabled={disabled} placeholder="Type and press Enter" hint="Comma or Enter adds a topic (up to 15)." />
        <TagInput label="Skills learners gain" value={draft.skills} onChange={(skills) => set({ skills })} disabled={disabled} placeholder="Type and press Enter" hint="Skills show up in search and recommendations." />
      </div>

      <div className="space-y-2 sm:max-w-xs">
        <Label htmlFor="d-dur">Duration (minutes)</Label>
        <Input id="d-dur" type="number" inputMode="numeric" min={0} max={100000} disabled={disabled} value={draft.duration_minutes ?? ""} onChange={(e) => set({ duration_minutes: parseWhole(e.target.value, 0, 100000) })} placeholder="e.g. 20" />
      </div>

      <FileField label="Thumbnail" accept="image/jpeg,image/png,image/webp" bucket={THUMB_BUCKET} preview disabled={disabled}
        value={draft.thumbnail_path} onChange={(thumbnail_path) => set({ thumbnail_path })} validate={validateThumbnail}
        hint="Optional. JPG, PNG or WebP, up to 5 MB. 16:9 looks best." />
    </div>
  );
}
