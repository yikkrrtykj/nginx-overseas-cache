// Adapted from shadcn/ui new-york-v4 Dialog and Sheet at
// a3ba5d44947e53034ac124f728e20b3b5b20e53f (MIT).
import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Button } from "./primitives";

interface OverlayProps {
  mode: "sheet" | "modal";
  title: string;
  description: string;
  dismiss: () => void;
  restore: () => void;
  confirm?: () => void;
  children: ReactNode;
}
export function Overlay({ mode, title, description, dismiss, restore, confirm, children }: OverlayProps) {
  return <DialogPrimitive.Root open onOpenChange={open => { if (!open) dismiss(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-slot="dialog-overlay" className="overlay" />
      <DialogPrimitive.Content data-slot="dialog-content" className={"radix-dialog " + mode}
        onPointerDownOutside={event => event.preventDefault()}
        onOpenAutoFocus={event => {
          event.preventDefault();
          document.querySelector<HTMLElement>(".radix-dialog [data-initial-focus]")?.focus();
        }}
        onCloseAutoFocus={event => { event.preventDefault(); restore(); }}>
        <div className="modal-head" data-slot="dialog-header">
          <div><DialogPrimitive.Title asChild><h2>{title}</h2></DialogPrimitive.Title>
            <DialogPrimitive.Description>{description}</DialogPrimitive.Description></div>
          <DialogPrimitive.Close asChild>
            <Button type="button" variant="outline" aria-label="关闭对话框">
              <svg className="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </Button>
          </DialogPrimitive.Close>
        </div>
        {children}
        <div className="form-actions" data-slot="dialog-footer">
          <DialogPrimitive.Close asChild><Button type="button" variant="outline" data-initial-focus>{confirm ? "取消" : "关闭"}</Button></DialogPrimitive.Close>
          {confirm && <Button type="button" onClick={confirm}>确认模拟</Button>}
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}

