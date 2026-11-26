package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Tencent/WeKnora/internal/config"
	"github.com/Tencent/WeKnora/internal/middleware"
	"github.com/Tencent/WeKnora/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func boolPtr(v bool) *bool { return &v }

func tenantModelsConfig() *config.Config {
	return &config.Config{Tenant: &config.TenantConfig{AllowTenantModelManagement: boolPtr(true)}}
}

// newGuardRouter mounts CreateModel with an optional system-admin principal so
// both the token-level and the principal-level decisions are covered.
func newGuardRouter(cfg *config.Config, systemAdmin bool) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(middleware.ErrorHandler())
	router.POST("/models", func(c *gin.Context) {
		ctx := c.Request.Context()
		if systemAdmin {
			ctx = context.WithValue(ctx, types.SystemAdminContextKey, true)
		}
		c.Request = c.Request.WithContext(ctx)
		c.Next()
	}, NewModelHandler(&stubPatchModelService{}, cfg).CreateModel)

	return router
}

func postModel(router *gin.Engine) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/models", strings.NewReader(`{"name":"m","type":"KnowledgeQA","source":"remote","parameters":{}}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	return rec
}

func TestModelWriteBlockedForTenantsByDefault(t *testing.T) {
	rec := postModel(newGuardRouter(nil, false))

	assert.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "平台统一配置")
}

func TestModelWriteBlockedForTenantEvenWhenConfigMissingTenant(t *testing.T) {
	rec := postModel(newGuardRouter(&config.Config{}, false))

	assert.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
}

func TestModelWriteAllowedForSystemAdmin(t *testing.T) {
	rec := postModel(newGuardRouter(nil, true))

	assert.NotEqual(t, http.StatusForbidden, rec.Code, rec.Body.String())
}

func TestModelWriteAllowedWhenDeploymentOptsIn(t *testing.T) {
	rec := postModel(newGuardRouter(tenantModelsConfig(), false))

	assert.NotEqual(t, http.StatusForbidden, rec.Code, rec.Body.String())
}
