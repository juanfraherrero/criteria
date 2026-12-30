// Package deploy carries the files `criteria up` writes to run a server on
// the developer's own machine: the same compose.yaml and initdb scripts
// deploy/setup.sh uses, embedded in the binary so nobody has to clone the repo.
package deploy

import "embed"

// Files holds compose.yaml and initdb/*.sh.
//
//go:embed compose.yaml initdb/*.sh
var Files embed.FS
