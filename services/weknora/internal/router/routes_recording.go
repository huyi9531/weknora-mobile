package router

import (
	"github.com/gin-gonic/gin"

	"github.com/Tencent/WeKnora/internal/handler"
)

// RegisterRecordingRoutes wires the per-user recording lifecycle. API keys
// need full access; JWT callers use the normal role floors. The save endpoint
// additionally resolves and enforces Editor access on the target KB inside
// the handler.
func RegisterRecordingRoutes(r *gin.RouterGroup, h *handler.RecordingHandler, g *rbacGuards) {
	recordings := g.apiKeyGroup(r.Group("/recordings"), apiKeyFullAccess())
	recordings.POST("", g.Contributor(), h.Create)
	recordings.GET("", g.Viewer(), h.List)
	recordings.GET("/:id", g.Viewer(), h.Get)
	recordings.PATCH("/:id", g.Contributor(), h.Patch)
	recordings.POST("/:id/retry", g.Contributor(), h.Retry)
	recordings.POST("/:id/save", g.Contributor(), h.Save)
	recordings.DELETE("/:id", g.Contributor(), h.Delete)
}
