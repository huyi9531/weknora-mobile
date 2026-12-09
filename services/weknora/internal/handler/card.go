package handler

import (
	"net/http"
	"strings"

	"github.com/Tencent/WeKnora/internal/logger"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/Tencent/WeKnora/internal/types/interfaces"
	"github.com/gin-gonic/gin"
)

// CardHandler exposes the one-account-per-card registry. Every route is scoped to
// the signed-in user: there is no admin cross-user read, and Lookup never reveals
// who owns a card because the endpoint is enumerable by MAC.
type CardHandler struct {
	service interfaces.CardBindingService
}

func NewCardHandler(service interfaces.CardBindingService) *CardHandler {
	return &CardHandler{service: service}
}

type cardBindRequest struct {
	SN   string `json:"sn"`
	MAC  string `json:"mac"`
	Name string `json:"name"`
}

func cardCaller(c *gin.Context) (uint64, string, error) {
	return recordingCaller(c)
}

// LookupCard godoc
// @Summary      查询录音卡归属
// @Description  按 MAC 查询录音卡归属，只返回 mine/other/unbound 三态，不返回卡片属于谁。
// @Tags         Recording
// @Produce      json
// @Param        mac  query     string  true  "录音卡 MAC"
// @Success      200  {object}  map[string]interface{}  "归属状态"
// @Failure      400  {object}  map[string]interface{}         "缺少 MAC"
// @Security     Bearer
// @Router       /cards/lookup [get]
func (h *CardHandler) Lookup(c *gin.Context) {
	ctx := c.Request.Context()
	_, userID, err := cardCaller(c)
	if err != nil {
		_ = c.Error(err)

		return
	}

	state, err := h.service.Lookup(ctx, userID, c.Query("mac"))
	if err != nil {
		c.Error(err) //nolint:errcheck // gin records the error for the middleware

		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"state": state}})
}

// BindCard godoc
// @Summary      绑定录音卡
// @Description  把录音卡绑定到当前账号；幂等，卡已被他人绑定时返回 409。
// @Tags         Recording
// @Accept       json
// @Produce      json
// @Param        body  body      handler.cardBindRequest  true  "卡片标识"
// @Success      200   {object}  map[string]interface{}   "绑定结果"
// @Failure      409   {object}  map[string]interface{}          "已绑定其他账号"
// @Security     Bearer
// @Router       /cards/bind [post]
func (h *CardHandler) Bind(c *gin.Context) {
	ctx := c.Request.Context()
	tenantID, userID, err := cardCaller(c)
	if err != nil {
		_ = c.Error(err)

		return
	}

	var body cardBindRequest
	if bindErr := c.ShouldBindJSON(&body); bindErr != nil {
		c.Error(bindErr) //nolint:errcheck // gin records the error for the middleware

		return
	}

	binding, err := h.service.Bind(ctx, userID, tenantID, body.SN, body.MAC, body.Name)
	if err != nil {
		c.Error(err) //nolint:errcheck // gin records the error for the middleware

		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "data": cardBindingPayload(binding)})
}

// UnbindCard godoc
// @Summary      解绑录音卡
// @Description  仅卡片所有者可解绑；sn 与 mac 至少提供一个。
// @Tags         Recording
// @Produce      json
// @Param        sn   query     string  false  "录音卡序列号"
// @Param        mac  query     string  false  "录音卡 MAC"
// @Success      200  {object}  map[string]interface{}  "解绑结果"
// @Failure      403  {object}  map[string]interface{}         "不是卡片所有者"
// @Failure      404  {object}  map[string]interface{}         "卡片未绑定"
// @Security     Bearer
// @Router       /cards/bind [delete]
func (h *CardHandler) Unbind(c *gin.Context) {
	ctx := c.Request.Context()
	_, userID, err := cardCaller(c)
	if err != nil {
		_ = c.Error(err)

		return
	}

	if err := h.service.Unbind(ctx, userID, c.Query("sn"), c.Query("mac")); err != nil {
		c.Error(err) //nolint:errcheck // gin records the error for the middleware

		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true})
}

// ListCards godoc
// @Summary      列出已绑定的录音卡
// @Description  返回当前账号绑定的全部录音卡，用于换手机后自动认回。
// @Tags         Recording
// @Produce      json
// @Success      200  {object}  map[string]interface{}  "已绑定的卡片"
// @Security     Bearer
// @Router       /cards [get]
func (h *CardHandler) List(c *gin.Context) {
	ctx := c.Request.Context()
	_, userID, err := cardCaller(c)
	if err != nil {
		_ = c.Error(err)

		return
	}

	bindings, err := h.service.List(ctx, userID)
	if err != nil {
		logger.ErrorWithFields(ctx, err, map[string]interface{}{"user_id": userID})
		c.Error(err) //nolint:errcheck // gin records the error for the middleware

		return
	}

	payload := make([]gin.H, 0, len(bindings))
	for _, binding := range bindings {
		payload = append(payload, cardBindingPayload(binding))
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "data": payload})
}

func cardBindingPayload(binding *types.CardBinding) gin.H {
	if binding == nil {
		return gin.H{}
	}

	sn := ""
	if binding.SN != nil {
		sn = strings.TrimSpace(*binding.SN)
	}

	return gin.H{
		"sn":          sn,
		"mac":         binding.MAC,
		"device_name": binding.DeviceName,
		"bound_at":    binding.BoundAt,
	}
}
