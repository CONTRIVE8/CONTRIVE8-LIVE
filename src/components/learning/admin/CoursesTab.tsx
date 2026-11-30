import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ContentList } from "./ContentList";

export function CoursesTab() {
  const [paths, setPaths] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Switch id="courses-paths" checked={paths} onCheckedChange={setPaths} />
        <Label htmlFor="courses-paths">Show learning paths instead of courses</Label>
      </div>
      <ContentList key={paths ? "path" : "course"} fixedType={paths ? "path" : "course"} />
    </div>
  );
}
