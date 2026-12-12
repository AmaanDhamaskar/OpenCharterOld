"use client";

import { Check, ChevronDown, Minus } from "lucide-react";
import {
  Checkbox as CheckboxPrimitive,
  RadioGroup,
  Select as SelectPrimitive,
  Switch as SwitchPrimitive,
  Tabs as TabsPrimitive,
} from "radix-ui";
import type { ComponentProps, ReactNode } from "react";

export function Button({
  type = "button",
  variant = "secondary",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: "primary" | "secondary" | "quiet" }) {
  return (
    <button
      type={type}
      data-variant={variant}
      className={["oc-button", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export function IconButton({
  label,
  icon,
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "aria-label"> & {
  label: string;
  icon: ReactNode;
}) {
  return (
    <Button variant="quiet" {...props} aria-label={label} data-icon-button>
      <span aria-hidden="true">{icon}</span>
    </Button>
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={["oc-field", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={["oc-field", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}

export function DatePicker(props: Omit<ComponentProps<typeof Input>, "type">) {
  return <Input {...props} type="date" />;
}

type Choice = { value: string; label: string; disabled?: boolean };
type Label = { label: string; id?: string };

export function Select({
  label,
  id,
  items,
  placeholder,
  ...props
}: ComponentProps<typeof SelectPrimitive.Root> &
  Label & {
    items: readonly Choice[];
    placeholder?: string;
  }) {
  return (
    <SelectPrimitive.Root {...props}>
      <SelectPrimitive.Trigger
        className="oc-field oc-select"
        aria-label={label}
        id={id}
      >
        <SelectPrimitive.Value
          placeholder={placeholder ?? "Select an option"}
        />
        <SelectPrimitive.Icon asChild>
          <ChevronDown aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          className="oc-popover"
          position="popper"
          sideOffset={4}
        >
          <SelectPrimitive.Viewport>
            {items.map((item) => (
              <SelectPrimitive.Item
                className="oc-option"
                key={item.value}
                value={item.value}
                disabled={item.disabled}
              >
                <SelectPrimitive.ItemText>
                  {item.label}
                </SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Check aria-hidden="true" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export function Checkbox({
  children,
  ...props
}: Omit<ComponentProps<typeof CheckboxPrimitive.Root>, "asChild">) {
  return (
    <CheckboxPrimitive.Root className="oc-choice" {...props}>
      <CheckboxPrimitive.Indicator>
        <Check aria-hidden="true" className="oc-check-icon" />
        <Minus aria-hidden="true" className="oc-mixed-icon" />
      </CheckboxPrimitive.Indicator>
      {children}
    </CheckboxPrimitive.Root>
  );
}

export function Switch(
  props: Omit<
    ComponentProps<typeof SwitchPrimitive.Root>,
    "asChild" | "children"
  >,
) {
  return (
    <SwitchPrimitive.Root className="oc-switch" {...props}>
      <SwitchPrimitive.Thumb />
    </SwitchPrimitive.Root>
  );
}

type GroupProps = Omit<
  ComponentProps<typeof RadioGroup.Root>,
  "asChild" | "children"
> & {
  label: string;
  items: readonly Choice[];
};
function ChoiceGroup({
  label,
  items,
  segmented,
  ...props
}: GroupProps & { segmented: boolean }) {
  return (
    <RadioGroup.Root
      className={segmented ? "oc-segments" : "oc-radios"}
      aria-label={label}
      {...props}
    >
      {items.map((item) => (
        <RadioGroup.Item
          key={item.value}
          value={item.value}
          disabled={item.disabled}
          className={segmented ? "oc-button oc-segment" : "oc-radio"}
        >
          {segmented ? null : (
            <span className="oc-choice">
              <RadioGroup.Indicator />
            </span>
          )}
          {item.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

export function Radio(props: GroupProps) {
  return <ChoiceGroup {...props} segmented={false} />;
}

export function SegmentedControl(props: GroupProps) {
  return <ChoiceGroup orientation="horizontal" {...props} segmented />;
}

export function Tabs({
  label,
  items,
  ...props
}: Omit<ComponentProps<typeof TabsPrimitive.Root>, "asChild" | "children"> & {
  label: string;
  items: readonly (Choice & { content: ReactNode })[];
}) {
  return (
    <TabsPrimitive.Root {...props}>
      <TabsPrimitive.List className="oc-tabs" aria-label={label}>
        {items.map((item) => (
          <TabsPrimitive.Trigger
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            className="oc-button oc-tab"
          >
            {item.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {items.map((item) => (
        <TabsPrimitive.Content
          key={item.value}
          value={item.value}
          className="oc-tab-panel"
        >
          {item.content}
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}
