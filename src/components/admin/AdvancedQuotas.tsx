// Admin → AI & Platform Usage → Rate Limiting → Advanced Quotas. EXTENDS the existing limiter: the same policies, windows and request ledger, with per-minute, token, concurrency,
// role, module and per-person limits. The server enforces everything (supabase/functions/_shared/guard.ts → rl_begin); this screen only reads and edits settings.
// Nothing here touches Pitch Studio benchmarks, the CIOS engine, criteria, weights or scoring.
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PeopleQuotas } from "./quotas/PeopleQuotas";
import { GlobalQuota, ModuleQuotas, QuotaOverview, RoleQuotas } from "./quotas/QuotaTables";
import { QuotaUsage } from "./quotas/QuotaUsage";

export default function AdvancedQuotas() {
  return (
    <Tabs defaultValue="overview" className="space-y-4">
      <TabsList className="flex flex-wrap h-auto justify-start">
        <TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="global">Global</TabsTrigger><TabsTrigger value="roles">Roles</TabsTrigger>
        <TabsTrigger value="modules">Modules</TabsTrigger><TabsTrigger value="people">People</TabsTrigger><TabsTrigger value="usage">Usage</TabsTrigger>
      </TabsList>
      <TabsContent value="overview"><QuotaOverview /></TabsContent>
      <TabsContent value="global"><GlobalQuota /></TabsContent>
      <TabsContent value="roles"><RoleQuotas /></TabsContent>
      <TabsContent value="modules"><ModuleQuotas /></TabsContent>
      <TabsContent value="people"><PeopleQuotas /></TabsContent>
      <TabsContent value="usage"><QuotaUsage /></TabsContent>
    </Tabs>
  );
}
