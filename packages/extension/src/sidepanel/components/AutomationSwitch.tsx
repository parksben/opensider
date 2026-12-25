export function AutomationSwitch({
  enabled,
  label,
  onChange,
}: {
  enabled: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!enabled);
      }}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklab,var(--brass)_45%,transparent)] ${
        enabled
          ? "border-[color-mix(in_oklab,var(--brass)_55%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_35%,var(--panel))]"
          : "border-[var(--line)] bg-[var(--panel-2)]"
      }`}
    >
      <span
        aria-hidden
        className={`absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-[var(--text)] shadow-sm transition-transform ${
          enabled ? "translate-x-4" : "translate-x-0"
        }`}
      />
    </button>
  );
}
