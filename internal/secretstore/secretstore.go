package secretstore

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

const keychainBackend = "keychain"
const fileBackend = "encrypted-file"

type Store struct {
	service string
	dir     string
	backend string
	mu      sync.Mutex
}

func New(service, dir string) *Store {
	s := &Store{service: service, dir: dir}
	switch strings.ToLower(strings.TrimSpace(os.Getenv("OPENSIDER_SECRET_BACKEND"))) {
	case "file", "encrypted-file":
		s.backend = fileBackend
	case "keychain":
		s.backend = keychainBackend
	default:
		s.backend = detectBackend()
	}
	return s
}

func detectBackend() string {
	switch runtime.GOOS {
	case "darwin":
		if _, err := exec.LookPath("security"); err == nil {
			return keychainBackend
		}
	case "linux":
		if _, err := exec.LookPath("secret-tool"); err == nil {
			return keychainBackend
		}
	}
	return fileBackend
}

func (s *Store) Backend() string {
	if s.backend == keychainBackend && runtime.GOOS != "darwin" && runtime.GOOS != "linux" {
		return fileBackend
	}
	return s.backend
}

func (s *Store) Set(account, value string) error {
	if strings.TrimSpace(account) == "" {
		return errors.New("secret account is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.backend == keychainBackend {
		if err := keychainSet(s.service, account, value); err == nil {
			return nil
		}
	}
	return s.setFile(account, value)
}

func (s *Store) Get(account string) (string, error) {
	if strings.TrimSpace(account) == "" {
		return "", errors.New("secret account is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.backend == keychainBackend {
		if value, err := keychainGet(s.service, account); err == nil && value != "" {
			return value, nil
		}
	}
	return s.getFile(account)
}

func (s *Store) Has(account string) bool {
	value, err := s.Get(account)
	return err == nil && value != ""
}

func (s *Store) Delete(account string) error {
	if strings.TrimSpace(account) == "" {
		return errors.New("secret account is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.backend == keychainBackend {
		_ = keychainDelete(s.service, account)
	}
	if err := s.deleteFile(account); err != nil {
		return err
	}
	return nil
}

func keychainSet(service, account, value string) error {
	switch runtime.GOOS {
	case "darwin":
		cmd := exec.Command("security", "add-generic-password", "-U", "-s", service, "-a", account, "-w", value)
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("security add-generic-password: %s", strings.TrimSpace(string(out)))
		}
		return nil
	case "linux":
		cmd := exec.Command("secret-tool", "store", "--label=OpenSider", "service", service, "account", account)
		cmd.Stdin = strings.NewReader(value)
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("secret-tool store: %s", strings.TrimSpace(string(out)))
		}
		return nil
	default:
		return errors.New("keychain unsupported on this platform")
	}
}

func keychainGet(service, account string) (string, error) {
	switch runtime.GOOS {
	case "darwin":
		out, err := exec.Command("security", "find-generic-password", "-s", service, "-a", account, "-w").Output()
		if err != nil {
			return "", err
		}
		return strings.TrimRight(string(out), "\r\n"), nil
	case "linux":
		out, err := exec.Command("secret-tool", "lookup", "service", service, "account", account).Output()
		if err != nil {
			return "", err
		}
		return strings.TrimRight(string(out), "\r\n"), nil
	default:
		return "", errors.New("keychain unsupported on this platform")
	}
}

func keychainDelete(service, account string) error {
	switch runtime.GOOS {
	case "darwin":
		_ = exec.Command("security", "delete-generic-password", "-s", service, "-a", account).Run()
	case "linux":
		_ = exec.Command("secret-tool", "clear", "service", service, "account", account).Run()
	}
	return nil
}

func (s *Store) keyPath() string  { return filepath.Join(s.dir, "secrets.key") }
func (s *Store) dataPath() string { return filepath.Join(s.dir, "secrets.enc") }

func (s *Store) loadKey(create bool) ([]byte, error) {
	key, err := os.ReadFile(s.keyPath())
	if err == nil {
		if len(key) != 32 {
			return nil, errors.New("invalid secrets key length")
		}
		return key, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if !create {
		return nil, os.ErrNotExist
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return nil, err
	}
	key = make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	if err := writeFileAtomic(s.keyPath(), key, 0o600); err != nil {
		return nil, err
	}
	return key, nil
}

func (s *Store) loadFile() (map[string]string, error) {
	values := map[string]string{}
	raw, err := os.ReadFile(s.dataPath())
	if errors.Is(err, os.ErrNotExist) {
		return values, nil
	}
	if err != nil {
		return nil, err
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return values, nil
	}
	key, err := s.loadKey(false)
	if err != nil {
		return nil, err
	}
	var envelope struct {
		Version int    `json:"v"`
		Nonce   string `json:"nonce"`
		Data    string `json:"data"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, fmt.Errorf("decode secret file: %w", err)
	}
	nonce, err := base64.RawStdEncoding.DecodeString(envelope.Nonce)
	if err != nil {
		return nil, err
	}
	ciphertext, err := base64.RawStdEncoding.DecodeString(envelope.Data)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	plain, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return nil, fmt.Errorf("decrypt secret file: %w", err)
	}
	if err := json.Unmarshal(plain, &values); err != nil {
		return nil, err
	}
	return values, nil
}

func (s *Store) saveFile(values map[string]string) error {
	key, err := s.loadKey(true)
	if err != nil {
		return err
	}
	plain, err := json.Marshal(values)
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return err
	}
	ciphertext := gcm.Seal(nil, nonce, plain, nil)
	raw, err := json.Marshal(map[string]any{
		"v":     1,
		"nonce": base64.RawStdEncoding.EncodeToString(nonce),
		"data":  base64.RawStdEncoding.EncodeToString(ciphertext),
	})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	return writeFileAtomic(s.dataPath(), raw, 0o600)
}

func (s *Store) setFile(account, value string) error {
	values, err := s.loadFile()
	if err != nil {
		return err
	}
	values[account] = value
	return s.saveFile(values)
}

func (s *Store) getFile(account string) (string, error) {
	values, err := s.loadFile()
	if err != nil {
		return "", err
	}
	value, ok := values[account]
	if !ok {
		return "", os.ErrNotExist
	}
	return value, nil
}

func (s *Store) deleteFile(account string) error {
	values, err := s.loadFile()
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if _, ok := values[account]; !ok {
		return nil
	}
	delete(values, account)
	return s.saveFile(values)
}

func writeFileAtomic(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(name)
		}
	}()
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(name, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
