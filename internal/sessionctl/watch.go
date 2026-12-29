package sessionctl

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
)

const (
	watchInterval     = 120 * time.Millisecond
	commandStaleAfter = 2 * time.Minute
	resultStaleAfter  = 10 * time.Minute
	cleanupEvery      = 30 * time.Second
)

func Watch(ctx context.Context, onCommand func(Command)) error {
	for _, root := range paths.SessionControlRoots() {
		if err := ensureDirsAt(root); err != nil {
			return err
		}
	}
	go func() {
		ticker := time.NewTicker(watchInterval)
		defer ticker.Stop()
		lastCleanup := time.Time{}
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				scanCommands(onCommand)
				if now.Sub(lastCleanup) >= cleanupEvery {
					lastCleanup = now
					cleanupStale(now)
				}
			}
		}
	}()
	return nil
}

// WatchAt watches a specific session-control root (used by the connector daemon,
// whose Agent children receive OPENSIDER_SESSION_CONTROL_DIR pointing at it).
func WatchAt(ctx context.Context, root string, onCommand func(Command)) error {
	root = strings.TrimSpace(root)
	if root == "" {
		return errors.New("session control root is required")
	}
	if err := ensureDirsAt(root); err != nil {
		return err
	}
	go func() {
		ticker := time.NewTicker(watchInterval)
		defer ticker.Stop()
		lastCleanup := time.Time{}
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				scanCommandsAt(root, onCommand)
				if now.Sub(lastCleanup) >= cleanupEvery {
					lastCleanup = now
					cleanupStaleAt(root, now)
				}
			}
		}
	}()
	return nil
}

func scanCommandsAt(root string, onCommand func(Command)) {
	dir := CommandsDirAt(root)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		path := filepath.Join(dir, name)
		if info, err := entry.Info(); err != nil || time.Since(info.ModTime()) > commandStaleAfter {
			_ = os.Remove(path)
			continue
		}
		claim := path + fmt.Sprintf(".%d.claimed", os.Getpid())
		if err := os.Rename(path, claim); err != nil {
			continue
		}
		raw, readErr := os.ReadFile(claim)
		_ = os.Remove(claim)
		if readErr != nil {
			continue
		}
		var cmd Command
		if err := json.Unmarshal(raw, &cmd); err != nil {
			log.Log("session command skipped: invalid json")
			continue
		}
		if strings.TrimSpace(cmd.ID) == "" || strings.TrimSpace(cmd.Action) == "" {
			continue
		}
		if cmd.Root == "" {
			cmd.Root = root
		}
		if !cmd.CreatedAt.IsZero() && time.Since(cmd.CreatedAt) > commandStaleAfter {
			continue
		}
		onCommand(cmd)
	}
}

func cleanupStaleAt(root string, now time.Time) {
	for _, dir := range []string{CommandsDirAt(root), ResultsDirAt(root)} {
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			info, err := entry.Info()
			if err != nil {
				continue
			}
			limit := commandStaleAfter
			if dir == ResultsDirAt(root) {
				limit = resultStaleAfter
			}
			if now.Sub(info.ModTime()) > limit {
				_ = os.Remove(filepath.Join(dir, entry.Name()))
			}
		}
	}
}

func scanCommands(onCommand func(Command)) {
	seen := map[string]bool{}
	for _, root := range paths.SessionControlRoots() {
		dir := CommandsDirAt(root)
		if seen[dir] {
			continue
		}
		seen[dir] = true
		if err := os.MkdirAll(dir, 0o755); err != nil {
			continue
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || !strings.HasSuffix(name, ".json") {
				continue
			}
			path := filepath.Join(dir, name)
			if info, err := entry.Info(); err != nil || time.Since(info.ModTime()) > commandStaleAfter {
				_ = os.Remove(path)
				continue
			}
			claim := path + fmt.Sprintf(".%d.claimed", os.Getpid())
			if err := os.Rename(path, claim); err != nil {
				continue
			}
			raw, readErr := os.ReadFile(claim)
			_ = os.Remove(claim)
			if readErr != nil {
				continue
			}
			var cmd Command
			if err := json.Unmarshal(raw, &cmd); err != nil {
				log.Log("session command skipped: invalid json")
				continue
			}
			if strings.TrimSpace(cmd.ID) == "" || strings.TrimSpace(cmd.Action) == "" {
				continue
			}
			if !cmd.CreatedAt.IsZero() && time.Since(cmd.CreatedAt) > commandStaleAfter {
				continue
			}
			onCommand(cmd)
		}
	}
}

func cleanupStale(now time.Time) {
	seen := map[string]bool{}
	for _, root := range paths.SessionControlRoots() {
		for _, dir := range []string{CommandsDirAt(root), ResultsDirAt(root)} {
			if seen[dir] {
				continue
			}
			seen[dir] = true
			entries, err := os.ReadDir(dir)
			if err != nil {
				continue
			}
			for _, entry := range entries {
				if entry.IsDir() {
					continue
				}
				info, err := entry.Info()
				if err != nil {
					continue
				}
				limit := commandStaleAfter
				if dir == ResultsDirAt(root) {
					limit = resultStaleAfter
				}
				if now.Sub(info.ModTime()) > limit {
					_ = os.Remove(filepath.Join(dir, entry.Name()))
				}
			}
		}
	}
}
