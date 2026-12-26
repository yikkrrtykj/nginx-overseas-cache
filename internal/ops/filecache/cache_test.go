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
	c.Store(path, info, 42)
	now := info.ModTime().Add(time.Second)
	if value, ok := c.Load(path, info, now); !ok || value != 42 {
		t.Fatal("missed unchanged snapshot")
	}
	if _, ok := c.Load("other", info, now); ok {
		t.Fatal("reused snapshot across paths")
	}
	if _, ok := c.Load(path, info, info.ModTime().Add(50*time.Millisecond)); ok {
		t.Fatal("ignored mtime guard")
	}
	c.Clear()
	if _, ok := c.Load(path, info, now); ok {
		t.Fatal("reused cleared snapshot")
	}
}
