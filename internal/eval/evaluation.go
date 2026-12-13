package eval

import "regexp"

// Evaluation is how good a shadow's result is, beyond the repo's own check
// (the `evaluation` object of POST /v1/analysis/replays).
type Evaluation struct {
	HiddenPassed *int     `json:"hiddenPassed,omitempty"` // the PR's tests, never seen by the agent
	HiddenTotal  *int     `json:"hiddenTotal,omitempty"`
	TestsRun     bool     `json:"testsRun"` // the agent changed a test file
	Files        []string `json:"files,omitempty"`
}

// These mirror isTestPath in server/src/pipeline/complexity/complexity.ts:
// a rule changed there changes here.
var (
	testDir  = regexp.MustCompile(`(?i)(^|/)(__tests__|tests?)/`)
	testFile = regexp.MustCompile(`(?i)(\.(spec|test)\.[a-z0-9]+$)|(_test\.go$)|((^|/)test_[^/]*\.py$)`)
)

// IsTestPath says whether a path looks like a test.
func IsTestPath(path string) bool { return testDir.MatchString(path) || testFile.MatchString(path) }

const (
	maxFiles   = 200 // the server's limits on evaluation.files
	maxFileLen = 300
)

// Evaluate builds a run's evaluation. hidden is nil when the PR's tests were
// not run (no merged feature, or no test files); otherwise it says whether
// they passed.
func Evaluate(changed []string, hidden *bool) Evaluation {
	e := Evaluation{}
	for _, f := range changed {
		if IsTestPath(f) {
			e.TestsRun = true
		}
		if len(e.Files) < maxFiles && len(f) <= maxFileLen {
			e.Files = append(e.Files, f)
		}
	}
	if hidden != nil {
		passed, total := 0, 1
		if *hidden {
			passed = 1
		}
		e.HiddenPassed, e.HiddenTotal = &passed, &total
	}
	return e
}
