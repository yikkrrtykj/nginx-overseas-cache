// Package filecache shares one immutable parsed snapshot per local file reader.
package filecache

import (
	"os"
	"sync/atomic"
	"time"
)

type entry[T any] struct {
	path  string
	info  os.FileInfo
	value T
}

type Cache[T any] struct{ current atomic.Pointer[entry[T]] }

// Load requires fresh, policy-checked metadata. Clone mutable fields before use.
func (c *Cache[T]) Load(path string, info os.FileInfo, now time.Time) (T, bool) {
	e := c.current.Load()
	if e != nil && e.path == path && info != nil && info.Mode().IsRegular() &&
		now.Sub(info.ModTime()) > 50*time.Millisecond &&
		e.info.Size() == info.Size() && e.info.ModTime().Equal(info.ModTime()) &&
		os.SameFile(e.info, info) {
		return e.value, true
	}
	var zero T
	return zero, false
}

// Store takes ownership of the parsed value and the opened descriptor's metadata.
// Reads taken within 50ms of mtime (or with future mtime) clear the cache instead
// of pinning a potentially racy snapshot across coarse timestamp ticks.
func (c *Cache[T]) Store(path string, info os.FileInfo, now time.Time, value T) {
	if info == nil || !info.Mode().IsRegular() || now.Sub(info.ModTime()) <= 50*time.Millisecond {
		c.Clear()
		return
	}
	c.current.Store(&entry[T]{path, info, value})
}

func (c *Cache[T]) Clear()      { c.current.Store(nil) }
func (c *Cache[T]) Empty() bool { return c.current.Load() == nil }
