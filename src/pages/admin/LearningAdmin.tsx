import { useState } from "react";
import { ExportCsvButton } from "@/components/admin/ExportCsvButton";
import { GraduationCap } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OverviewTab } from "@/components/learning/admin/OverviewTab";
import { ContentList } from "@/components/learning/admin/ContentList";
import { CoursesTab } from "@/components/learning/admin/CoursesTab";
import { CategoriesTab } from "@/components/learning/admin/CategoriesTab";
import { MentorsTab } from "@/components/learning/admin/MentorsTab";
import { LearnersTab } from "@/components/learning/admin/LearnersTab";
import { CommentsTab } from "@/components/learning/admin/CommentsTab";
import { ReportsTab } from "@/components/learning/admin/ReportsTab";
import { AnalyticsTab } from "@/components/learning/admin/AnalyticsTab";
import { FeaturedTab } from "@/components/learning/admin/FeaturedTab";

const TABS = [
  { value: "overview", label: "Overview" }, { value: "content", label: "Content" }, { value: "courses", label: "Courses" },
  { value: "categories", label: "Categories" }, { value: "mentors", label: "Mentors" }, { value: "learners", label: "Learners" },
  { value: "comments", label: "Comments" }, { value: "reports", label: "Reports" }, { value: "analytics", label: "Analytics" }, { value: "featured", label: "Featured" },
] as const;

export default function LearningAdmin() {
  const [tab, setTab] = useState<string>("overview");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><GraduationCap className="h-6 w-6 text-primary" aria-hidden />Learning</h1>
          <p className="text-muted-foreground mt-1">Moderate content, manage categories and keep an eye on the platform.</p>
        </div>
        <ExportCsvButton dataset="learning" label="Export content CSV" />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto -mx-1 px-1 pb-1">
          <TabsList className="w-max justify-start">
            {TABS.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
          </TabsList>
        </div>
        <TabsContent value="overview" className="mt-4"><OverviewTab onOpenReports={() => setTab("reports")} /></TabsContent>
        <TabsContent value="content" className="mt-4"><ContentList /></TabsContent>
        <TabsContent value="courses" className="mt-4"><CoursesTab /></TabsContent>
        <TabsContent value="categories" className="mt-4"><CategoriesTab /></TabsContent>
        <TabsContent value="mentors" className="mt-4"><MentorsTab /></TabsContent>
        <TabsContent value="learners" className="mt-4"><LearnersTab /></TabsContent>
        <TabsContent value="comments" className="mt-4"><CommentsTab /></TabsContent>
        <TabsContent value="reports" className="mt-4"><ReportsTab /></TabsContent>
        <TabsContent value="analytics" className="mt-4"><AnalyticsTab /></TabsContent>
        <TabsContent value="featured" className="mt-4"><FeaturedTab /></TabsContent>
      </Tabs>
    </div>
  );
}
