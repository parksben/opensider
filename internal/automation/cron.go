package automation

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// CronSpec is a parsed 5-field cron expression (minute hour day-of-month month day-of-week).
type CronSpec struct {
	Raw     string
	Minutes []int
	Hours   []int
	DOM     []int
	Months  []int
	DOW     []int

	minuteWild bool
	hourWild   bool
	domWild    bool
	monthWild  bool
	dowWild    bool
}

func (c *CronSpec) hasMinute(v int) bool { return containsInt(c.Minutes, v) }
func (c *CronSpec) hasHour(v int) bool   { return containsInt(c.Hours, v) }

func containsInt(list []int, value int) bool {
	idx := sort.SearchInts(list, value)
	return idx < len(list) && list[idx] == value
}

// ParseCron validates and expands a 5-field cron expression.
func ParseCron(expr string) (*CronSpec, error) {
	fields := strings.Fields(strings.TrimSpace(expr))
	if len(fields) != 5 {
		return nil, fmt.Errorf("cron expression must have 5 fields (minute hour day month weekday)")
	}
	minutes, _, err := parseCronField(fields[0], 0, 59, nil)
	if err != nil {
		return nil, fmt.Errorf("minute: %w", err)
	}
	hours, _, err := parseCronField(fields[1], 0, 23, nil)
	if err != nil {
		return nil, fmt.Errorf("hour: %w", err)
	}
	dom, _, err := parseCronField(fields[2], 1, 31, nil)
	if err != nil {
		return nil, fmt.Errorf("day of month: %w", err)
	}
	months, _, err := parseCronField(fields[3], 1, 12, monthNames)
	if err != nil {
		return nil, fmt.Errorf("month: %w", err)
	}
	dow, _, err := parseCronField(fields[4], 0, 7, weekdayNames)
	if err != nil {
		return nil, fmt.Errorf("day of week: %w", err)
	}
	normalizedDOW := make([]int, 0, len(dow))
	for _, d := range dow {
		if d == 7 {
			d = 0
		}
		if !containsInt(normalizedDOW, d) {
			normalizedDOW = append(normalizedDOW, d)
		}
	}
	sort.Ints(normalizedDOW)
	return &CronSpec{
		Raw:        strings.Join(fields, " "),
		Minutes:    minutes,
		Hours:      hours,
		DOM:        dom,
		Months:     months,
		DOW:        normalizedDOW,
		minuteWild: fields[0] == "*",
		hourWild:   fields[1] == "*",
		domWild:    fields[2] == "*",
		monthWild:  fields[3] == "*",
		dowWild:    fields[4] == "*",
	}, nil
}

var monthNames = map[string]int{
	"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
	"jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}

var weekdayNames = map[string]int{
	"sun": 0, "mon": 1, "tue": 2, "wed": 3, "thu": 4, "fri": 5, "sat": 6,
}

func parseCronField(field string, min, max int, names map[string]int) ([]int, bool, error) {
	if field == "" {
		return nil, false, fmt.Errorf("empty field")
	}
	wild := field == "*"
	seen := map[int]bool{}
	for _, part := range strings.Split(field, ",") {
		if part == "" {
			return nil, false, fmt.Errorf("empty list item")
		}
		step := 1
		base := part
		hasStep := false
		if slash := strings.Index(part, "/"); slash >= 0 {
			base = part[:slash]
			hasStep = true
			rawStep := part[slash+1:]
			value, err := strconv.Atoi(rawStep)
			if err != nil || value <= 0 {
				return nil, false, fmt.Errorf("invalid step %q", rawStep)
			}
			step = value
		}
		start, end := min, max
		switch {
		case base == "*":
			// full range
		case strings.Contains(base, "-"):
			bounds := strings.SplitN(base, "-", 2)
			a, errA := parseCronAtom(bounds[0], names)
			b, errB := parseCronAtom(bounds[1], names)
			if errA != nil || errB != nil || a < min || b > max || a > b {
				return nil, false, fmt.Errorf("invalid range %q", base)
			}
			start, end = a, b
		default:
			value, err := parseCronAtom(base, names)
			if err != nil || value < min || value > max {
				return nil, false, fmt.Errorf("invalid value %q", base)
			}
			start = value
			if hasStep {
				end = max
			} else {
				end = value
			}
		}
		for v := start; v <= end; v += step {
			seen[v] = true
		}
	}
	if len(seen) == 0 {
		return nil, wild, fmt.Errorf("field matches nothing")
	}
	out := make([]int, 0, len(seen))
	for v := range seen {
		out = append(out, v)
	}
	sort.Ints(out)
	return out, wild, nil
}

func parseCronAtom(raw string, names map[string]int) (int, error) {
	lower := strings.ToLower(strings.TrimSpace(raw))
	if names != nil {
		if value, ok := names[lower]; ok {
			return value, nil
		}
	}
	value, err := strconv.Atoi(lower)
	if err != nil {
		return 0, fmt.Errorf("invalid atom %q", raw)
	}
	return value, nil
}

func (c *CronSpec) dayMatches(t time.Time) bool {
	dom := containsInt(c.DOM, t.Day())
	dow := containsInt(c.DOW, int(t.Weekday()))
	switch {
	case c.domWild && c.dowWild:
		return true
	case c.domWild:
		return dow
	case c.dowWild:
		return dom
	default:
		return dom || dow
	}
}

// Next returns the first matching local time strictly after from.
func (c *CronSpec) Next(from time.Time) (time.Time, bool) {
	t := from.In(time.Local).Truncate(time.Minute).Add(time.Minute)
	end := t.AddDate(5, 0, 0)
	for !t.After(end) {
		if !containsInt(c.Months, int(t.Month())) {
			t = time.Date(t.Year(), t.Month()+1, 1, 0, 0, 0, 0, time.Local)
			continue
		}
		if !c.dayMatches(t) {
			t = time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, time.Local)
			continue
		}
		if !c.hasHour(t.Hour()) {
			t = time.Date(t.Year(), t.Month(), t.Day(), t.Hour()+1, 0, 0, 0, time.Local)
			continue
		}
		if !c.hasMinute(t.Minute()) {
			t = t.Add(time.Minute)
			continue
		}
		return t, true
	}
	return time.Time{}, false
}

// ParseOnceAt parses a one-time schedule in local time or RFC3339 and returns unix milliseconds.
func ParseOnceAt(raw string) (int64, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return 0, fmt.Errorf("empty one-time schedule")
	}
	if ms, err := strconv.ParseInt(value, 10, 64); err == nil {
		if ms > 1e12 {
			return ms, nil
		}
		if ms > 0 {
			return ms * 1000, nil
		}
	}
	if t, err := time.Parse(time.RFC3339, value); err == nil {
		return t.UnixMilli(), nil
	}
	for _, layout := range []string{
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02T15:04:05",
		"2006-01-02T15:04",
		"2006/01/02 15:04",
	} {
		if t, err := time.ParseInLocation(layout, value, time.Local); err == nil {
			return t.UnixMilli(), nil
		}
	}
	return 0, fmt.Errorf("invalid one-time time %q (use YYYY-MM-DD HH:mm)", raw)
}

// NextRun returns the next scheduled run timestamp in unix milliseconds.
func NextRun(job CronJob, from time.Time) (int64, bool) {
	if job.ScheduleKind == ScheduleKindOnce {
		if job.RunAt > 0 && job.RunAt > from.UnixMilli() {
			return job.RunAt, true
		}
		return 0, false
	}
	spec, err := ParseCron(job.Cron)
	if err != nil {
		return 0, false
	}
	next, ok := spec.Next(from)
	if !ok {
		return 0, false
	}
	return next.UnixMilli(), true
}
