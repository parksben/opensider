package automation

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// DescribeJobSchedule returns the short Chinese schedule copy shown in Feishu
// task notifications. Common 5-field cron shapes are rendered in natural
// language; anything more complex falls back to the normalized cron text.
func DescribeJobSchedule(job CronJob) string {
	if job.ScheduleKind == ScheduleKindOnce {
		if job.RunAt <= 0 {
			return "仅一次"
		}
		return "仅一次 · " + time.UnixMilli(job.RunAt).In(time.Local).Format("2006-01-02 15:04")
	}
	raw := strings.TrimSpace(job.Cron)
	spec, err := ParseCron(raw)
	if err != nil {
		return raw
	}
	fields := strings.Fields(spec.Raw)
	if len(fields) != 5 {
		return raw
	}
	minuteField, hourField, dayField, monthField, weekdayField := fields[0], fields[1], fields[2], fields[3], fields[4]
	if minuteField == "*" && hourField == "*" && dayField == "*" && monthField == "*" && weekdayField == "*" {
		return "每分钟"
	}
	if n, ok := cronStep(minuteField); ok && hourField == "*" && dayField == "*" && monthField == "*" && weekdayField == "*" {
		if n == 1 {
			return "每分钟"
		}
		return fmt.Sprintf("每隔 %d 分钟", n)
	}
	if minuteField == "0" && hourField == "*" && dayField == "*" && monthField == "*" && weekdayField == "*" {
		return "每小时"
	}
	if minuteField == "0" {
		if n, ok := cronStep(hourField); ok && dayField == "*" && monthField == "*" && weekdayField == "*" {
			if n == 1 {
				return "每小时"
			}
			return fmt.Sprintf("每隔 %d 小时", n)
		}
	}
	minute, okMinute := cronInt(minuteField, 0, 59)
	hour, okHour := cronInt(hourField, 0, 23)
	if okMinute && okHour && monthField == "*" {
		hhmm := fmt.Sprintf("%02d:%02d", hour, minute)
		if dayField == "*" && weekdayField == "*" {
			return "每天 " + hhmm
		}
		if dayField == "*" && weekdayField != "*" {
			if days := describeWeekdays(spec.DOW); days != "" {
				return "每" + days + " " + hhmm
			}
		}
		if weekdayField == "*" && dayField != "*" {
			if days := describeMonthDays(spec.DOM); days != "" {
				return "每月 " + days + " " + hhmm
			}
		}
	}
	return raw
}

func cronStep(field string) (int, bool) {
	if !strings.HasPrefix(field, "*/") {
		return 0, false
	}
	return cronInt(strings.TrimPrefix(field, "*/"), 1, 59)
}

func cronInt(field string, min, max int) (int, bool) {
	value, err := strconv.Atoi(field)
	if err != nil || value < min || value > max {
		return 0, false
	}
	return value, true
}

func describeWeekdays(days []int) string {
	if len(days) == 0 {
		return ""
	}
	names := []string{"日", "一", "二", "三", "四", "五", "六"}
	labels := make([]string, 0, len(days))
	for _, day := range days {
		if day < 0 || day > 6 {
			return ""
		}
		labels = append(labels, "周"+names[day])
	}
	contiguous := true
	for index := 1; index < len(days); index++ {
		if days[index] != days[index-1]+1 {
			contiguous = false
			break
		}
	}
	if contiguous && len(labels) >= 3 {
		return labels[0] + "至" + labels[len(labels)-1]
	}
	return strings.Join(labels, "、")
}

func describeMonthDays(days []int) string {
	if len(days) == 0 {
		return ""
	}
	contiguous := true
	for index := 1; index < len(days); index++ {
		if days[index] != days[index-1]+1 {
			contiguous = false
			break
		}
	}
	if contiguous && len(days) >= 3 {
		return fmt.Sprintf("%d 至 %d 日", days[0], days[len(days)-1])
	}
	parts := make([]string, 0, len(days))
	for _, day := range days {
		parts = append(parts, strconv.Itoa(day))
	}
	return strings.Join(parts, "、") + " 日"
}
