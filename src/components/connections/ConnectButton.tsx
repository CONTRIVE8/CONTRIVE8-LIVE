import { useState } from "react";
import { UserPlus, UserCheck, Clock, Loader2, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useConnectionStatus } from "@/hooks/useConnectionStatus";
import { cn } from "@/lib/utils";

export interface ConnectButtonProps {
  userId?: string;
  targetUserId?: string;
  className?: string;
  variant?: "default" | "outline" | "ghost";
  size?: "sm" | "default" | "lg";
  /** shown in the "remove connection?" question */
  name?: string | null;
}

/**
 * Connect / Pending / Connected ✓ for any person, anywhere (Home, SeedShorts, Profile, Search, lists).
 * All state comes from useConnectionStatus, so every button for the same person always agrees. Never shown for yourself.
 *
 *  Connect       -> sends a request
 *  Pending       -> your request is waiting; tap to cancel it
 *  Accept        -> they asked YOU; tap to accept
 *  Connected ✓   -> tap to open "Remove connection?" (a stray tap never disconnects anyone)
 */
export function ConnectButton({ userId: userIdProp, targetUserId, className, variant = "default", size = "default", name }: ConnectButtonProps) {
  const userId = userIdProp || targetUserId;
  const c = useConnectionStatus(userId);
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (!userId || c.status === "self") return null;

  if (c.busy) {
    return <Button variant={variant} size={size} disabled className={className} aria-label="Updating connection"><Loader2 className="h-4 w-4 animate-spin" /></Button>;
  }

  switch (c.status) {
    case "connected":
      return (
        <>
          <Button variant="outline" size={size} onClick={() => setConfirmRemove(true)} aria-label={`Connected${name ? ` with ${name}` : ""}. Remove connection`}
            className={cn("hover:bg-destructive/10 hover:text-destructive hover:border-destructive/50", className)}>
            <UserCheck className="mr-1.5 h-4 w-4" />Connected<Check className="ml-1 h-3.5 w-3.5" aria-hidden />
          </Button>
          <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove connection?</AlertDialogTitle>
                <AlertDialogDescription>You'll no longer be connected{name ? ` with ${name}` : ""}. You can send a new request later.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep connection</AlertDialogCancel>
                <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void c.removeConnection()}>Remove</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      );
    case "pending":
      return (
        <Button variant="outline" size={size} onClick={() => void c.cancelRequest()} title="Cancel request" aria-label="Request pending. Cancel request" className={cn("text-muted-foreground", className)}>
          <Clock className="mr-1.5 h-4 w-4" />Pending
        </Button>
      );
    case "incoming":
      return (
        <Button variant="default" size={size} onClick={() => void c.acceptRequest()} aria-label="Accept connection request" className={className}>
          <UserCheck className="mr-1.5 h-4 w-4" />Accept
        </Button>
      );
    default:
      return (
        <Button variant={variant} size={size} onClick={() => void c.sendRequest()} className={cn("bg-primary text-primary-foreground", className)}>
          <UserPlus className="mr-1.5 h-4 w-4" />Connect
        </Button>
      );
  }
}
