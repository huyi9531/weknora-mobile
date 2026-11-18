package postgres

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// 排除谓词必须能作为独立 SQL 片段拼到 BM25 扫描的外层。
//
// 背景：谓词里包含 substr(...) 与 ||，ParadeDB 的 BM25 扫描无法把
// 「含表达式的 NOT」下推成 Tantivy 查询，会报
// `Unsupported query shape (SQLSTATE XX000)`。KeywordsRetrieve 因此改成
// 「先扫出候选 → 外层过滤」，这个函数就是外层用的片段。
func TestGeneratedQuestionExclusionRaw(t *testing.T) {
	t.Run("no kb ids means no predicate", func(t *testing.T) {
		sql, vars := generatedQuestionExclusionRaw(nil)
		require.Empty(t, sql)
		require.Nil(t, vars)
	})

	t.Run("placeholders and vars stay in sync", func(t *testing.T) {
		sql, vars := generatedQuestionExclusionRaw([]string{"kb-1", "kb-2"})
		require.Contains(t, sql, "NOT (knowledge_base_id IN (?, ?)")
		require.Contains(t, sql, "substr(source_id")
		require.Equal(t, []interface{}{"kb-1", "kb-2"}, vars)
	})
}
