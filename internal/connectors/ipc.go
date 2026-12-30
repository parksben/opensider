package connectors

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"sync"
	"time"
)

type IPCMessage struct {
	Type    string          `json:"type"`
	ID      string          `json:"id,omitempty"`
	OK      bool            `json:"ok,omitempty"`
	Error   string          `json:"error,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
	Event   string          `json:"event,omitempty"`
	Payload json.RawMessage `json:"payload,omitempty"`
}

type IPCServer struct {
	listener net.Listener
	handler  func(IPCMessage) IPCMessage
	mu       sync.Mutex
	clients  map[net.Conn]*ipcWriter
	closed   chan struct{}
}

type ipcWriter struct {
	mu  sync.Mutex
	enc *json.Encoder
}

func (w *ipcWriter) write(msg IPCMessage) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.enc.Encode(msg)
}

func StartIPCServer(handler func(IPCMessage) IPCMessage) (*IPCServer, error) {
	listener, _, err := listenIPC()
	if err != nil {
		return nil, err
	}
	server := &IPCServer{
		listener: listener,
		handler:  handler,
		clients:  map[net.Conn]*ipcWriter{},
		closed:   make(chan struct{}),
	}
	go server.acceptLoop()
	return server, nil
}

func (s *IPCServer) acceptLoop() {
	for {
		conn, err := s.listener.Accept()
		if err != nil {
			select {
			case <-s.closed:
				return
			default:
				continue
			}
		}
		writer := &ipcWriter{enc: json.NewEncoder(conn)}
		s.mu.Lock()
		s.clients[conn] = writer
		s.mu.Unlock()
		go s.handleConn(conn, writer)
	}
}

func (s *IPCServer) handleConn(conn net.Conn, writer *ipcWriter) {
	defer func() {
		s.mu.Lock()
		delete(s.clients, conn)
		s.mu.Unlock()
		_ = conn.Close()
	}()
	scanner := bufio.NewScanner(conn)
	scanner.Buffer(make([]byte, 0, 64*1024), 8<<20)
	for scanner.Scan() {
		var req IPCMessage
		if err := json.Unmarshal(scanner.Bytes(), &req); err != nil {
			continue
		}
		if req.Type == "ping" {
			_ = writer.write(IPCMessage{Type: "response", ID: req.ID, OK: true})
			continue
		}
		// One goroutine per request: a handler that waits on user input, a lock or an
		// active turn must never stall unrelated commands (especially cancel) sharing
		// this connection. Responses are matched by ID, so order is irrelevant.
		go s.serveRequest(writer, req)
	}
}

func (s *IPCServer) serveRequest(writer *ipcWriter, req IPCMessage) {
	resp := IPCMessage{Type: "response", ID: req.ID}
	defer func() {
		if rec := recover(); rec != nil {
			resp = IPCMessage{Type: "response", ID: req.ID, Error: fmt.Sprintf("daemon request failed: %v", rec)}
		}
		_ = writer.write(resp)
	}()
	resp = s.handler(req)
	resp.Type = "response"
	resp.ID = req.ID
}

func (s *IPCServer) Broadcast(event string, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	msg := IPCMessage{Type: "event", Event: event, Payload: raw}
	s.mu.Lock()
	writers := make([]*ipcWriter, 0, len(s.clients))
	for _, writer := range s.clients {
		writers = append(writers, writer)
	}
	s.mu.Unlock()
	for _, writer := range writers {
		_ = writer.write(msg)
	}
}

func (s *IPCServer) Close() {
	select {
	case <-s.closed:
	default:
		close(s.closed)
	}
	_ = s.listener.Close()
	s.mu.Lock()
	for conn := range s.clients {
		_ = conn.Close()
	}
	s.mu.Unlock()
}

type IPCEvent struct {
	Event   string
	Payload json.RawMessage
}

type IPCClient struct {
	conn    net.Conn
	writer  *ipcWriter
	mu      sync.Mutex
	pending map[string]chan IPCMessage
	Events  chan IPCEvent
	Closed  chan struct{}
	once    sync.Once

	queueMu     sync.Mutex
	queue       []IPCEvent
	queueClosed bool
	queueWake   chan struct{}
}

func DialIPC() (*IPCClient, error) {
	conn, err := dialIPC()
	if err != nil {
		return nil, err
	}
	client := &IPCClient{
		conn:      conn,
		writer:    &ipcWriter{enc: json.NewEncoder(conn)},
		pending:   map[string]chan IPCMessage{},
		Events:    make(chan IPCEvent, 256),
		Closed:    make(chan struct{}),
		queueWake: make(chan struct{}, 1),
	}
	go client.dispatchLoop()
	go client.readLoop()
	return client, nil
}

func (c *IPCClient) readLoop() {
	defer c.close()
	scanner := bufio.NewScanner(c.conn)
	scanner.Buffer(make([]byte, 0, 64*1024), 8<<20)
	for scanner.Scan() {
		var msg IPCMessage
		if err := json.Unmarshal(scanner.Bytes(), &msg); err != nil {
			continue
		}
		if msg.Type == "response" {
			c.mu.Lock()
			ch := c.pending[msg.ID]
			delete(c.pending, msg.ID)
			c.mu.Unlock()
			if ch != nil {
				ch <- msg
			}
			continue
		}
		if msg.Type == "event" {
			c.enqueue(IPCEvent{Event: msg.Event, Payload: msg.Payload})
		}
	}
}

func (c *IPCClient) enqueue(event IPCEvent) {
	c.queueMu.Lock()
	c.queue = append(c.queue, event)
	c.queueMu.Unlock()
	select {
	case c.queueWake <- struct{}{}:
	default:
	}
}

// dispatchLoop drains the lossless event FIFO into Events. Daemon bursts (streamed
// chunks, usage updates) must survive a slow Host native write; a bounded channel that
// silently drops on overflow used to lose tool/usage updates during large mirror writes.
func (c *IPCClient) dispatchLoop() {
	for {
		c.queueMu.Lock()
		if len(c.queue) > 0 {
			event := c.queue[0]
			c.queue[0] = IPCEvent{}
			c.queue = c.queue[1:]
			c.queueMu.Unlock()
			select {
			case c.Events <- event:
			case <-c.Closed:
				return
			}
			continue
		}
		closed := c.queueClosed
		c.queueMu.Unlock()
		if closed {
			return
		}
		select {
		case <-c.queueWake:
		case <-c.Closed:
			return
		}
	}
}

func (c *IPCClient) close() {
	c.once.Do(func() {
		close(c.Closed)
		c.queueMu.Lock()
		c.queueClosed = true
		c.queueMu.Unlock()
		select {
		case c.queueWake <- struct{}{}:
		default:
		}
		_ = c.conn.Close()
		c.mu.Lock()
		for id, ch := range c.pending {
			close(ch)
			delete(c.pending, id)
		}
		c.mu.Unlock()
	})
}

func (c *IPCClient) Close() { c.close() }

func newIPCRequestID() string {
	buf := make([]byte, 8)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func (c *IPCClient) Call(ctx context.Context, typ string, payload any) (json.RawMessage, error) {
	var raw json.RawMessage
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		raw = encoded
	}
	id := newIPCRequestID()
	ch := make(chan IPCMessage, 1)
	c.mu.Lock()
	select {
	case <-c.Closed:
		c.mu.Unlock()
		return nil, errors.New("daemon connection closed")
	default:
	}
	c.pending[id] = ch
	c.mu.Unlock()
	if err := c.writer.write(IPCMessage{Type: "request", ID: id, Event: typ, Payload: raw}); err != nil {
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
		return nil, err
	}
	select {
	case <-ctx.Done():
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
		return nil, ctx.Err()
	case <-c.Closed:
		return nil, errors.New("daemon connection closed")
	case resp, ok := <-ch:
		if !ok {
			return nil, errors.New("daemon connection closed")
		}
		if !resp.OK {
			message := resp.Error
			if message == "" {
				message = "daemon request failed"
			}
			return nil, errors.New(message)
		}
		return resp.Data, nil
	}
}

func (c *IPCClient) CallTimeout(timeout time.Duration, typ string, payload any) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	return c.Call(ctx, typ, payload)
}

func DaemonRequestServer(handler func(IPCMessage) IPCMessage) (*IPCServer, error) {
	return StartIPCServer(handler)
}

func encodeData(v any) json.RawMessage {
	raw, _ := json.Marshal(v)
	return raw
}

func decodeData(raw json.RawMessage, target any) error {
	if len(raw) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, target); err != nil {
		return fmt.Errorf("decode daemon payload: %w", err)
	}
	return nil
}
