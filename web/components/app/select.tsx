"use client";

// The app's own dropdown (walk W07): replaces the browser's native <select>.
// Built on Radix DropdownMenu (keyboard: Enter/Space/Arrow keys open, arrows move,
// typing jumps, Escape closes). Works controlled (value + onChange) or uncontrolled
// (defaultValue). With `name` it renders an input so a <form> reads it through FormData;
// with `required` that input takes part in the form's validation.
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";

export type SelectOption = { value: string; label: React.ReactNode; hint?: React.ReactNode; disabled?: boolean };

export function Select({
  value,
  defaultValue,
  onChange,
  options,
  label,
  name,
  required,
  disabled,
  placeholder = "Choose",
  variant = "pill",
  className,
  id,
  form,
  align = "start",
}: {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: SelectOption[];
  /** Accessible name of the control (read with the chosen option). */
  label?: string;
  /** Form field name: the value is sent with the form. */
  name?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** "pill" for filters and toolbars, "field" inside forms. */
  variant?: "pill" | "field";
  className?: string;
  id?: string;
  form?: string;
  align?: "start" | "center" | "end";
}) {
  // Like a native select: "" keeps the placeholder; an unknown or missing default picks the first option.
  const [own, setOwn] = useState(() =>
    defaultValue === "" || options.some((o) => o.value === defaultValue) ? defaultValue! : (options.find((o) => !o.disabled)?.value ?? ""),
  );
  const [open, setOpen] = useState(false);
  // A click that didn't start on the trigger came from its <label>: open, like a native select.
  const pressed = useRef(false);
  const current = value ?? own;
  const chosen = options.find((o) => o.value === current);
  const choose = (next: string) => {
    if (value === undefined) setOwn(next);
    if (next !== current) onChange?.(next);
  };
  const text = chosen ? chosen.label : placeholder;
  return (
    <span className={"y-select " + (variant === "field" ? "y-select-field" : "y-select-pill") + (className ? " " + className : "")}>
      <Menu.Root open={open} onOpenChange={setOpen}>
        <Menu.Trigger
          id={id}
          onPointerDown={() => (pressed.current = true)}
          onClick={() => {
            if (!pressed.current) setOpen(true);
            pressed.current = false;
          }}
          disabled={disabled}
          className="y-select-trigger"
          aria-label={label ? label + ": " + (typeof text === "string" ? text : current) : undefined}
          data-empty={chosen ? undefined : ""}
        >
          <span className="y-select-value">{text}</span>
          <ChevronDown size={15} aria-hidden />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className="float-menu y-select-menu" align={align} sideOffset={6} collisionPadding={10} loop>
            <Menu.RadioGroup value={current} onValueChange={choose}>
              {options.map((o) => (
                <Menu.RadioItem key={o.value} value={o.value} disabled={o.disabled} className="y-select-item">
                  <span>
                    {o.label}
                    {o.hint && <small>{o.hint}</small>}
                  </span>
                  <Menu.ItemIndicator className="y-select-check">
                    <Check size={16} aria-hidden />
                  </Menu.ItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {name !== undefined &&
        (required ? (
          <input
            className="y-select-input"
            name={name}
            form={form}
            value={current}
            required
            disabled={disabled}
            tabIndex={-1}
            aria-hidden
            onChange={() => {}}
          />
        ) : (
          <input type="hidden" name={name} form={form} value={current} disabled={disabled} />
        ))}
    </span>
  );
}
