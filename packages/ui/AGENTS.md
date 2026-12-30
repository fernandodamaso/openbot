# Shared UI guidance

- Express platform differences via typed slots or adapters, never environment checks. Do not add a `t` prop on UI components; read translations with `useText()`.
- Agent messages keep their bubble (never plain text on canvas).
- Provider sign-in keeps automatic connect primary, with `ProviderPicker` and `ProviderCodeLoginDialog` code/paste in row actions and stall fallback.
- `UiBlockCard` choices use plain copy ("Skip", "Deny", "Not now") and adapt columns cleanly on narrow widths.
