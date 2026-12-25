package automation

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"strings"
	"time"
)

const maxScheduleEntries = 512

type dayCond struct {
	month   *int
	day     *int
	weekday *int // 0=Sunday .. 6=Saturday
}

func intPtr(v int) *int { return &v }

func intPtrs(values []int) []*int {
	out := make([]*int, 0, len(values))
	for _, v := range values {
		out = append(out, intPtr(v))
	}
	return out
}

func dayConditions(spec *CronSpec) []dayCond {
	var days []dayCond
	switch {
	case spec.domWild && spec.dowWild:
		days = []dayCond{{}}
	case !spec.domWild && spec.dowWild:
		for _, d := range spec.DOM {
			days = append(days, dayCond{day: intPtr(d)})
		}
	case spec.domWild && !spec.dowWild:
		for _, w := range spec.DOW {
			days = append(days, dayCond{weekday: intPtr(w)})
		}
	default:
		// Standard cron ORs day-of-month and day-of-week when both are restricted.
		for _, d := range spec.DOM {
			days = append(days, dayCond{day: intPtr(d)})
		}
		for _, w := range spec.DOW {
			days = append(days, dayCond{weekday: intPtr(w)})
		}
	}
	months := []*int{nil}
	if !spec.monthWild {
		months = intPtrs(spec.Months)
	}
	out := make([]dayCond, 0, len(days)*len(months))
	for _, m := range months {
		for _, d := range days {
			next := d
			next.month = m
			out = append(out, next)
		}
	}
	return out
}

func hourSlots(spec *CronSpec) []*int {
	if spec.hourWild {
		return []*int{nil}
	}
	return intPtrs(spec.Hours)
}

func minuteSlots(spec *CronSpec) []*int {
	if spec.minuteWild {
		return []*int{nil}
	}
	return intPtrs(spec.Minutes)
}

func xmlEscape(value string) string {
	var buf bytes.Buffer
	_ = xml.EscapeText(&buf, []byte(value))
	return buf.String()
}

// launchdPlist renders the LaunchAgent plist for one job.
func launchdPlist(job CronJob, binary string, logPath string) (string, error) {
	type entry struct {
		month, day, weekday, hour, minute *int
	}
	var entries []entry
	if job.ScheduleKind == ScheduleKindOnce {
		t := time.UnixMilli(job.RunAt).In(time.Local)
		entries = append(entries, entry{
			month: intPtr(int(t.Month())), day: intPtr(t.Day()),
			hour: intPtr(t.Hour()), minute: intPtr(t.Minute()),
		})
	} else {
		spec, err := ParseCron(job.Cron)
		if err != nil {
			return "", err
		}
		days := dayConditions(spec)
		hours := hourSlots(spec)
		minutes := minuteSlots(spec)
		if len(days)*len(hours)*len(minutes) > maxScheduleEntries {
			return "", fmt.Errorf("cron expression is too complex to register with launchd; simplify it")
		}
		for _, dc := range days {
			for _, h := range hours {
				for _, m := range minutes {
					entries = append(entries, entry{month: dc.month, day: dc.day, weekday: dc.weekday, hour: h, minute: m})
				}
			}
		}
	}
	if len(entries) == 0 {
		return "", fmt.Errorf("schedule has no runnable entries")
	}
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	b.WriteString(`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">` + "\n")
	b.WriteString("<plist version=\"1.0\">\n<dict>\n")
	fmt.Fprintf(&b, "  <key>Label</key>\n  <string>%s</string>\n", xmlEscape(automationLabel(job.ID)))
	b.WriteString("  <key>ProgramArguments</key>\n  <array>\n")
	for _, arg := range []string{binary, "automation", "run", job.ID} {
		fmt.Fprintf(&b, "    <string>%s</string>\n", xmlEscape(arg))
	}
	b.WriteString("  </array>\n")
	b.WriteString("  <key>StartCalendarInterval</key>\n  <array>\n")
	for _, e := range entries {
		b.WriteString("    <dict>\n")
		if e.month != nil {
			fmt.Fprintf(&b, "      <key>Month</key><integer>%d</integer>\n", *e.month)
		}
		if e.day != nil {
			fmt.Fprintf(&b, "      <key>Day</key><integer>%d</integer>\n", *e.day)
		}
		if e.weekday != nil {
			fmt.Fprintf(&b, "      <key>Weekday</key><integer>%d</integer>\n", *e.weekday)
		}
		if e.hour != nil {
			fmt.Fprintf(&b, "      <key>Hour</key><integer>%d</integer>\n", *e.hour)
		}
		if e.minute != nil {
			fmt.Fprintf(&b, "      <key>Minute</key><integer>%d</integer>\n", *e.minute)
		}
		b.WriteString("    </dict>\n")
	}
	b.WriteString("  </array>\n")
	fmt.Fprintf(&b, "  <key>StandardOutPath</key><string>%s</string>\n", xmlEscape(logPath))
	fmt.Fprintf(&b, "  <key>StandardErrorPath</key><string>%s</string>\n", xmlEscape(logPath))
	b.WriteString("  <key>RunAtLoad</key><false/>\n")
	b.WriteString("</dict>\n</plist>\n")
	return b.String(), nil
}

var weekdaySystemd = []string{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
var weekdayWindows = []string{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"}
var monthSystemd = []string{"", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"}
var monthWindows = []string{"", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"}

func systemdOnCalendar(job CronJob, now time.Time) ([]string, error) {
	if job.ScheduleKind == ScheduleKindOnce {
		t := time.UnixMilli(job.RunAt).In(time.Local)
		return []string{t.Format("2006-01-02 15:04:05")}, nil
	}
	spec, err := ParseCron(job.Cron)
	if err != nil {
		return nil, err
	}
	days := dayConditions(spec)
	hours := hourSlots(spec)
	minutes := minuteSlots(spec)
	var lines []string
	for _, dc := range days {
		datePart := "*-*-*"
		if dc.month != nil && dc.day != nil {
			datePart = fmt.Sprintf("*-%02d-%02d", *dc.month, *dc.day)
		} else if dc.month != nil && dc.day == nil {
			datePart = fmt.Sprintf("*-%02d-*", *dc.month)
		} else if dc.month == nil && dc.day != nil {
			datePart = fmt.Sprintf("*-*-%02d", *dc.day)
		}
		prefix := ""
		if dc.weekday != nil {
			prefix = weekdaySystemd[*dc.weekday] + " "
		}
		for _, h := range hours {
			for _, m := range minutes {
				hourText := "*"
				if h != nil {
					hourText = fmt.Sprintf("%02d", *h)
				}
				minuteText := "*"
				if m != nil {
					minuteText = fmt.Sprintf("%02d", *m)
				}
				lines = append(lines, fmt.Sprintf("%s%s %s:%s:00", prefix, datePart, hourText, minuteText))
				if len(lines) > maxScheduleEntries {
					return nil, fmt.Errorf("cron expression is too complex to register with systemd; simplify it")
				}
			}
		}
	}
	if len(lines) == 0 {
		return nil, fmt.Errorf("schedule has no runnable entries")
	}
	return lines, nil
}

func systemdUnits(job CronJob, binary string, now time.Time) (service string, timer string, err error) {
	base := fmt.Sprintf("opensider-automation-%s-%s", productName(), safeID(job.ID))
	quotedBinary := strings.ReplaceAll(binary, `"`, `\"`)
	service = fmt.Sprintf("[Unit]\nDescription=OpenSider scheduled task: %s\n\n[Service]\nType=oneshot\nExecStart=\"%s\" automation run %s\n",
		strings.ReplaceAll(job.Name, "\n", " "), quotedBinary, safeID(job.ID))
	lines, err := systemdOnCalendar(job, now)
	if err != nil {
		return "", "", err
	}
	var t strings.Builder
	fmt.Fprintf(&t, "[Unit]\nDescription=OpenSider scheduled timer: %s\n\n[Timer]\n", strings.ReplaceAll(job.Name, "\n", " "))
	for _, line := range lines {
		fmt.Fprintf(&t, "OnCalendar=%s\n", line)
	}
	t.WriteString("Persistent=true\nAccuracySec=1s\n")
	fmt.Fprintf(&t, "Unit=%s.service\n\n[Install]\nWantedBy=timers.target\n", base)
	return service, t.String(), nil
}

func windowsBoundary(t time.Time) string {
	return t.In(time.Local).Format("2006-01-02T15:04:05")
}

// windowsTaskXML renders a Task Scheduler 1.2 XML document.
func windowsTaskXML(job CronJob, binary string, currentUser string, now time.Time) (string, error) {
	var triggers strings.Builder
	if job.ScheduleKind == ScheduleKindOnce {
		t := time.UnixMilli(job.RunAt).In(time.Local)
		fmt.Fprintf(&triggers, "    <TimeTrigger>\n      <StartBoundary>%s</StartBoundary>\n      <Enabled>true</Enabled>\n    </TimeTrigger>\n", windowsBoundary(t))
	} else {
		spec, err := ParseCron(job.Cron)
		if err != nil {
			return "", err
		}
		rawFields := strings.Fields(spec.Raw)
		// Minute-interval expressions translate to a single repeating trigger on Windows.
		if spec.hourWild && spec.domWild && spec.monthWild && spec.dowWild && strings.HasPrefix(rawFields[0], "*/") && len(spec.Minutes) > 0 {
			step := 60
			if len(spec.Minutes) > 1 {
				step = spec.Minutes[1] - spec.Minutes[0]
			}
			if step > 0 && 60%step == 0 {
				next, ok := spec.Next(now)
				if !ok {
					return "", fmt.Errorf("could not compute the next run")
				}
				fmt.Fprintf(&triggers, "    <TimeTrigger>\n      <Repetition><Interval>PT%dM</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>\n      <StartBoundary>%s</StartBoundary>\n      <Enabled>true</Enabled>\n    </TimeTrigger>\n", step, windowsBoundary(next))
			}
		}
		if triggers.Len() == 0 {
			days := dayConditions(spec)
			hours := hourSlots(spec)
			minutes := minuteSlots(spec)
			// Wildcard hour/minute fields are expanded for Windows calendar triggers.
			if spec.hourWild {
				hours = intPtrs(spec.Hours)
			}
			if spec.minuteWild {
				minutes = intPtrs(spec.Minutes)
			}
			total := len(days) * len(hours) * len(minutes)
			if total > 128 {
				return "", fmt.Errorf("cron expression is too complex to register with Windows Task Scheduler; simplify it")
			}
			for _, dc := range days {
				for _, h := range hours {
					for _, m := range minutes {
						hh, mm := 0, 0
						if h != nil {
							hh = *h
						}
						if m != nil {
							mm = *m
						}
						boundary := time.Date(now.Year(), now.Month(), now.Day(), hh, mm, 0, 0, time.Local)
						if boundary.Before(now) {
							boundary = boundary.AddDate(0, 0, 1)
						}
						triggers.WriteString("    <CalendarTrigger>\n")
						fmt.Fprintf(&triggers, "      <StartBoundary>%s</StartBoundary>\n", windowsBoundary(boundary))
						triggers.WriteString("      <Enabled>true</Enabled>\n")
						switch {
						case dc.weekday != nil:
							fmt.Fprintf(&triggers, "      <ScheduleByWeek><DaysOfWeek><%s/></DaysOfWeek><WeeksInterval>1</WeeksInterval></ScheduleByWeek>\n", weekdayWindows[*dc.weekday])
						case dc.day != nil:
							triggers.WriteString("      <ScheduleByMonth><DaysOfMonth>")
							fmt.Fprintf(&triggers, "<Day>%d</Day>", *dc.day)
							triggers.WriteString("</DaysOfMonth><Months>")
							if dc.month != nil {
								fmt.Fprintf(&triggers, "<%s/>", monthWindows[*dc.month])
							} else {
								for mo := 1; mo <= 12; mo++ {
									fmt.Fprintf(&triggers, "<%s/>", monthWindows[mo])
								}
							}
							triggers.WriteString("</Months></ScheduleByMonth>\n")
						default:
							triggers.WriteString("      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>\n")
							if dc.month != nil {
								// Monthly filter with any day is expressed as a monthly schedule on day 1..31.
								triggers.Reset()
								return "", fmt.Errorf("monthly wildcard-day cron is not supported on Windows; use a monthly day preset")
							}
						}
						triggers.WriteString("    </CalendarTrigger>\n")
					}
				}
			}
		}
		if triggers.Len() == 0 {
			return "", fmt.Errorf("schedule has no runnable entries")
		}
	}
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-16"?>` + "\n")
	b.WriteString(`<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">` + "\n")
	b.WriteString("  <RegistrationInfo>\n")
	fmt.Fprintf(&b, "    <Description>OpenSider scheduled task: %s</Description>\n", xmlEscape(job.Name))
	b.WriteString("  </RegistrationInfo>\n")
	b.WriteString("  <Triggers>\n")
	b.WriteString(triggers.String())
	b.WriteString("  </Triggers>\n")
	b.WriteString("  <Principals>\n    <Principal id=\"Author\">\n")
	if currentUser != "" {
		fmt.Fprintf(&b, "      <UserId>%s</UserId>\n", xmlEscape(currentUser))
	}
	b.WriteString("      <LogonType>InteractiveToken</LogonType>\n      <RunLevel>LeastPrivilege</RunLevel>\n    </Principal>\n  </Principals>\n")
	b.WriteString("  <Settings>\n    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>\n    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>\n    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>\n    <StartWhenAvailable>true</StartWhenAvailable>\n    <Enabled>true</Enabled>\n    <Hidden>false</Hidden>\n    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>\n  </Settings>\n")
	b.WriteString("  <Actions Context=\"Author\">\n    <Exec>\n")
	fmt.Fprintf(&b, "      <Command>%s</Command>\n", xmlEscape(binary))
	fmt.Fprintf(&b, "      <Arguments>automation run %s</Arguments>\n", xmlEscape(job.ID))
	b.WriteString("    </Exec>\n  </Actions>\n</Task>\n")
	return b.String(), nil
}
