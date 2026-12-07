package api

import (
	"context"
	"log/slog"
	"time"

	"github.com/eliaslennig/NexMCPanel/internal/jobs"
	"github.com/jackc/pgx/v5/pgxpool"
)

// StartBackupScheduler launches the scheduled-backup loop; only the pool is
// needed since scheduling never touches sessions, config or the hub.
func StartBackupScheduler(ctx context.Context, pool *pgxpool.Pool) {
	go (&deps{pool: pool}).RunBackupScheduler(ctx)
}

// RunBackupScheduler periodically enqueues due scheduled backups and prunes
// backups beyond each server's retention limit. It runs inside nex-api so it
// works with both the embedded and the standalone scheduler deployment.
func (d *deps) RunBackupScheduler(ctx context.Context) {
	t := time.NewTicker(60 * time.Second)
	defer t.Stop()
	d.runBackupSchedule(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			d.runBackupSchedule(ctx)
		}
	}
}

func (d *deps) runBackupSchedule(ctx context.Context) {
	d.enqueueDueBackups(ctx)
	d.pruneBackups(ctx)
}

// enqueueDueBackups creates a backup for every server whose
// backup_interval_min has elapsed since its last backup attempt.
func (d *deps) enqueueDueBackups(ctx context.Context) {
	rows, err := d.pool.Query(ctx,
		`SELECT id, node_id::text, owner_id::text, backup_world_only FROM servers s
		 WHERE s.backup_interval_min > 0
		   AND s.status <> 'installing'
		   AND COALESCE(s.node_id::text,'') <> ''
		   AND NOT EXISTS (SELECT 1 FROM backups b WHERE b.server_id=s.id AND b.status='creating')
		   AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.server_id=s.id AND j.type=$1 AND j.status IN ('queued','running'))
		   AND NOT EXISTS (SELECT 1 FROM backups b WHERE b.server_id=s.id
		                   AND b.status IN ('ready','failed','creating')
		                   AND b.created_at > now() - make_interval(mins => s.backup_interval_min))`,
		jobs.TypeBackupCreate)
	if err != nil {
		slog.Error("backup schedule query failed", "err", err)
		return
	}
	type due struct {
		id, nodeID, ownerID string
		worldOnly           bool
	}
	var list []due
	for rows.Next() {
		var x due
		if err := rows.Scan(&x.id, &x.nodeID, &x.ownerID, &x.worldOnly); err == nil {
			list = append(list, x)
		}
	}
	rows.Close()

	for _, x := range list {
		var backupID string
		name := "auto-" + time.Now().UTC().Format("20060102-150405")
		if x.worldOnly {
			name += "-world"
		}
		err := d.pool.QueryRow(ctx,
			`INSERT INTO backups (server_id, name, status, created_by)
			 VALUES ($1,$2,'creating',$3) RETURNING id`,
			x.id, name, x.ownerID).Scan(&backupID)
		if err != nil {
			slog.Error("scheduled backup record failed", "server", x.id, "err", err)
			continue
		}
		params := map[string]string{"backup_id": backupID}
		if x.worldOnly {
			params["world_only"] = "1"
		}
		if _, err := d.enqueueServerJob(ctx, jobs.TypeBackupCreate, x.id, x.nodeID, x.ownerID, params); err != nil {
			slog.Error("scheduled backup enqueue failed", "server", x.id, "err", err)
			_, _ = d.pool.Exec(ctx, `UPDATE backups SET status='failed', error=$2, completed_at=now() WHERE id=$1`,
				backupID, "enqueue failed: "+err.Error())
		}
	}
}

// pruneBackups marks backups beyond each server's backup_keep as deleted.
// backup_keep = 0 disables retention pruning.
func (d *deps) pruneBackups(ctx context.Context) {
	_, err := d.pool.Exec(ctx,
		`UPDATE backups b SET status='deleted', completed_at=now()
		 FROM (
		   SELECT id, server_id,
		          row_number() OVER (PARTITION BY server_id ORDER BY created_at DESC) AS rn
		   FROM backups WHERE status='ready'
		 ) ranked
		 JOIN servers s ON s.id = ranked.server_id
		 WHERE b.id = ranked.id AND s.backup_keep > 0 AND ranked.rn > s.backup_keep`)
	if err != nil {
		slog.Error("backup retention prune failed", "err", err)
	}
}
