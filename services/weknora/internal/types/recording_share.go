package types

import "time"

const (
	// RecordingShareMaxBodyBytes caps one snapshot. A two-hour transcript is
	// roughly 100 KiB; the cap is headroom for a pathological summary, not a
	// product limit.
	RecordingShareMaxBodyBytes = 512 << 10
	// RecordingShareMaxTitleRunes keeps the title inside the column without
	// letting a pasted paragraph become the heading.
	RecordingShareMaxTitleRunes = 200
	// RecordingSharePublicPathPrefix is where anonymous readers land. One route
	// serves both shapes: /share/<token> for people and /share/<token>.md for
	// agents. The word "share" is deliberate: the public path is visible to
	// whoever receives the link, so it carries no trace of the upstream project
	// name that the rest of the API is mounted under.
	RecordingSharePublicPathPrefix = "/share/"
	// RecordingShareDefaultTTLDays is what the app gets when it omits ttl_days.
	RecordingShareDefaultTTLDays = 7
)

// RecordingShareAllowedTTLDays is the whole lifetime menu. A share link is a
// capability handed to a third party, so "forever" is deliberately not offered.
var RecordingShareAllowedTTLDays = []int{1, 3, 7}

// RecordingShare is one read-only snapshot of a recording, reachable without a
// session by whoever holds the token.
//
// It is a snapshot on purpose: `recordings` rows are 24-hour drafts and the
// cleanup ticker deletes the row together with the audio, so a link that joined
// back to the recording would die within a day. The body is copied at share
// time, which also makes revoke / edit / delete independent of that lifecycle.
type RecordingShare struct {
	ID        string `json:"id" gorm:"type:varchar(36);primaryKey"`
	Token     string `json:"-" gorm:"type:varchar(64);not null;uniqueIndex:uq_recording_shares_token"`
	TenantID  uint64 `json:"-" gorm:"not null;index:idx_recording_shares_owner,priority:1"`
	CreatorID string `json:"-" gorm:"type:varchar(128);not null;index:idx_recording_shares_owner,priority:2"`
	// RecordingID ties the snapshot to the recording the owner shared. It is a
	// plain column, not a foreign key: the recording row may be gone while the
	// link is still alive.
	RecordingID    string     `json:"recording_id" gorm:"type:varchar(36);not null;default:'';index:idx_recording_shares_recording"`
	Title          string     `json:"title" gorm:"type:varchar(255);not null;default:''"`
	BodyMD         string     `json:"-" gorm:"column:body_md;type:text;not null"`
	ExpiresAt      time.Time  `json:"expires_at" gorm:"not null;index:idx_recording_shares_expires_at"`
	RevokedAt      *time.Time `json:"revoked_at,omitempty"`
	AccessCount    int        `json:"access_count" gorm:"not null;default:0"`
	LastAccessedAt *time.Time `json:"last_accessed_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
}

func (RecordingShare) TableName() string { return "recording_shares" }

// IsActive reports whether a reader may still resolve this share. Revocation is
// checked before expiry so a revoked link reads as "expired" to the outside.
func (s *RecordingShare) IsActive(now time.Time) bool {
	return s != nil && s.RevokedAt == nil && s.ExpiresAt.After(now)
}

// Path is the human-facing URL suffix. The app prefixes it with the API base,
// because nginx strips the /weknora prefix before the request reaches us.
func (s *RecordingShare) Path() string {
	if s == nil {
		return ""
	}

	return RecordingSharePublicPathPrefix + s.Token
}

// MarkdownPath is the machine-facing URL suffix. Agents fetch this one; it is
// the reason the feature exists.
func (s *RecordingShare) MarkdownPath() string {
	if s == nil {
		return ""
	}

	return RecordingSharePublicPathPrefix + s.Token + ".md"
}

// RecordingShareInput is what the app submits. The body is rendered on the
// device (renderRecordingShareText) so the server never grows a second Markdown
// formatter and a recording that only exists on the phone is still shareable.
type RecordingShareInput struct {
	RecordingID string
	Title       string
	Markdown    string
	TTLDays     int
}

// RecordingShareClient is the owner-side view. It carries the path rather than
// the raw token so the app cannot accidentally build a different URL shape.
type RecordingShareClient struct {
	ID             string     `json:"id"`
	Path           string     `json:"path"`
	MarkdownPath   string     `json:"markdown_path"`
	RecordingID    string     `json:"recording_id"`
	Title          string     `json:"title"`
	ExpiresAt      time.Time  `json:"expires_at"`
	AccessCount    int        `json:"access_count"`
	LastAccessedAt *time.Time `json:"last_accessed_at,omitempty"`
	CreatedAt      time.Time  `json:"created_at"`
}

func (s *RecordingShare) ToClient() *RecordingShareClient {
	if s == nil {
		return nil
	}

	return &RecordingShareClient{
		ID:             s.ID,
		Path:           s.Path(),
		MarkdownPath:   s.MarkdownPath(),
		RecordingID:    s.RecordingID,
		Title:          s.Title,
		ExpiresAt:      s.ExpiresAt,
		AccessCount:    s.AccessCount,
		LastAccessedAt: s.LastAccessedAt,
		CreatedAt:      s.CreatedAt,
	}
}

// Recording share error messages are stable, client-visible identifiers.
const (
	RecordingShareErrMissingRecording = "recording_share_missing_recording"
	RecordingShareErrEmptyBody        = "recording_share_empty_body"
	RecordingShareErrBodyTooLarge     = "recording_share_body_too_large"
	RecordingShareErrInvalidTTL       = "recording_share_invalid_ttl"
	RecordingShareErrNotFound         = "recording_share_not_found"
)
