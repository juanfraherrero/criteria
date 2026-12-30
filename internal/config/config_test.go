package config

import (
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
)

const token = "crt_0123456789abcdef0123456789ABCDEFghijklmn"

func TestSaveAndLoadKeepTheTokenPrivate(t *testing.T) {
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
	home := t.TempDir()
	if err := Save(home, Config{Server: "http://example.test:3000/", Token: token}); err != nil {
		t.Fatal(err)
	}
	c, err := Load(home)
	if err != nil {
		t.Fatal(err)
	}
	if c.Server != "http://example.test:3000" || c.Token != token || !c.Sends() {
		t.Fatalf("loaded %+v", c)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(filepath.Join(home, File))
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("config.json mode %v, want 0600", info.Mode().Perm())
		}
	}
}

func TestEnvironmentOverridesConfig(t *testing.T) {
	home := t.TempDir()
	if err := Save(home, Config{Server: "http://file.test", Token: token}); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CRITERIA_SERVER", "http://env.test")
	t.Setenv("CRITERIA_TOKEN", "from-env")
	c, err := Load(home)
	if err != nil {
		t.Fatal(err)
	}
	if c.Server != "http://env.test" || c.Token != "from-env" {
		t.Fatalf("loaded %+v", c)
	}
}

func TestNoConfigMeansNoServer(t *testing.T) {
	t.Setenv("CRITERIA_SERVER", "")
	t.Setenv("CRITERIA_TOKEN", "")
	c, err := Load(t.TempDir())
	if err != nil || c.Sends() {
		t.Fatalf("got %+v, %v; want no server", c, err)
	}
}

func TestValidate(t *testing.T) {
	for _, c := range []Config{
		{Server: "189.12.111.83:3000", Token: token}, // no scheme
		{Server: "ftp://host", Token: token},
		{Server: "http://host:3000", Token: "short"},
		{Server: "http://host:3000", Token: "0123456789abcdef0123456789abcdef"}, // a shared token from before organizations
	} {
		if c.Validate() == nil {
			t.Errorf("%+v passed", c)
		}
	}
	if err := (Config{Server: "http://189.12.111.83:3000", Token: token}).Validate(); err != nil {
		t.Error(err)
	}
}

func TestInstallationIDIsCreatedOnceAndShared(t *testing.T) {
	home := t.TempDir()
	ids := make([]string, 16)
	var wg sync.WaitGroup
	for i := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			id, err := InstallationID(home)
			if err != nil {
				t.Error(err)
			}
			ids[i] = id
		}()
	}
	wg.Wait()
	for _, id := range ids {
		if id != ids[0] || !uuidRE.MatchString(id) {
			t.Fatalf("ids %v: want one valid UUID", ids)
		}
	}
	again, err := InstallationID(home)
	if err != nil || again != ids[0] {
		t.Fatalf("second call: %q, %v", again, err)
	}
}
