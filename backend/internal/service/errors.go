package service

// ForbiddenError indicates the target resource is read-only for the caller (HTTP 403).
type ForbiddenError struct{ Err error }

func (e *ForbiddenError) Error() string { return e.Err.Error() }
func (e *ForbiddenError) Unwrap() error { return e.Err }

// TooLargeError indicates a request payload exceeds a configured limit (HTTP 413).
type TooLargeError struct{ Err error }

func (e *TooLargeError) Error() string { return e.Err.Error() }
func (e *TooLargeError) Unwrap() error { return e.Err }

// ConflictError indicates an optimistic concurrency conflict (HTTP 409).
type ConflictError struct{ Err error }

func (e *ConflictError) Error() string { return e.Err.Error() }
func (e *ConflictError) Unwrap() error { return e.Err }
