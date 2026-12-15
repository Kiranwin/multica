package projectrepo

import (
	"bytes"
	"context"
	"crypto/sha1"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
)

func TestCommitAndReadPublishedFiles(t *testing.T) {
	s, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	first := bytes.Repeat([]byte{0, 0xff}, 8<<20)
	entries := []Entry{}
	add := func(name string, data []byte) {
		e := Entry{Path: name, ID: fmt.Sprintf("00000000-0000-4000-8000-%012d", len(entries)+1), Directory: data == nil}
		if data != nil {
			e.Size = int64(len(data))
			e.Object = fmt.Sprintf("%x", sha1.Sum(append([]byte(fmt.Sprintf("blob %d\x00", len(data))), data...)))
			if err := s.Put(ctx, "w", "p", e.Object, e.Size, bytes.NewReader(data)); err != nil {
				t.Fatal(err)
			}
		}
		entries = append(entries, e)
	}
	add("pairoar", nil)
	add("pairoar/canvas", nil)
	add(CanvasPath, []byte("{}"))
	add("零件", nil)
	add("零件/轴.SLDPRT", first)
	add("empty", nil)
	add(".gitattributes", []byte("*.SLDPRT export-ignore\n"))
	req := Submission{Manifest: Manifest{entries}, Message: "周一送审", Operation: strings.Repeat("1", 40)}
	v, err := s.Commit(ctx, "w", "p", req)
	if err != nil {
		t.Fatal(err)
	}
	again, err := s.Commit(ctx, "w", "p", req)
	if err != nil || v != again {
		t.Fatal("retry", err)
	}
	collision := req
	collision.Message = "Different request"
	if _, err := s.Commit(ctx, "w", "p", collision); !errors.Is(err, ErrInvalid) {
		t.Fatal("operation reuse", err)
	}
	req.Operation = strings.Repeat("2", 40)
	if _, err := s.Commit(ctx, "w", "p", req); !errors.Is(err, ErrStaleBase) {
		t.Fatal("stale base", err)
	}
	req.Base = v
	req.Entries[4].Path = "零件/加长轴.SLDPRT"
	req.Message = "周二二审"
	if _, err := s.Commit(ctx, "w", "p", req); err != nil {
		t.Fatal(err)
	}
	e, read, err := s.File(ctx, "w", "p", v, entries[4].ID)
	if err != nil || e.Path != "零件/轴.SLDPRT" {
		t.Fatal(e, err)
	}
	var b bytes.Buffer
	if err := read(&b); err != nil || !bytes.Equal(b.Bytes(), first) {
		t.Fatal("old file", err)
	}
	list, err := s.List(ctx, "w", "p")
	if err != nil || len(list) != 2 {
		t.Fatal(list, err)
	}
	if _, err := s.Manifest(ctx, "w", "other", v); !errors.Is(err, ErrMissing) {
		t.Fatal("cross-project read", err)
	}
}
func TestInvalidPathsAndUploads(t *testing.T) {
	for _, name := range []string{"../outside", "COM1.txt", "a\\b", ".GiT/config", "bad:name", "/absolute", "a./b"} {
		if validPath(name) {
			t.Errorf("accepted %q", name)
		}
	}
	s, _ := New(t.TempDir())
	if err := s.Put(context.Background(), "w", "p", strings.Repeat("1", 40), 3, strings.NewReader("two")); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
}

func TestManifestRejectsPortableNameCollisions(t *testing.T) {
	for _, pair := range [][2]string{{"part.txt", "PART.txt"}, {"é.txt", "e\u0301.txt"}} {
		entries := []Entry{{ID: "00000000-0000-4000-8000-000000000001", Path: "pairoar", Directory: true}, {ID: "00000000-0000-4000-8000-000000000002", Path: "pairoar/canvas", Directory: true}, {ID: "00000000-0000-4000-8000-000000000003", Path: CanvasPath, Object: strings.Repeat("a", 40)}}
		for i, path := range pair {
			entries = append(entries, Entry{ID: fmt.Sprintf("00000000-0000-4000-8000-%012d", i+4), Path: path, Directory: true})
		}
		if err := (Manifest{Entries: entries}).validate(); !errors.Is(err, ErrInvalid) {
			t.Errorf("accepted colliding names %q", pair)
		}
	}
}

func TestConcurrentInstancesInitializeOneRepository(t *testing.T) {
	root := t.TempDir()
	first, err := New(root)
	if err != nil {
		t.Fatal(err)
	}
	second, err := New(root)
	if err != nil {
		t.Fatal(err)
	}
	manifest := Manifest{Entries: []Entry{
		{ID: "00000000-0000-4000-8000-000000000001", Path: "pairoar", Directory: true},
		{ID: "00000000-0000-4000-8000-000000000002", Path: "pairoar/canvas", Directory: true},
		{ID: "00000000-0000-4000-8000-000000000003", Path: CanvasPath, Object: strings.Repeat("a", 40)},
	}}
	stores := []*Store{first, second}
	errs := make(chan error, len(stores))
	var workers sync.WaitGroup
	for _, store := range stores {
		workers.Add(1)
		go func(store *Store) {
			defer workers.Done()
			_, err := store.Missing(context.Background(), "workspace", "project", manifest)
			errs <- err
		}(store)
	}
	workers.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	versions, err := first.List(context.Background(), "workspace", "project")
	if err != nil || len(versions) != 0 {
		t.Fatalf("fresh repository history = %v, error = %v", versions, err)
	}
}
