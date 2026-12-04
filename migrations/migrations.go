// Package migrations embeds the SQL schema migrations shipped with NEX.
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
