package filecache

import (
	"os"
	"testing"
	"time"
)

func TestLookup(t *testing.T) {
	const path = "cache_test.go"
	info, err := os.Lstat(path)
	if err != nil {
		t.Fatal(err)
	}
	var c Cache[int]
	now := info.ModTime().Add(time.Second)
	c.Store(path, info, now, 42)
	if value, ok := c.Load(path, info, now); !ok || value != 42 {
		t.Fatal("missed unchanged snapshot")
	}
	if _, ok := c.Load("other", info, now); ok {
		t.Fatal("reused snapshot across paths")
	}
	if _, ok := c.Load(path, info, info.ModTime().Add(50*time.Millisecond)); ok {
		t.Fatal("ignored mtime guard")
	}
	// Storing within 50ms of mtime must clear the cache rather than pinning a racy read.
	c.Store(path, info, info.ModTime().Add(50*time.Millisecond), 99)
	if !c.Empty() {
		t.Fatal("stored snapshot at 50ms mtime boundary")
	}
	if _, ok := c.Load(path, info, now); ok {
		t.Fatal("served snapshot stored at 50ms mtime boundary")
	}
	// Storing with future mtime must also refuse to cache.
	c.Store(path, info, info.ModTime().Add(-time.Second), 7)
	if !c.Empty() {
		t.Fatal("stored snapshot with future mtime")
	}
	c.Store(path, info, now, 42)
	c.Clear()
	if _, ok := c.Load(path, info, now); ok {
		t.Fatal("reused cleared snapshot")
	}
}
