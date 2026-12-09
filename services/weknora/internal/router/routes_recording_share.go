package router

import (
	"github.com/gin-gonic/gin"

	"github.com/Tencent/WeKnora/internal/handler"
)

// RegisterRecordingShareRoutes wires the *management* side of share links.
//
// Deliberately JWT-only (no apiKeyGroup): minting a public read capability for a
// user's recording is not something an API key should be able to do, and the
// default-deny gate already rejects undeclared routes for API-key callers. The
// public read side lives outside /api/v1 in NewRouter, before the auth
// middleware.
func RegisterRecordingShareRoutes(r *gin.RouterGroup, h *handler.RecordingShareHandler, g *rbacGuards) {
	if h == nil {
		return
	}

	shares := r.Group("/recording-shares")
	shares.POST("", g.Contributor(), h.Create)
	shares.GET("", g.Viewer(), h.List)
	shares.DELETE("/:id", g.Contributor(), h.Revoke)
}
