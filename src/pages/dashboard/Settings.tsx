import { motion } from "framer-motion";
import { Bell, Palette, Shield, User } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccountSection } from "@/components/settings/AccountSection";
import { NotificationsSection } from "@/components/settings/NotificationsSection";
import { PrivacySection } from "@/components/settings/PrivacySection";
import { AppearanceSection } from "@/components/settings/AppearanceSection";

const TAB = "flex items-center gap-2 px-4 py-2.5 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm";

export default function Settings() {
  return (
    <div className="max-w-4xl mx-auto">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <div className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-bold text-foreground">Settings</h1>
          <p className="text-lg text-muted-foreground mt-2">Manage your account preferences</p>
        </div>

        <Tabs defaultValue="account" className="space-y-8">
          <TabsList className="bg-secondary/50 p-1.5 rounded-md h-auto flex-wrap">
            <TabsTrigger value="account" className={TAB}><User className="h-4 w-4" /><span>Account</span></TabsTrigger>
            <TabsTrigger value="notifications" className={TAB}><Bell className="h-4 w-4" /><span>Notifications</span></TabsTrigger>
            <TabsTrigger value="privacy" className={TAB}><Shield className="h-4 w-4" /><span>Privacy</span></TabsTrigger>
            <TabsTrigger value="appearance" className={TAB}><Palette className="h-4 w-4" /><span>Appearance</span></TabsTrigger>
          </TabsList>
          <TabsContent value="account"><AccountSection /></TabsContent>
          <TabsContent value="notifications"><NotificationsSection /></TabsContent>
          <TabsContent value="privacy"><PrivacySection /></TabsContent>
          <TabsContent value="appearance"><AppearanceSection /></TabsContent>
        </Tabs>
      </motion.div>
    </div>
  );
}
