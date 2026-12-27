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
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-45 ${
        enabled
          ? "border-[var(--brass)] bg-[var(--brass)]"
          : "border-[var(--line)] bg-[var(--panel-2)]"
      }`}
    >
      <span
        aria-hidden
        className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-all ${
          enabled ? "left-[1.15rem]" : "left-0.5"
        }`}
      />
    </button>
  );
}
