package protocol

import "strings"

const (
	HostName = "com.opensider.host"

	// ExtensionID 是未打包 ID（用户实际在用的那个），由扩展 manifest 的 key 决定；
	// 改了会让用户的侧栏数据丢失，别动。
	ExtensionID = "gcblddgaifebccglndkaccmibhechimj"

	// PackedExtensionID 是历史打包 ID（当初 CRX 签名用的），只为兼容曾经 sideload 过
	// CRX 的机器而留在 allowed_origins 里；不再出 CRX，仓库也不再存放任何密钥。
	PackedExtensionID = "clnpnldmjaklambmaglpckjlgkicmcpb"
)

var PageMethods = []string{
	"getMeta", "getReadable", "getInteractive", "getUnsavedChanges", "getSelection",
	"getLinks", "getOutline", "queryText", "queryAll", "getAttribute", "getValue",
	"exists", "click", "dblclick", "hover", "focus", "fill", "type", "clear",
	"fillForm", "select", "check", "press", "scroll", "scrollIntoView", "waitFor",
	"navigate", "goBack", "goForward", "reload", "runScript", "screenshot",
	"screenshotElement", "listTabs", "switchTab", "openTab", "closeTab",
	"moveTabsToWindow", "getNativeUi", "setDialogPolicy",
}

var HostMethods = []string{"requestUserTakeover", "requestUserInput"}

type AttachmentKind string

const (
	KindImage   AttachmentKind = "image"
	KindFile    AttachmentKind = "file"
	KindFolder  AttachmentKind = "folder"
	KindElement AttachmentKind = "element"
)

type AttachmentItem struct {
	Path string         `json:"path"`
	Name string         `json:"name"`
	Kind AttachmentKind `json:"kind"`
}

type AgentModel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type AgentPolicy string

const (
	PolicyAsk        AgentPolicy = "ask"
	PolicyWorkspace  AgentPolicy = "workspace"
	PolicyAuto       AgentPolicy = "auto"
	PolicyUnattended AgentPolicy = "unattended"
)

// NormalizeAgentPolicy trims and lowercases a permission policy token and reports whether
// it is one of the four supported values.
func NormalizeAgentPolicy(raw string) (AgentPolicy, bool) {
	value := AgentPolicy(strings.ToLower(strings.TrimSpace(raw)))
	switch value {
	case PolicyAsk, PolicyWorkspace, PolicyAuto, PolicyUnattended:
		return value, true
	default:
		return "", false
	}
}

// AgentPolicyValues returns the canonical permission policy ids in UI order.
func AgentPolicyValues() []string {
	return []string{string(PolicyAsk), string(PolicyWorkspace), string(PolicyAuto), string(PolicyUnattended)}
}

type AgentMark string

type AgentCaps struct {
	Models    bool `json:"models"`
	Questions bool `json:"questions"`
	Plans     bool `json:"plans"`
	Todos     bool `json:"todos"`
	// Steer means the Agent can absorb a message into its running turn.
	Steer bool `json:"steer"`
}

type AgentInfo struct {
	ID                string    `json:"id"`
	Name              string    `json:"name"`
	Mark              AgentMark `json:"mark"`
	Command           string    `json:"command,omitempty"`
	Installed         bool      `json:"installed"`
	Hint              string    `json:"hint,omitempty"`
	Caps              AgentCaps `json:"caps"`
	Disabled          bool      `json:"disabled,omitempty"`
	Description       string    `json:"description,omitempty"`
	Source            string    `json:"source,omitempty"`
	IconKey           string    `json:"iconKey,omitempty"`
	DocsURL           string    `json:"docsUrl,omitempty"`
	PlatformSupported bool      `json:"platformSupported"`
	LastUsedAt        int64     `json:"lastUsedAt,omitempty"`
}

type AgentProgress struct {
	Phase string `json:"phase"`
	Index int    `json:"index"`
	Total int    `json:"total"`
	Label string `json:"label"`
}

type CurrentPage struct {
	TabID       int    `json:"tabId"`
	URL         string `json:"url"`
	Title       string `json:"title"`
	UpdatedAt   string `json:"updatedAt"`
	Readable    string `json:"readable,omitempty"`
	Interactive string `json:"interactive,omitempty"`
	FavIconURL  string `json:"favIconUrl,omitempty"`
	// Target is the tab the Agent's browser commands route to right now; it can differ
	// from the tab above (the one the user is looking at). See agents.md «Tab control».
	Target *PageTarget `json:"target,omitempty"`
}

// PageTarget names a tab by identity, without the readable/interactive payload of CurrentPage.
type PageTarget struct {
	TabID int    `json:"tabId"`
	URL   string `json:"url"`
	Title string `json:"title"`
}

type TabRecord struct {
	TabID      int    `json:"tabId"`
	WindowID   int    `json:"windowId"`
	Index      int    `json:"index"`
	Title      string `json:"title"`
	URL        string `json:"url"`
	Active     bool   `json:"active"`
	Pinned     bool   `json:"pinned"`
	Restricted bool   `json:"restricted"`
	// Control is "user" or "agent": whether an OpenSider session currently holds this tab.
	Control string `json:"control,omitempty"`
}

type WindowRecord struct {
	WindowID int         `json:"windowId"`
	Focused  bool        `json:"focused"`
	State    string      `json:"state,omitempty"`
	Tabs     []TabRecord `json:"tabs"`
}

type TabsSnapshot struct {
	UpdatedAt string         `json:"updatedAt"`
	Windows   []WindowRecord `json:"windows"`
}

type BrowserCommand struct {
	ID     string         `json:"id"`
	Method string         `json:"method"`
	Args   map[string]any `json:"args,omitempty"`
}

type BrowserResult struct {
	ID     string `json:"id"`
	OK     bool   `json:"ok"`
	Method string `json:"method"`
	Data   any    `json:"data,omitempty"`
	Error  string `json:"error,omitempty"`
	// Reason is the machine-readable cause for control gates: borrow_required /
	// borrow_denied / borrow_held / borrow_pending / needs_focus / needs_visible.
	Reason string `json:"reason,omitempty"`
	// Hint is one line the Agent can act on (what to do after a borrow request, etc.).
	Hint string `json:"hint,omitempty"`
}

type ScreenshotPayload struct {
	ImageBase64 string `json:"imageBase64"`
	Mime        string `json:"mime"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
}

type PickMode string

const (
	PickMixed   PickMode = "mixed"
	PickFiles   PickMode = "files"
	PickFolders PickMode = "folders"
)

type ToolEntry struct {
	Name    string `json:"name"`
	Kind    string `json:"kind"`
	Args    string `json:"args"`
	Summary string `json:"summary"`
}

var ToolCatalog = []ToolEntry{
	{Name: "getMeta", Kind: "read", Args: "", Summary: "url, title, description"},
	{Name: "getReadable", Kind: "read", Args: "", Summary: "main text extract"},
	{Name: "getInteractive", Kind: "read", Args: "", Summary: "numbered interactive controls; prefer args.index from this list"},
	{Name: "getOverlays", Kind: "read", Args: "", Summary: "page-level modals/drawers/overlays on top right now (not browser dialogs); check this before concluding an action did nothing"},
	{Name: "getUnsavedChanges", Kind: "read", Args: "", Summary: "detect unsaved form/editor edits before navigate/close"},
	{Name: "getNativeUi", Kind: "read", Args: "", Summary: "recent native UI events (alert/confirm/prompt/print/popup/file chooser) plus permissions, visibility and fullscreen"},
	{Name: "getSelection", Kind: "read", Args: "", Summary: "highlighted text"},
	{Name: "getLinks", Kind: "read", Args: "", Summary: "same-origin links"},
	{Name: "getOutline", Kind: "read", Args: "", Summary: "h1–h3 headings"},
	{Name: "queryText", Kind: "read", Args: "index|selector|label|text, nth?", Summary: "one node's text"},
	{Name: "queryAll", Kind: "read", Args: "index|selector|label|text?", Summary: "matching node summaries; empty args = interactive list"},
	{Name: "getAttribute", Kind: "read", Args: "index|selector|label|text, attribute", Summary: "element attribute"},
	{Name: "getValue", Kind: "read", Args: "index|selector|label|text", Summary: "input/textarea/select value"},
	{Name: "exists", Kind: "read", Args: "index|selector|label|text", Summary: "whether a match exists"},
	{Name: "click", Kind: "act", Args: "index|selector|label|text, nth?", Summary: "click an element"},
	{Name: "dblclick", Kind: "act", Args: "index|selector|label|text, nth?", Summary: "double-click"},
	{Name: "hover", Kind: "act", Args: "index|selector|label|text, nth?", Summary: "hover"},
	{Name: "focus", Kind: "act", Args: "index|selector|label|text, nth?", Summary: "focus"},
	{Name: "fill", Kind: "act", Args: "index|label|selector, value", Summary: "set field value (native, contenteditable, or combobox)"},
	{Name: "type", Kind: "act", Args: "index|label|selector, text", Summary: "append text"},
	{Name: "clear", Kind: "act", Args: "index|label|selector", Summary: "clear a field"},
	{Name: "fillForm", Kind: "act", Args: "fields[{index|label|name, value}]", Summary: "fill many fields in one call"},
	{Name: "select", Kind: "act", Args: "index|label|selector, value", Summary: "choose a select/combobox option by value or text"},
	{Name: "check", Kind: "act", Args: "index|label|selector, checked?", Summary: "checkbox/radio/switch"},
	{Name: "press", Kind: "act", Args: "key, index|selector?", Summary: "keydown/keyup, e.g. Enter"},
	{Name: "scroll", Kind: "act", Args: "index|selector|text or x,y", Summary: "scroll window or element"},
	{Name: "scrollIntoView", Kind: "act", Args: "index|selector|label|text", Summary: "scroll element into view"},
	{Name: "waitFor", Kind: "act", Args: "index|selector|label|text, timeoutMs?", Summary: "wait until element exists"},
	{Name: "navigate", Kind: "act", Args: "url, force?", Summary: "http(s) navigation; blocked if unsaved unless force"},
	{Name: "goBack", Kind: "act", Args: "force?", Summary: "history back; blocked if unsaved unless force"},
	{Name: "goForward", Kind: "act", Args: "force?", Summary: "history forward; blocked if unsaved unless force"},
	{Name: "reload", Kind: "act", Args: "force?", Summary: "reload tab; blocked if unsaved unless force"},
	{Name: "runScript", Kind: "act", Args: "code, world?, timeoutMs?", Summary: "run async page script for batch DOM work; world=ISOLATED|MAIN"},
	{Name: "screenshot", Kind: "vision", Args: "x?,y?,width?,height?", Summary: "JPEG of the visible viewport or a region"},
	{Name: "screenshotElement", Kind: "vision", Args: "index|selector|label|text, nth?", Summary: "JPEG of one element; Read the file at data.path"},
	{Name: "listTabs", Kind: "read", Args: "", Summary: "all normal windows and tabs; same shape as browser/tabs.json (control=agent marks the tabs you hold)"},
	{Name: "switchTab", Kind: "act", Args: "tabId", Summary: "SHOW a tab to the user (activates it and focuses its window); do not use it to choose where you work — pass tabId on the command instead"},
	{Name: "openTab", Kind: "act", Args: "url, windowId?", Summary: "open http(s) in a new background tab next to your working tab; the new tab is yours right away and the user's view is untouched"},
	{Name: "closeTab", Kind: "act", Args: "tabId?, force?", Summary: "close a tab you hold (or the anchor); refused for other user tabs; blocked if unsaved unless force"},
	{Name: "moveTabsToWindow", Kind: "act", Args: "tabIds, windowId?", Summary: "pull tabs into a new window, or into windowId"},
	{Name: "setDialogPolicy", Kind: "act", Args: "policy{mode,confirm,promptText,alert,expiresAt}", Summary: "mode=answer returns those values to the page instead of showing JS dialogs (default observe only records them)"},
	{Name: "requestUserTakeover", Kind: "workspace", Args: "reason, resumeHint?", Summary: "hand the tab back to the user and ask them to do this one step themselves (login, captcha, a confirmation you must not click for them); then stop and wait for their message"},
	{Name: "requestUserInput", Kind: "workspace", Args: "title?, fields[{index|selector|label|name, label?, type?, placeholder?, required?, secret?, note?}]", Summary: "ask the user for values you must not see (account, password, code, payment): you only map the fields, the user types in the sidebar and the extension fills the page; the result lists which fields were filled, never the values"},
}

func IsPageMethod(method string) bool {
	for _, item := range PageMethods {
		if item == method {
			return true
		}
	}
	return false
}

func IsHostMethod(method string) bool {
	for _, item := range HostMethods {
		if item == method {
			return true
		}
	}
	return false
}

func IsWatchedMethod(method string) bool {
	return IsPageMethod(method) || IsHostMethod(method)
}
