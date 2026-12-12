"use client";

import { X } from "lucide-react";
import {
  AlertDialog,
  Dialog as DialogPrimitive,
  DropdownMenu,
  Popover as PopoverPrimitive,
  Toast as ToastPrimitive,
  Tooltip as TooltipPrimitive,
} from "radix-ui";
import { useRef, useState } from "react";
import type { ComponentProps, FormEvent, ReactElement, ReactNode } from "react";
import { Button, IconButton, Textarea } from "./controls";

type WindowProps = Omit<
  ComponentProps<typeof DialogPrimitive.Root>,
  "children" | "modal"
> & {
  title: string;
  description: string;
  trigger?: ReactElement;
  children: ReactNode;
  onCloseAutoFocus?: ComponentProps<
    typeof DialogPrimitive.Content
  >["onCloseAutoFocus"];
  onOpenAutoFocus?: ComponentProps<
    typeof DialogPrimitive.Content
  >["onOpenAutoFocus"];
};

function Window({
  title,
  description,
  children,
  trigger,
  sheet,
  onCloseAutoFocus,
  onOpenAutoFocus,
  ...props
}: WindowProps & { sheet?: boolean }) {
  return (
    <DialogPrimitive.Root {...props}>
      {trigger && (
        <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
      )}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="oc-scrim" />
        <DialogPrimitive.Content
          data-oc-modal
          className={sheet ? "oc-dialog oc-sheet" : "oc-dialog"}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            // Radix sees Escape in capture, before the popup's input does.
            if (
              event.target instanceof Element &&
              event.target.matches("[data-oc-escape-popup]")
            ) {
              event.preventDefault();
            }
          }}
        >
          <header className="oc-dialog-header">
            <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <IconButton label="Close" icon={<X />} />
            </DialogPrimitive.Close>
          </header>
          <DialogPrimitive.Description>
            {description}
          </DialogPrimitive.Description>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Dialog(props: WindowProps) {
  return <Window {...props} />;
}

export function Sheet(props: WindowProps) {
  return <Window {...props} sheet />;
}

type ConfirmationProps =
  | {
      trigger: ReactElement;
      title: string;
      effect: string;
      action: string;
      onConfirm: () => Promise<void> | void;
    }
  | {
      trigger: ReactElement;
      title: string;
      effect: string;
      action: string;
      reasonLabel: string;
      onConfirm: (reason: string) => Promise<void> | void;
    };

export function ConfirmationDialog(props: ConfirmationProps) {
  const submitButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reason, setReason] = useState("");
  const needsReason = "reasonLabel" in props;
  const ready = !pending && (!needsReason || reason.trim().length > 0);

  function changeOpen(next: boolean) {
    if (pending) return;
    setOpen(next);
    setReason("");
    setFailed(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    setPending(true);
    setFailed(false);
    try {
      if ("reasonLabel" in props) await props.onConfirm(reason.trim());
      else await props.onConfirm();
      setOpen(false);
      setReason("");
    } catch {
      setFailed(true);
      requestAnimationFrame(() => submitButton.current?.focus());
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog.Root open={open} onOpenChange={changeOpen}>
      <AlertDialog.Trigger asChild>{props.trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="oc-scrim" />
        <AlertDialog.Content
          data-oc-modal
          className="oc-dialog"
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <AlertDialog.Title>{props.title}</AlertDialog.Title>
          <AlertDialog.Description>{props.effect}</AlertDialog.Description>
          {pending && <p role="status">Waiting for the server.</p>}
          <form onSubmit={submit} aria-busy={pending}>
            {needsReason && (
              <label className="oc-field-label">
                {props.reasonLabel}
                <Textarea
                  required
                  value={reason}
                  readOnly={pending}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
            )}
            {failed && <p role="alert">The action failed. Try again.</p>}
            <div className="oc-actions">
              <AlertDialog.Cancel asChild>
                <Button aria-disabled={pending || undefined}>Cancel</Button>
              </AlertDialog.Cancel>
              <Button
                ref={submitButton}
                type="submit"
                variant="primary"
                disabled={!pending && !ready}
                aria-disabled={pending || undefined}
              >
                {props.action}
              </Button>
            </div>
          </form>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function Popover({
  trigger,
  children,
  label,
}: {
  trigger: ReactElement;
  children: ReactNode;
  label: string;
}) {
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          aria-label={label}
          className="oc-popover"
          sideOffset={4}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function Menu({
  trigger,
  items,
}: {
  trigger: ReactElement;
  items: readonly {
    id: string;
    label: string;
    shortcut?: string;
    disabled?: boolean;
    onSelect: () => void;
  }[];
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="oc-popover"
          align="start"
          sideOffset={4}
        >
          {items.map(({ id, label, shortcut, ...item }) => (
            <DropdownMenu.Item key={id} className="oc-option" {...item}>
              {label}
              {shortcut && <kbd>{shortcut}</kbd>}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export const TooltipProvider = TooltipPrimitive.Provider;
export function Tooltip({
  trigger,
  label,
  shortcut,
}: {
  trigger: ReactElement;
  label: string;
  shortcut?: string;
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{trigger}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content className="oc-tooltip" sideOffset={4}>
          {label}
          {shortcut && (
            <>
              {" "}
              <kbd>{shortcut}</kbd>
            </>
          )}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function ToastProvider({
  children,
  ...props
}: ComponentProps<typeof ToastPrimitive.Provider>) {
  return (
    <ToastPrimitive.Provider {...props}>
      {children}
      <ToastPrimitive.Viewport className="oc-toast-viewport" />
    </ToastPrimitive.Provider>
  );
}

export function Toast({
  title,
  description,
  ...props
}: Omit<ComponentProps<typeof ToastPrimitive.Root>, "children" | "title"> & {
  title: string;
  description?: string;
}) {
  return (
    <ToastPrimitive.Root className="oc-toast" {...props}>
      <ToastPrimitive.Title>{title}</ToastPrimitive.Title>
      {description && (
        <ToastPrimitive.Description>{description}</ToastPrimitive.Description>
      )}
      <ToastPrimitive.Close asChild>
        <IconButton label="Dismiss notification" icon={<X />} />
      </ToastPrimitive.Close>
    </ToastPrimitive.Root>
  );
}
