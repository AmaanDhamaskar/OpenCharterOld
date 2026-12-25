"use client";

import { ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Button, Input } from "./controls";
import { Dialog } from "./overlays";

export type ComboboxOption = {
  value: string;
  label: string;
  keywords?: string;
};

export function Combobox({
  label,
  options,
  value,
  onValueChange,
  name,
  placeholder,
  disabled,
  searchOnly = false,
}: {
  label: string;
  options: readonly ComboboxOption[];
  value?: string;
  onValueChange: (value: string) => void;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  searchOnly?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeValue, setActiveValue] = useState<string>();
  const committedLabel =
    options.find((option) => option.value === value)?.label ?? "";
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matches = options.filter(({ label, keywords }) =>
    `${label} ${keywords ?? ""}`.toLocaleLowerCase().includes(normalizedQuery),
  );
  const activeIndex = matches.findIndex(
    (option) => option.value === activeValue,
  );
  const inputValue = open || searchOnly ? query : committedLabel;
  const displayed = open && !disabled;

  function close() {
    setOpen(false);
    if (!searchOnly) setQuery("");
    setActiveValue(undefined);
  }

  function select(option: ComboboxOption) {
    close();
    onValueChange(option.value);
  }

  function moveTo(index: number) {
    const option = matches[index];
    setOpen(true);
    setActiveValue(option?.value);
    if (option)
      requestAnimationFrame(() =>
        document
          .getElementById(`${id}-${index}`)
          ?.scrollIntoView({ block: "nearest" }),
      );
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!matches.length) {
        moveTo(-1);
        return;
      }
      const nextIndex =
        event.key === "ArrowDown"
          ? (activeIndex + 1) % matches.length
          : activeIndex <= 0
            ? matches.length - 1
            : activeIndex - 1;
      moveTo(nextIndex);
    } else if (event.key === "Enter" && displayed) {
      event.preventDefault();
      if (activeIndex >= 0) select(matches[activeIndex]);
    } else if (event.key === "Escape" && displayed && !searchOnly) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return (
    <div
      className="oc-combobox"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      {name && (
        <input
          type="hidden"
          name={name}
          value={value ?? ""}
          disabled={disabled}
        />
      )}
      <Input
        ref={input}
        role="combobox"
        autoComplete="off"
        aria-label={label}
        aria-expanded={displayed}
        data-oc-escape-popup={displayed && !searchOnly ? "" : undefined}
        aria-controls={displayed ? id : undefined}
        aria-autocomplete="list"
        aria-activedescendant={
          displayed && activeIndex >= 0 ? `${id}-${activeIndex}` : undefined
        }
        placeholder={placeholder}
        value={inputValue}
        disabled={disabled}
        onFocus={() => {
          if (searchOnly) setOpen(true);
        }}
        onChange={(event) => {
          setOpen(true);
          setQuery(event.target.value);
          setActiveValue(undefined);
        }}
        onKeyDown={onKeyDown}
      />
      {!searchOnly && (
        <Button
          variant="quiet"
          className="oc-combobox-toggle"
          aria-label={
            displayed ? `Hide ${label} options` : `Show ${label} options`
          }
          tabIndex={-1}
          disabled={disabled}
          onClick={() => {
            if (displayed) close();
            else setOpen(true);
            input.current?.focus();
          }}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      )}
      {displayed && (
        <div
          className={
            searchOnly ? "oc-command-options" : "oc-popover oc-combobox-options"
          }
        >
          <ul id={id} role="listbox" aria-label={label}>
            {matches.map((option, index) => (
              <li
                key={option.value}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                className="oc-option"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(option)}
              >
                {option.label}
              </li>
            ))}
          </ul>
          {matches.length === 0 && (
            <p role="status" className="oc-no-options">
              No results
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export type Command = {
  id: string;
  label: string;
  keywords?: string;
  onSelect: () => void;
  selectAfterClose?: boolean;
};

export function CommandPalette({ commands }: { commands: readonly Command[] }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<HTMLElement>(null);
  const deferredCommand = useRef<Command>(null);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      if (!open && document.querySelector("[data-oc-modal]")) return;
      event.preventDefault();
      if (!open)
        restoreFocus.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
      setOpen(!open);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <Dialog
      title="Command palette"
      description="Search for a page or action."
      open={open}
      onOpenChange={setOpen}
      onOpenAutoFocus={(event) => {
        const search =
          event.currentTarget instanceof HTMLElement
            ? event.currentTarget.querySelector<HTMLInputElement>("input")
            : null;
        if (search) {
          event.preventDefault();
          search.focus();
        }
      }}
      onCloseAutoFocus={(event) => {
        const previous = restoreFocus.current;
        const destination = previous?.isConnected ? previous : trigger.current;
        if (destination) {
          event.preventDefault();
          destination.focus();
        }
        restoreFocus.current = null;
        const command = deferredCommand.current;
        deferredCommand.current = null;
        command?.onSelect();
      }}
      trigger={
        <Button ref={trigger} aria-keyshortcuts="Control+K Meta+K">
          <Search aria-hidden="true" />
          Commands <kbd>⌘ K / Ctrl K</kbd>
        </Button>
      }
    >
      <Combobox
        label="Search commands"
        searchOnly
        options={commands.map(({ id, label, keywords }) => ({
          value: id,
          label,
          keywords,
        }))}
        onValueChange={(id) => {
          setOpen(false);
          const command = commands.find((command) => command.id === id);
          if (command?.selectAfterClose) deferredCommand.current = command;
          else command?.onSelect();
        }}
      />
    </Dialog>
  );
}
