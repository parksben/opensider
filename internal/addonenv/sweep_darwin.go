//go:build darwin

package addonenv

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
)

// prepareRuntime trusts native code that lives outside the Agent's TMPDIR.
// The fast TMPDIR sweeper cannot see Python venvs created by Agent commands,
// and those venvs are where Gatekeeper's prompt for charset_normalizer/cd.*.so
// comes from. Hermes has an additional managed runtime outside TMPDIR.
func prepareRuntime(agentID string) {
	guardPythonVenvs()
	if strings.TrimSpace(agentID) != "hermes" {
		return
	}
	trustHermesRuntime()
}

// trustHermesRuntime walks Hermes' stable runtime roots once before launch.
// It is deliberately not part of startSweep: those trees are large and stable,
// so walking them on every 40ms tick would be wasteful.
func trustHermesRuntime() {
	roots := hermesRuntimeRoots()
	if len(roots) == 0 {
		return
	}
	hermesTrustMu.Lock()
	defer hermesTrustMu.Unlock()
	started := time.Now()
	disableCharSetNormalizerNative(roots)
	files := collectHermesNativeFiles(roots)
	trustFilesParallel(files, 6)
	persistentTrust.flush()
	if len(files) > 0 {
		log.Log(fmt.Sprintf("addonenv hermes trust files=%d took=%s", len(files), time.Since(started).Round(time.Millisecond)))
	}
}

// disableCharSetNormalizerNative gets rid of the one native module pair that
// macOS 26 keeps rejecting even after an ad-hoc signature. Hermes/uv wheels
// carry com.apple.provenance, and syspolicyd denies those files (including the
// copies in the uv cache) every time a Python process imports them. The
// package ships pure-Python cd.py / md.py fallbacks, so moving the .so files
// out of the import path is safer than fighting Gatekeeper on every launch.
// The originals stay next to the package (suffix .opensider-disabled) for
// reversibility; a later dependency sync that restores them is handled again
// on the next launch.
func disableCharSetNormalizerNative(roots []string) {
	seen := map[string]bool{}
	apply := func(dir string) {
		if dir == "" || seen[dir] {
			return
		}
		info, err := os.Stat(dir)
		if err != nil || !info.IsDir() {
			return
		}
		seen[dir] = true
		if filepath.Base(dir) == "charset_normalizer" {
			disableCharSetNormalizerDir(dir)
			return
		}
		disableCharSetNormalizerDir(filepath.Join(dir, "charset_normalizer"))
		disableCharSetNormalizerInVenv(dir)
	}
	for _, root := range roots {
		if strings.TrimSpace(root) == "" {
			continue
		}
		apply(root)
		for _, pattern := range []string{
			filepath.Join(root, "*"),
			filepath.Join(root, "*", "environments", "*", "venv"),
			filepath.Join(root, "*", "venv"),
			filepath.Join(root, "*", "pm-runtime", "generations", "*"),
		} {
			matches, _ := filepath.Glob(pattern)
			for _, match := range matches {
				apply(match)
			}
		}
	}
}

// disableCharSetNormalizerDir moves the optional native cd/md modules aside.
// Python then imports the pure-Python cd.py / md.py fallbacks, which keeps the
// package usable without Gatekeeper evaluating an unsigned Mach-O.
func disableCharSetNormalizerDir(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := strings.ToLower(entry.Name())
		if !strings.HasSuffix(name, ".so") ||
			!(strings.HasPrefix(name, "cd.") || strings.HasPrefix(name, "md.")) {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		disabled := path + ".opensider-disabled"
		if _, statErr := os.Stat(disabled); statErr == nil {
			if rmErr := os.Remove(path); rmErr != nil {
				log.Log("addonenv disable charset native: " + rmErr.Error() + " " + path)
			} else {
				log.Log("addonenv disabled restored charset native " + path)
			}
			continue
		}
		if renameErr := os.Rename(path, disabled); renameErr != nil {
			log.Log("addonenv disable charset native: " + renameErr.Error() + " " + path)
		} else {
			log.Log("addonenv disabled charset native " + path)
		}
	}
}

// guardPythonVenvs covers Python environments created outside Hermes' managed
// runtime. Agent commands often create a venv in TMPDIR (or in the workspace)
// after installing a CLI; those environments are outside the Hermes roots and
// were the source of the remaining macOS 26 Gatekeeper prompts.
func guardPythonVenvs() {
	venvGuardMu.Lock()
	defer venvGuardMu.Unlock()
	for _, venv := range pythonVenvRoots() {
		disableCharSetNormalizerInVenv(venv)
	}
}

func pythonVenvRoots() []string {
	seen := map[string]bool{}
	var roots []string
	add := func(dir string) {
		if dir == "" {
			return
		}
		dir = filepath.Clean(dir)
		if seen[dir] {
			return
		}
		info, err := os.Stat(filepath.Join(dir, "pyvenv.cfg"))
		if err != nil || info.IsDir() {
			return
		}
		seen[dir] = true
		roots = append(roots, dir)
	}
	add(os.Getenv("VIRTUAL_ENV"))
	if cwd, err := os.Getwd(); err == nil {
		add(filepath.Join(cwd, ".venv"))
		add(filepath.Join(cwd, "venv"))
	}
	workspace := paths.WorkspaceDir()
	add(filepath.Join(workspace, ".venv"))
	add(filepath.Join(workspace, "venv"))
	for _, tmp := range []string{"/private/tmp", os.TempDir()} {
		entries, err := os.ReadDir(tmp)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			dir := filepath.Join(tmp, entry.Name())
			add(dir)
			// Agent commands commonly unpack a tool into a temporary directory
			// and create its venv one level below it.
			add(filepath.Join(dir, ".venv"))
			add(filepath.Join(dir, "venv"))
		}
	}
	return roots
}

func disableCharSetNormalizerInVenv(venv string) {
	patterns := []string{
		filepath.Join(venv, "lib", "python*", "site-packages", "charset_normalizer"),
		filepath.Join(venv, "lib64", "python*", "site-packages", "charset_normalizer"),
		filepath.Join(venv, "Lib", "site-packages", "charset_normalizer"),
	}
	for _, pattern := range patterns {
		matches, err := filepath.Glob(pattern)
		if err != nil {
			continue
		}
		for _, dir := range matches {
			disableCharSetNormalizerDir(dir)
		}
	}
}

// hermesTrustCache persists fingerprints of files already trusted so a fresh
// Host process does not spawn codesign/xattr again for hundreds of unchanged
// Mach-O files.
type hermesTrustCache struct {
	mu      sync.Mutex
	loaded  bool
	entries map[string]nativeFingerprint
	dirty   bool
}

var persistentTrust = &hermesTrustCache{}

func (c *hermesTrustCache) cachePath() string {
	dir := strings.TrimSpace(paths.RuntimeDir())
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, "addonenv-trusted.json")
}

func (c *hermesTrustCache) loadLocked() {
	if c.loaded {
		return
	}
	c.loaded = true
	c.entries = map[string]nativeFingerprint{}
	path := c.cachePath()
	if path == "" {
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil || len(raw) == 0 {
		return
	}
	_ = json.Unmarshal(raw, &c.entries)
	if c.entries == nil {
		c.entries = map[string]nativeFingerprint{}
	}
}

func (c *hermesTrustCache) matches(path string, fp nativeFingerprint) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.loadLocked()
	cached, ok := c.entries[path]
	return ok && cached == fp
}

func (c *hermesTrustCache) remember(path string, fp nativeFingerprint) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.loadLocked()
	if cached, ok := c.entries[path]; ok && cached == fp {
		return
	}
	c.entries[path] = fp
	c.dirty = true
}

func (c *hermesTrustCache) flush() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.loadLocked()
	if !c.dirty {
		return
	}
	path := c.cachePath()
	if path == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return
	}
	raw, err := json.Marshal(c.entries)
	if err != nil {
		return
	}
	tmp := fmt.Sprintf("%s.tmp.%d", path, os.Getpid())
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return
	}
	c.dirty = false
}

// collectHermesNativeFiles scans only the directories that actually carry
// Hermes runtime native modules. A full recursive walk of ~/.hermes includes
// hundreds of thousands of workspace/cache files and blocks connect for minutes.
func collectHermesNativeFiles(roots []string) []string {
	var mu sync.Mutex
	seen := map[string]bool{}
	var files []string
	var wg sync.WaitGroup
	collectDirs := func(dirs []string) {
		for _, dir := range dirs {
			_ = filepath.WalkDir(dir, func(path string, entry os.DirEntry, err error) error {
				if err != nil || entry == nil || entry.IsDir() {
					return nil
				}
				if entry.Type()&os.ModeSymlink != 0 || !signableName(entry.Name()) {
					return nil
				}
				info, infoErr := entry.Info()
				if infoErr != nil || !info.Mode().IsRegular() || !shouldSign(path, info.Size()) {
					return nil
				}
				mu.Lock()
				if !seen[path] {
					seen[path] = true
					files = append(files, path)
				}
				mu.Unlock()
				return nil
			})
		}
	}
	for _, root := range roots {
		root := root
		if strings.TrimSpace(root) == "" {
			continue
		}
		base := filepath.Base(root)
		wg.Add(1)
		go func() {
			defer wg.Done()
			switch base {
			case "installs":
				collectDirs(hermesInstallScanDirs(root))
			default:
				collectDirs([]string{root})
			}
		}()
	}
	wg.Wait()
	sort.Strings(files)
	return files
}

func hermesInstallScanDirs(root string) []string {
	seen := map[string]bool{}
	var dirs []string
	addDir := func(dir string) {
		if dir == "" || seen[dir] {
			return
		}
		if info, err := os.Stat(dir); err != nil || !info.IsDir() {
			return
		}
		seen[dir] = true
		dirs = append(dirs, dir)
	}
	addVenv := func(venv string) {
		if venv == "" {
			return
		}
		matches := 0
		for _, pattern := range []string{
			filepath.Join(venv, "lib", "python*", "site-packages"),
			filepath.Join(venv, "lib64", "python*", "site-packages"),
			filepath.Join(venv, "Lib", "site-packages"),
			filepath.Join(venv, "lib", "python*", "lib-dynload"),
			filepath.Join(venv, "lib64", "python*", "lib-dynload"),
		} {
			found, _ := filepath.Glob(pattern)
			for _, match := range found {
				if info, err := os.Stat(match); err == nil && info.IsDir() {
					addDir(match)
					matches++
				}
			}
		}
	}
	// Hermes records the active venv in facts.json; trusting only that env keeps
	// launch fast even when multiple historical environments exist.
	facts, _ := filepath.Glob(filepath.Join(root, "*", "facts.json"))
	for _, path := range facts {
		raw, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		var parsed struct {
			Packages struct {
				Venv struct {
					Environment string `json:"environment"`
				} `json:"venv"`
			} `json:"packages"`
		}
		if json.Unmarshal(raw, &parsed) == nil {
			addVenv(strings.TrimSpace(parsed.Packages.Venv.Environment))
		}
	}
	if len(dirs) == 0 {
		for _, pattern := range []string{
			filepath.Join(root, "*", "environments", "*", "venv"),
			filepath.Join(root, "*", "venv"),
		} {
			matches, _ := filepath.Glob(pattern)
			for _, match := range matches {
				addVenv(match)
			}
		}
	}
	if len(dirs) == 0 {
		addDir(root)
	}
	return dirs
}

func trustFilesParallel(files []string, workers int) {
	if len(files) == 0 {
		return
	}
	if workers < 1 {
		workers = 1
	}
	jobs := make(chan string)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for path := range jobs {
				trustFile(path)
			}
		}()
	}
	for _, path := range files {
		jobs <- path
	}
	close(jobs)
	wg.Wait()
}

func hermesRuntimeRoots() []string {
	home := strings.TrimSpace(os.Getenv("HERMES_HOME"))
	if home == "" {
		root := paths.Home()
		if root == "" {
			return nil
		}
		home = filepath.Join(root, ".hermes")
	}
	return []string{
		filepath.Join(home, "tools"),
		filepath.Join(home, "installs"),
		// uv keeps unpacked wheels here. Hermes may build an environment from
		// this cache, and those copies are not the ones under installs/.
		filepath.Join(home, "cache", "uv", "archive-v0"),
		filepath.Join(home, "cache", "uv", "wheels-v7"),
	}
}

var (
	hermesTrustMu sync.Mutex
	venvGuardMu   sync.Mutex
	trustFileMu   sync.Map // path -> *sync.Mutex
	trustedNative sync.Map // path -> nativeFingerprint
)

// nativeFingerprint lets the background sweep skip native files it has already
// trusted. Without it every 40ms tick would re-run codesign and xattr on the
// same (sometimes 30MB) Mach-O files.
type nativeFingerprint struct {
	size int64
	mod  int64
}

func fingerprint(path string) (nativeFingerprint, bool) {
	info, err := os.Stat(path)
	if err != nil {
		return nativeFingerprint{}, false
	}
	return nativeFingerprint{size: info.Size(), mod: info.ModTime().UnixNano()}, true
}

func startSweep(command, tmpdir string) func() {
	stopCh := make(chan struct{})
	var once sync.Once
	go runSweep(command, tmpdir, stopCh)
	go runVenvGuard(stopCh)
	return func() {
		once.Do(func() { close(stopCh) })
	}
}

func runVenvGuard(stopCh <-chan struct{}) {
	guardPythonVenvs()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-stopCh:
			return
		case <-ticker.C:
			guardPythonVenvs()
		}
	}
}

func runSweep(command, tmpdir string, stopCh <-chan struct{}) {
	roots := sweepRoots(command, tmpdir)
	cleanRoots(roots)
	sweep(roots)
	ticker := time.NewTicker(40 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.Now().Add(20 * time.Second)
	slow := false
	for {
		select {
		case <-stopCh:
			sweep(roots)
			return
		case <-ticker.C:
			sweep(roots)
			if !slow && time.Now().After(deadline) {
				ticker.Reset(time.Second)
				slow = true
			}
		}
	}
}

func sweep(roots []string) {
	walkSignable(roots, trustFile)
	persistentTrust.flush()
}

// cleanRoots 在快扫循环之前把既有残留一次性收拾掉。walkSignable 只处理
// .node/.dylib/.so 且不超过 64MB 的 Mach-O，像 opensider-art/ocr 里没有
// 这些扩展名的原生文件它碰不到，只能整目录清一遍。
func cleanRoots(roots []string) {
	for _, root := range roots {
		_ = exec.Command("xattr", "-cr", root).Run()
	}
}

// trustSteps 是让 Gatekeeper 放行 path 需要的动作，顺序有意义：先签名，后清
// 属性。
func trustSteps(path string) [][]string {
	return [][]string{
		{"codesign", "--force", "--sign", "-", path},
		{"xattr", "-cr", path},
	}
}

// trustFile makes path loadable under Gatekeeper. A valid signature is left
// alone (only quarantine is cleared); an unsigned or linker-signed Mach-O is
// ad-hoc signed and then cleaned. The clean step must stay after codesign:
// when the Agent's launch chain carries quarantine, codesign itself rewrites
// the file as a quarantined process and stamps com.apple.quarantine again
// (measured 0081;…;Chrome; → 0281;…;;), so cleaning first is always undone.
//
// Hermes' uv-installed modules have no quarantine at all, only the protected
// com.apple.provenance attribute. xattr cannot remove provenance, so the
// signature itself is what lets syspolicyd approve the dlopen.
//
// Signing failures are logged with codesign's output; otherwise the host log
// only says "exit status 1" and the cause is lost.
func trustFile(path string) {
	fp, ok := fingerprint(path)
	if !ok {
		return
	}
	if cached, ok := trustedNative.Load(path); ok && cached == fp {
		return
	}
	if persistentTrust.matches(path, fp) {
		trustedNative.Store(path, fp)
		return
	}
	unlock := lockTrustPath(path)
	defer unlock()
	if cached, ok := trustedNative.Load(path); ok && cached == fp {
		return
	}
	if persistentTrust.matches(path, fp) {
		trustedNative.Store(path, fp)
		return
	}
	if codeSignatureValid(path) {
		if clearAttributes(path) {
			storeFingerprint(path)
		}
		return
	}
	clear := true
	for _, step := range trustSteps(path) {
		args := step[1:]
		if out, err := exec.Command(step[0], args...).CombinedOutput(); err != nil {
			clear = false
			log.Log("addonenv " + step[0] + " skipped: " + path + " " + err.Error() + " " + strings.TrimSpace(string(out)))
		}
	}
	if clear && codeSignatureValid(path) {
		storeFingerprint(path)
	}
}

func lockTrustPath(path string) func() {
	value, _ := trustFileMu.LoadOrStore(path, &sync.Mutex{})
	mu, _ := value.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

func codeSignatureValid(path string) bool {
	return exec.Command("codesign", "--verify", "--strict", "--verbose=0", path).Run() == nil
}

func clearAttributes(path string) bool {
	return exec.Command("xattr", "-cr", path).Run() == nil
}

func storeFingerprint(path string) {
	if fp, ok := fingerprint(path); ok {
		trustedNative.Store(path, fp)
		persistentTrust.remember(path, fp)
	}
}
