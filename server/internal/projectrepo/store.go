// Package projectrepo stores submitted project snapshots in private bare Git repositories.
package projectrepo

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

const MaxFileSize = 4 << 30
const MaxEntries = 100000
const CanvasPath = "pairoar/canvas/main.json"

var Hash = regexp.MustCompile(`^[a-f0-9]{40}$`)
var fileID = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
var deviceName = regexp.MustCompile(`(?i)^(con|aux|prn|nul|com[1-9¹²³]|lpt[1-9¹²³])($|\.)`)
var ErrInvalid = errors.New("invalid project snapshot")
var ErrStaleBase = errors.New("project has a newer submitted version")
var ErrMissing = errors.New("project version or entry not found")

type Entry struct {
	ID           string `json:"id"`
	Path         string `json:"path"`
	Object       string `json:"object"`
	Size         int64  `json:"size"`
	Directory    bool   `json:"directory"`
	ModifiedAtMS *int64 `json:"modified_at_ms,omitempty"`
}
type Manifest struct {
	Entries []Entry `json:"entries"`
}
type Submission struct {
	Manifest
	Base      string `json:"base"`
	Operation string `json:"operation"`
	Message   string `json:"message"`
}
type Version struct {
	Commit    string    `json:"commit"`
	Message   string    `json:"message"`
	CreatedAt time.Time `json:"created_at"`
}
type Store struct {
	root   string
	initMu sync.Mutex
}

func New(root string) (*Store, error) {
	if root == "" {
		root = "./data/project-repositories"
	}
	path, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	return &Store{root: path}, nil
}
func (s *Store) repo(ws, id string) string { return filepath.Join(s.root, ws, id+".git") }
func git(ctx context.Context, repo string, in io.Reader, out io.Writer, args ...string) error {
	cmd := exec.CommandContext(ctx, "git", append([]string{"--git-dir", repo}, args...)...)
	cmd.Env = append(os.Environ(), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_AUTHOR_NAME=Multica", "GIT_AUTHOR_EMAIL=versions@multica.invalid", "GIT_COMMITTER_NAME=Multica", "GIT_COMMITTER_EMAIL=versions@multica.invalid")
	cmd.Stdin = in
	cmd.Stdout = out
	return cmd.Run()
}
func output(ctx context.Context, repo string, in io.Reader, args ...string) (string, error) {
	var b bytes.Buffer
	err := git(ctx, repo, in, &b, args...)
	return strings.TrimSuffix(b.String(), "\n"), err
}
func (s *Store) ensure(ctx context.Context, repo string) error {
	s.initMu.Lock()
	defer s.initMu.Unlock()
	if _, err := os.Stat(filepath.Join(repo, "HEAD")); err == nil {
		return nil
	}
	parent := filepath.Dir(repo)
	if err := os.MkdirAll(parent, 0700); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(parent, ".project-repository-init-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	if err := git(ctx, stage, nil, io.Discard, "init", "--bare", "--object-format=sha1", "--initial-branch=main", stage); err != nil {
		return err
	}
	if err := os.Rename(stage, repo); err != nil {
		if _, ready := os.Stat(filepath.Join(repo, "HEAD")); ready == nil {
			return nil
		}
		return err
	}
	return nil
}
func validPath(path string) bool {
	if !utf8.ValidString(path) || len(path) > 4096 {
		return false
	}
	for _, part := range strings.Split(path, "/") {
		if part == "" || part == "." || part == ".." || strings.EqualFold(part, ".git") || strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") || strings.ContainsAny(part, `\:*?"<>|`) || strings.ContainsFunc(part, func(r rune) bool { return r < 32 }) || deviceName.MatchString(part) {
			return false
		}
	}
	return true
}
func (m Manifest) validate() error {
	if len(m.Entries) > MaxEntries {
		return ErrInvalid
	}
	paths := map[string]Entry{}
	ids := map[string]bool{}
	folded := map[string]bool{}
	for _, e := range m.Entries {
		fold := strings.ToLower(norm.NFC.String(e.Path))
		if !validPath(e.Path) || !fileID.MatchString(e.ID) || ids[e.ID] || folded[fold] || e.Size < 0 || e.Size > MaxFileSize {
			return ErrInvalid
		}
		if e.ModifiedAtMS != nil && (e.Directory || *e.ModifiedAtMS < -8_640_000_000_000_000 || *e.ModifiedAtMS > 8_640_000_000_000_000) {
			return ErrInvalid
		}
		if e.Directory {
			if e.Object != "" || e.Size != 0 {
				return ErrInvalid
			}
		} else if !Hash.MatchString(e.Object) {
			return ErrInvalid
		}
		ids[e.ID] = true
		folded[fold] = true
		paths[e.Path] = e
	}
	if c, ok := paths[CanvasPath]; !ok || c.Directory {
		return ErrInvalid
	}
	for path := range paths {
		if i := strings.LastIndexByte(path, '/'); i >= 0 && !paths[path[:i]].Directory {
			return ErrInvalid
		}
	}
	return nil
}
func (s *Store) Missing(ctx context.Context, ws, id string, m Manifest) ([]string, error) {
	if err := m.validate(); err != nil {
		return nil, err
	}
	repo := s.repo(ws, id)
	if err := s.ensure(ctx, repo); err != nil {
		return nil, err
	}
	var input strings.Builder
	wanted := map[string]int64{}
	for _, e := range m.Entries {
		if !e.Directory {
			if size, ok := wanted[e.Object]; ok {
				if size != e.Size {
					return nil, ErrInvalid
				}
				continue
			}
			wanted[e.Object] = e.Size
			fmt.Fprintln(&input, e.Object)
		}
	}
	data, err := output(ctx, repo, strings.NewReader(input.String()), "cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)")
	if err != nil {
		return nil, err
	}
	missing := []string{}
	for _, line := range strings.Split(data, "\n") {
		v := strings.Fields(line)
		if len(v) == 2 && v[1] == "missing" {
			missing = append(missing, v[0])
			continue
		}
		if len(v) != 3 || v[1] != "blob" || strconv.FormatInt(wanted[v[0]], 10) != v[2] {
			return nil, ErrInvalid
		}
	}
	return missing, nil
}
func (s *Store) Put(ctx context.Context, ws, id, hash string, size int64, src io.Reader) error {
	if !Hash.MatchString(hash) || size < 0 || size > MaxFileSize {
		return ErrInvalid
	}
	repo := s.repo(ws, id)
	if err := s.ensure(ctx, repo); err != nil {
		return err
	}
	f, err := os.CreateTemp(repo, "upload-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	h := sha1.New()
	fmt.Fprintf(h, "blob %d\x00", size)
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(src, size+1))
	if err != nil {
		return err
	}
	if n != size || hex.EncodeToString(h.Sum(nil)) != hash {
		return ErrInvalid
	}
	if _, err = f.Seek(0, 0); err != nil {
		return err
	}
	got, err := output(ctx, repo, f, "hash-object", "--no-filters", "-w", "--stdin")
	if err == nil && got != hash {
		return ErrInvalid
	}
	return err
}
func tree(ctx context.Context, repo string, entries []Entry) (string, error) {
	children := map[string][]Entry{}
	dirs := []string{""}
	for _, e := range entries {
		pos := strings.LastIndexByte(e.Path, '/')
		parent := ""
		if pos >= 0 {
			parent = e.Path[:pos]
		}
		children[parent] = append(children[parent], e)
		if e.Directory {
			dirs = append(dirs, e.Path)
		}
	}
	sort.Slice(dirs, func(i, j int) bool { return len(dirs[i]) > len(dirs[j]) })
	trees := map[string]string{}
	for _, dir := range dirs {
		var input bytes.Buffer
		for _, e := range children[dir] {
			mode, oid := "100644 blob", e.Object
			if e.Directory {
				mode, oid = "040000 tree", trees[e.Path]
			}
			fmt.Fprintf(&input, "%s %s\t%s\x00", mode, oid, e.Path[strings.LastIndexByte(e.Path, '/')+1:])
		}
		h, err := output(ctx, repo, &input, "mktree", "-z")
		if err != nil {
			return "", err
		}
		trees[dir] = h
	}
	return trees[""], nil
}
func (s *Store) Commit(ctx context.Context, ws, id string, req Submission) (string, error) {
	if (req.Base != "" && !Hash.MatchString(req.Base)) || !Hash.MatchString(req.Operation) || strings.TrimSpace(req.Message) == "" || len(req.Message) > 1000 || strings.ContainsAny(req.Message, "\r\n\x00") {
		return "", ErrInvalid
	}
	missing, err := s.Missing(ctx, ws, id, req.Manifest)
	if err != nil {
		return "", err
	}
	if len(missing) > 0 {
		return "", ErrInvalid
	}
	repo := s.repo(ws, id)
	files, err := tree(ctx, repo, req.Entries)
	if err != nil {
		return "", err
	}
	data, err := json.Marshal(req.Manifest)
	if err != nil {
		return "", err
	}
	manifest, err := output(ctx, repo, bytes.NewReader(data), "hash-object", "-w", "--stdin")
	if err != nil {
		return "", err
	}
	root, err := output(ctx, repo, strings.NewReader("040000 tree "+files+"\tfiles\n100644 blob "+manifest+"\tmanifest.json\n"), "mktree")
	if err != nil {
		return "", err
	}
	// Publish the operation receipt and main together so a retry after a lost
	// response can distinguish its own snapshot from reuse of an operation ID.
	opRef := "refs/multica/operations/" + req.Operation
	receipt := func() (string, error) {
		v, err := output(ctx, repo, nil, "rev-parse", "--verify", opRef)
		if err != nil {
			return "", nil
		}
		payload, err := output(ctx, repo, nil, "show", "-s", "--format=%T%x00%P%x00%B", v)
		if err != nil {
			return "", err
		}
		if strings.TrimSuffix(payload, "\n") != root+"\x00"+req.Base+"\x00"+req.Message {
			return "", ErrInvalid
		}
		return v, nil
	}
	if v, err := receipt(); v != "" || err != nil {
		return v, err
	}
	current, _ := output(ctx, repo, nil, "rev-parse", "--verify", "refs/heads/main")
	if current != req.Base {
		if v, err := receipt(); v != "" || err != nil {
			return v, err
		}
		return "", ErrStaleBase
	}
	args := []string{"commit-tree", root, "-m", req.Message}
	if req.Base != "" {
		args = append(args, "-p", req.Base)
	}
	v, err := output(ctx, repo, nil, args...)
	if err != nil {
		return "", err
	}
	old := req.Base
	if old == "" {
		old = strings.Repeat("0", 40)
	}
	txn := fmt.Sprintf("update refs/heads/main %s %s\ncreate %s %s\n", v, old, opRef, v)
	if err := git(ctx, repo, strings.NewReader(txn), io.Discard, "update-ref", "--stdin"); err != nil {
		if v, err := receipt(); v != "" || err != nil {
			return v, err
		}
		return "", ErrStaleBase
	}
	return v, nil
}
func (s *Store) List(ctx context.Context, ws, id string) ([]Version, error) {
	repo := s.repo(ws, id)
	versions := []Version{}
	if _, err := os.Stat(filepath.Join(repo, "HEAD")); errors.Is(err, os.ErrNotExist) {
		return versions, nil
	}
	if err := git(ctx, repo, nil, io.Discard, "show-ref", "--verify", "--quiet", "refs/heads/main"); err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() == 1 {
			return versions, nil
		}
		return nil, err
	}
	out, err := output(ctx, repo, nil, "log", "refs/heads/main", "--format=%H%x00%ct%x00%s")
	if err != nil {
		return nil, err
	}
	for _, line := range strings.Split(out, "\n") {
		f := strings.SplitN(line, "\x00", 3)
		if len(f) != 3 {
			return nil, ErrInvalid
		}
		ts, err := strconv.ParseInt(f[1], 10, 64)
		if err != nil {
			return nil, err
		}
		versions = append(versions, Version{f[0], f[2], time.Unix(ts, 0).UTC()})
	}
	return versions, nil
}

// FileVersions follows a logical file across path changes and includes only
// snapshots from which the caller can actually open that file.
func (s *Store) FileVersions(ctx context.Context, ws, id, entry string) ([]Version, error) {
	if !fileID.MatchString(entry) {
		return nil, ErrInvalid
	}
	versions, err := s.List(ctx, ws, id)
	if err != nil {
		return nil, err
	}
	result := make([]Version, 0, len(versions))
	for _, v := range versions {
		m, err := s.Manifest(ctx, ws, id, v.Commit)
		if err != nil {
			return nil, err
		}
		for _, e := range m.Entries {
			if e.ID == entry && !e.Directory {
				result = append(result, v)
				break
			}
		}
	}
	return result, nil
}
func (s *Store) Manifest(ctx context.Context, ws, id, commit string) (Manifest, error) {
	var m Manifest
	repo := s.repo(ws, id)
	if !Hash.MatchString(commit) || git(ctx, repo, nil, io.Discard, "merge-base", "--is-ancestor", commit, "refs/heads/main") != nil {
		return m, ErrMissing
	}
	data, err := output(ctx, repo, nil, "cat-file", "blob", commit+":manifest.json")
	if err != nil {
		return m, err
	}
	err = json.Unmarshal([]byte(data), &m)
	return m, err
}
func (s *Store) File(ctx context.Context, ws, id, commit, entry string) (Entry, func(io.Writer) error, error) {
	m, err := s.Manifest(ctx, ws, id, commit)
	if err != nil {
		return Entry{}, nil, err
	}
	for _, e := range m.Entries {
		if e.ID == entry && !e.Directory {
			return e, func(w io.Writer) error { return git(ctx, s.repo(ws, id), nil, w, "cat-file", "blob", e.Object) }, nil
		}
	}
	return Entry{}, nil, ErrMissing
}
