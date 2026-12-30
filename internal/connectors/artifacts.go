package connectors

import (
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/pick"
	"github.com/parksben/opensider/internal/protocol"
)

const autoArtifactLimit = 30

type outputStamp struct {
	size    int64
	modTime time.Time
}

// snapshotOutputs records fingerprints of the files under the workspace outputs directory.
// Hidden entries and symlinks are skipped so temporary files never reach the artifact list.
func snapshotOutputs() map[string]outputStamp {
	root := paths.OutputsDir()
	snapshot := map[string]outputStamp{}
	_ = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			if path == root {
				return nil
			}
			if entry != nil && entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if path == root {
			return nil
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 || entry.IsDir() || !entry.Type().IsRegular() {
			return nil
		}
		info, statErr := entry.Info()
		if statErr != nil || !info.Mode().IsRegular() {
			return nil
		}
		snapshot[path] = outputStamp{size: info.Size(), modTime: info.ModTime()}
		return nil
	})
	return snapshot
}

// changedOutputArtifacts returns artifacts added or modified during a turn.
func changedOutputArtifacts(before, after map[string]outputStamp) []protocol.AttachmentItem {
	changed := make([]string, 0)
	for path, stamp := range after {
		prev, ok := before[path]
		if !ok || prev.size != stamp.size || !prev.modTime.Equal(stamp.modTime) {
			changed = append(changed, path)
		}
	}
	if len(changed) == 0 {
		return nil
	}
	sort.Slice(changed, func(i, j int) bool {
		a, b := after[changed[i]], after[changed[j]]
		if a.modTime.Equal(b.modTime) {
			return changed[i] < changed[j]
		}
		return a.modTime.After(b.modTime)
	})
	if len(changed) > autoArtifactLimit {
		changed = changed[:autoArtifactLimit]
	}
	items := make([]protocol.AttachmentItem, 0, len(changed))
	for _, path := range changed {
		items = append(items, pick.ClassifyPath(path))
	}
	return items
}

func (d *Daemon) activeConversationCount() int {
	d.activeMu.Lock()
	defer d.activeMu.Unlock()
	return len(d.active)
}
