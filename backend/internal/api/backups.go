package api

import "mongoui/internal/service"

type BackupTask = service.BackupTask

// Compatibility wrappers for package-local tests; implementations live in
// internal/service.
func writeBackupChecksum(target string, sum []byte) error {
	return service.WriteBackupChecksum(target, sum)
}

func verifyBackupChecksum(path string) (bool, error) {
	return service.VerifyBackupChecksum(path)
}
