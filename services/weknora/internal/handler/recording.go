package handler

import (
	"net/http"
	"strconv"
	"strings"

	werrors "github.com/Tencent/WeKnora/internal/errors"
	"github.com/Tencent/WeKnora/internal/logger"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"github.com/gin-gonic/gin"
)

// RecordingHandler exposes the recording lifecycle. All access is scoped to
// the caller's tenant and user; there is no admin cross-user read.
type RecordingHandler struct {
	service        interfaces.RecordingService
	kbService      interfaces.KnowledgeBaseService
	kbShareService interfaces.KBShareService
	agentShareSvc  interfaces.AgentShareService
	// cards enforces that a card-sourced upload comes from a card owned by the
	// caller, so a modified client cannot push another account's audio.
	cards interfaces.CardBindingService
}

func NewRecordingHandler(
	service interfaces.RecordingService,
	kbService interfaces.KnowledgeBaseService,
	kbShareService interfaces.KBShareService,
	agentShareService interfaces.AgentShareService,
	cards interfaces.CardBindingService,
) *RecordingHandler {
	return &RecordingHandler{
		service: service, kbService: kbService,
		kbShareService: kbShareService, agentShareSvc: agentShareService,
		cards: cards,
	}
}

func (h *RecordingHandler) Create(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		c.Error(err)
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body,
		types.RecordingMaxFileSizeBytes+(8<<20))
	if err := c.Request.ParseMultipartForm(32 << 20); err != nil {
		c.Error(werrors.NewBadRequestError("录音文件过大或格式不正确"))
		return
	}
	if c.Request.MultipartForm != nil {
		defer func() { _ = c.Request.MultipartForm.RemoveAll() }()
	}
	file, header, err := c.Request.FormFile("audio")
	if err != nil {
		c.Error(werrors.NewBadRequestError("audio file is required"))
		return
	}
	defer func() { _ = file.Close() }()
	duration, _ := strconv.Atoi(c.PostForm("duration_seconds"))
	source := strings.TrimSpace(c.PostForm("source"))
	cardSN := strings.TrimSpace(c.PostForm("card_sn"))
	deviceID := strings.TrimSpace(c.PostForm("device_id"))

	// Card audio must come from a card this account owns. Manual uploads (no
	// card) are exempt: they have no card serial by definition.
	if source != "upload" {
		if h.cards == nil {
			c.Error(werrors.NewServiceUnavailableError("card registry is not configured"))
			return
		}
		if err := h.cards.VerifyOwnership(ctx, creatorID, cardSN, deviceID); err != nil {
			c.Error(err)
			return
		}
	}

	recording, err := h.service.Create(ctx, tenantID, creatorID, header, types.RecordingCreateMeta{
		ID: strings.TrimSpace(c.PostForm("id")), Title: strings.TrimSpace(c.PostForm("title")),
		DurationSeconds: duration, Source: source,
		DeviceID: deviceID, CardSN: cardSN,
	})
	if err != nil {
		c.Error(err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": recording.ToClient()})
}

func (h *RecordingHandler) List(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		c.Error(err)
		return
	}
	limit, _ := strconv.Atoi(c.Query("limit"))
	rows, next, err := h.service.List(ctx, tenantID, creatorID, c.Query("cursor"), limit)
	if err != nil {
		c.Error(err)
		return
	}
	data := make([]*types.RecordingClient, 0, len(rows))
	for _, row := range rows {
		data = append(data, row.ToClient())
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": data, "next_cursor": next})
}

func (h *RecordingHandler) Get(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		c.Error(err)
		return
	}
	recording, err := h.service.Get(ctx, tenantID, creatorID, c.Param("id"))
	if err != nil {
		c.Error(err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": recording.ToClient()})
}

type patchRecordingRequest struct {
	Title   string                  `json:"title"`
	Summary *types.RecordingSummary `json:"summary"`
}

func (h *RecordingHandler) Patch(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		c.Error(err)
		return
	}
	var body patchRecordingRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.Error(werrors.NewBadRequestError("invalid recording patch"))
		return
	}
	recording, err := h.service.Patch(ctx, tenantID, creatorID, c.Param("id"), body.Title, body.Summary)
	if err != nil {
		c.Error(err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": recording.ToClient()})
}

type retryRecordingRequest struct {
	Stage string `json:"stage"`
}

func (h *RecordingHandler) Retry(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		c.Error(err)
		return
	}
	var body retryRecordingRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.Error(werrors.NewBadRequestError("invalid retry request"))
		return
	}
	if err := h.service.Retry(ctx, tenantID, creatorID, c.Param("id"), body.Stage); err != nil {
		c.Error(err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

type saveRecordingRequest struct {
	KnowledgeBaseID   string `json:"knowledge_base_id"`
	IncludeTranscript *bool  `json:"include_transcript"`
	IncludeAudio      bool   `json:"include_audio"`
}

func (h *RecordingHandler) Save(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		c.Error(err)
		return
	}
	var body saveRecordingRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		c.Error(werrors.NewBadRequestError("invalid save request"))
		return
	}
	kbID := strings.TrimSpace(body.KnowledgeBaseID)
	if kbID == "" {
		c.Error(werrors.NewBadRequestError("knowledge_base_id is required"))
		return
	}
	if _, err := resolveHandlerKBAccessFor(c, kbID, h.kbService, h.kbShareService,
		h.agentShareSvc, types.OrgRoleEditor); err != nil {
		c.Error(err)
		return
	}
	ctx = c.Request.Context()
	includeTranscript := true
	if body.IncludeTranscript != nil {
		includeTranscript = *body.IncludeTranscript
	}
	export, err := h.service.SaveToKB(ctx, tenantID, creatorID, c.Param("id"), kbID,
		types.RecordingSaveOptions{IncludeTranscript: includeTranscript, IncludeAudio: body.IncludeAudio})
	if err != nil {
		c.Error(err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": export})
}

func (h *RecordingHandler) Delete(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, creatorID, err := recordingCaller(c)
	if err != nil {
		c.Error(err)
		return
	}
	if err := h.service.Delete(ctx, tenantID, creatorID, c.Param("id")); err != nil {
		c.Error(err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

func recordingCaller(c *gin.Context) (uint64, string, error) {
	ctx := c.Request.Context()
	tenantID, ok := types.TenantIDFromContext(ctx)
	if !ok || tenantID == 0 {
		return 0, "", werrors.NewUnauthorizedError("Unauthorized")
	}
	creatorID, ok := types.UserIDFromContext(ctx)
	if !ok || strings.TrimSpace(creatorID) == "" {
		return 0, "", werrors.NewUnauthorizedError("Unauthorized")
	}
	logger.Debugf(ctx, "recording request tenant=%d user=%s", tenantID, creatorID)
	return tenantID, creatorID, nil
}
