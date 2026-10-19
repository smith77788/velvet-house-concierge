import type { ReactNode, RefObject } from "react";
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from "@/components/ui/drawer";
import { useBackButton, useVerticalSwipesLock } from "@/lib/telegram";

// The catalogue's mobile filter sheet. Kept in its own module and loaded on
// demand (see profiles.index.tsx): vaul + Radix Dialog + tailwind-merge are
// ~80 KB of JS that the catalogue's first paint does not need.
export default function FilterSheet({
  open,
  onOpenChange,
  title,
  description,
  headerAction,
  footer,
  returnFocusTo,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  headerAction?: ReactNode;
  footer: ReactNode;
  /** Element that opened the sheet; it gets focus back on close. */
  returnFocusTo?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  // Inside Telegram: Back closes the sheet rather than leaving the catalogue,
  // and dragging the sheet down must not also minimise the Mini App.
  useBackButton(() => onOpenChange(false), open);
  useVerticalSwipesLock(open);
  return (
    <Drawer open={open} onOpenChange={onOpenChange} shouldScaleBackground={false}>
      <DrawerContent
        className="bg-paper border-line rounded-t-[14px] max-h-[88vh]"
        onCloseAutoFocus={(e) => {
          if (!returnFocusTo?.current) return;
          e.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <div className="px-5 pt-4 pb-2 flex items-center justify-between">
          <DrawerTitle className="display-sm text-ink">{title}</DrawerTitle>
          {headerAction}
        </div>
        <DrawerDescription className="sr-only">{description}</DrawerDescription>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-8">{children}</div>

        <div className="px-5 pt-3 sheet-safe border-t border-line">{footer}</div>
      </DrawerContent>
    </Drawer>
  );
}
