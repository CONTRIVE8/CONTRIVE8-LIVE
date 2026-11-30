import { X } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * Full-size photo viewer: dark backdrop, the whole image (object-contain, never
 * cropped), a visible close button, and Escape / click-outside to close - the
 * last two come from the dialog primitive, which also traps focus for keyboard use.
 */
export function ImageViewerDialog({
  open, onOpenChange, src, alt,
}: { open: boolean; onOpenChange: (open: boolean) => void; src: string | null; alt: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex w-auto max-w-[96vw] items-center justify-center border-0 bg-transparent p-0 shadow-none sm:max-w-[92vw] [&>button]:hidden"
        aria-describedby="image-viewer-description"
      >
        <DialogTitle className="sr-only">{alt}</DialogTitle>
        <DialogDescription id="image-viewer-description" className="sr-only">Full-size photo. Press Escape to close.</DialogDescription>
        {src && <img src={src} alt={alt} className="max-h-[85vh] max-w-[92vw] rounded-lg object-contain shadow-2xl" draggable={false} />}
        <DialogClose
          aria-label="Close photo"
          className="fixed right-4 top-4 z-50 rounded-full bg-black/60 p-2.5 text-white transition hover:bg-black/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X className="h-5 w-5" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
