import { enUS, zhCN } from "date-fns/locale";
import DatePicker, { registerLocale } from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import "../datepicker.css";
import { automationText } from "../automation-copy";
import type { Locale } from "../i18n";

registerLocale("en", enUS);
registerLocale("zh", zhCN);

const inputCls =
  "h-8 w-full rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] outline-none transition-colors focus:border-[var(--brass)] disabled:opacity-50";

export function DateTimePicker({
  value,
  onChange,
  locale,
}: {
  /** Local timestamp in milliseconds; 0/undefined means no selection yet. */
  value: number | undefined;
  onChange: (ms: number) => void;
  locale: Locale;
}) {
  const text = automationText(locale);
  const selected = value && value > 0 ? new Date(value) : null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return (
    <div className="cs-datepicker w-full min-w-0">
      <DatePicker
        selected={selected}
        onChange={(date: Date | null) => onChange(date ? date.getTime() : 0)}
        showTimeSelect
        timeFormat="HH:mm"
        timeIntervals={1}
        timeCaption={text.time}
        timeInputLabel={text.selectTime}
        dateFormat="yyyy-MM-dd HH:mm"
        locale={locale === "zh" ? "zh" : "en"}
        minDate={today}
        filterTime={(date) => date.getTime() > Date.now()}
        placeholderText={text.dateTimePlaceholder}
        previousMonthAriaLabel={text.previousMonth}
        previousMonthButtonLabel={text.previousMonth}
        nextMonthAriaLabel={text.nextMonth}
        nextMonthButtonLabel={text.nextMonth}
        ariaLabelClose={text.close}
        portalId="opensider-datepicker-portal"
        showPopperArrow={false}
        wrapperClassName="w-full"
        className={inputCls}
        autoComplete="off"
      />
    </div>
  );
}
