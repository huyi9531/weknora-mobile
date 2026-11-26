package router

import (
	"github.com/gin-gonic/gin"

	"github.com/Tencent/WeKnora/internal/handler"
)

// RegisterCardRoutes wires the one-account-per-card registry.
//
// These routes are deliberately JWT-only: an API key must not be able to claim or
// release a physical card, and the cards belong to a user rather than to a tenant
// role. Ownership is enforced inside the service.
func RegisterCardRoutes(r *gin.RouterGroup, h *handler.CardHandler, g *rbacGuards) {
	if h == nil {
		return
	}

	cards := r.Group("/cards")
	cards.GET("/lookup", g.Viewer(), h.Lookup)
	cards.POST("/bind", g.Viewer(), h.Bind)
	cards.DELETE("/bind", g.Viewer(), h.Unbind)
	cards.GET("", g.Viewer(), h.List)
}
