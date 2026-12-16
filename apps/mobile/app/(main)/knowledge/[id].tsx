import { AppMarkdownView } from '@open-webui-react-native/mobile/shared/features/markdown-view';
import { PNoteImportContent } from '@open-webui-react-native/mobile/shared/features/pnote';
import { useAudioRecorder } from '@open-webui-react-native/mobile/shared/features/use-audio-recorder';
import { ScreenWrapper } from '@open-webui-react-native/mobile/shared/ui/screen-wrapper';
import { colors, useColorScheme } from '@open-webui-react-native/mobile/shared/ui/styles';
import {
  AppBottomSheet,
  AppButton,
  ActionSheetItem,
  AppHeader,
  AppPressable,
  AppSpinner,
  AppText,
  BottomSheetTextInput,
  Icon,
  IconButton,
  View,
} from '@open-webui-react-native/mobile/shared/ui/ui-kit';
import {
  cancelDocumentParse,
  listModels,
  createManualDocument,
  createUrlDocument,
  deleteDocument,
  deleteKnowledgeBase,
  getKnowledgeBase,
  hybridSearch,
  listDocuments,
  previewDocument,
  reparseDocument,
  toggleKnowledgeBasePin,
  updateKnowledgeBase,
  uploadDocumentFile,
  type WkKnowledgeDocument,
  type WkSearchResult,
} from '@open-webui-react-native/shared/data-access/weknora';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { decode } from 'base64-arraybuffer';
import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import React, { ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, RefreshControl, ScrollView, TextInput } from 'react-native';
import { WebView } from 'react-native-webview';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';

const ACTIVE_STATUSES = new Set(['pending', 'processing', 'finalizing']);

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const previewBaseCss = (isDark: boolean): string => {
  const background = isDark ? colors.darkBackgroundPrimary : colors.backgroundPrimary;
  const text = isDark ? colors.darkInkBody : colors.textPrimary;

  return `html{color-scheme:${isDark ? 'dark' : 'light'};background:${background} !important}body{margin:0;padding:16px;background:${background} !important;color:${text} !important;font-family:sans-serif;font-size:16px;line-height:1.7}pre{margin:0;white-space:pre-wrap;word-break:break-word;font-family:monospace}`;
};

/** Adds the theme stylesheet without assuming the document has a <head>. */
const themeHtmlDocument = (raw: string, css: string): string => {
  const style = `<style>${css}</style>`;

  if (/<\/head>/i.test(raw)) {
    return raw.replace(/<\/head>/i, `${style}</head>`);
  }

  if (/<html[^>]*>/i.test(raw)) {
    return raw.replace(
      /<html[^>]*>/i,
      (match) => `${match}<head><meta name="viewport" content="width=device-width, initial-scale=1">${style}</head>`,
    );
  }

  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">${style}</head><body>${raw}</body></html>`;
};

const plainSnippet = (value: string): string =>
  value
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`>]/g, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

const recordingFileName = (): string => {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');

  return `录音-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.m4a`;
};

const parseStatusLabel = (status: string): string => {
  switch (status) {
    case 'pending':
      return '排队中';
    case 'processing':
      return '解析中';
    case 'finalizing':
      return '收尾中';
    case 'completed':
      return '已解析';
    case 'failed':
      return '失败';
    case 'deleting':
      return '删除中';
    case 'cancelled':
      return '已取消';
    default:
      return status;
  }
};

export default function KnowledgeDetailScreen(): ReactElement {
  const { isDarkColorScheme } = useColorScheme();
  const iconMutedColor = isDarkColorScheme ? colors.darkInkMuted : colors.inkMuted;
  const iconFaintColor = isDarkColorScheme ? colors.darkInkMuted : colors.inkFaint;
  const searchPlaceholderColor = isDarkColorScheme ? colors.darkInkMuted : colors.inkFaint2;
  const previewBackground = isDarkColorScheme ? colors.darkBackgroundPrimary : colors.backgroundPrimary;
  const params = useLocalSearchParams<{ id: string }>();
  const knowledgeBaseId = Array.isArray(params.id) ? params.id[0] : params.id;
  const queryClient = useQueryClient();
  const addSheetRef = useRef<BottomSheetModal>(null);
  const composeSheetRef = useRef<BottomSheetModal>(null);
  const actionsSheetRef = useRef<BottomSheetModal>(null);
  const editSheetRef = useRef<BottomSheetModal>(null);
  const previewSheetRef = useRef<BottomSheetModal>(null);
  const recordingSheetRef = useRef<BottomSheetModal>(null);
  const pnoteSheetRef = useRef<BottomSheetModal>(null);
  const recordingSessionRef = useRef(0);
  const [pnoteSession, setPnoteSession] = useState(0);

  const { startRecording: startAudioRecording, stopRecording: stopAudioRecording } = useAudioRecorder();
  const stopRecordingRef = useRef(stopAudioRecording);
  stopRecordingRef.current = stopAudioRecording;
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [isUploadingRecording, setIsUploadingRecording] = useState(false);

  const [composeMode, setComposeMode] = useState<'manual' | 'url' | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docContent, setDocContent] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewDoc, setPreviewDoc] = useState<WkKnowledgeDocument | null>(null);
  const [previewData, setPreviewData] = useState<{ contentType: string; base64: string } | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);

  const knowledgeBaseQuery = useQuery({
    queryKey: ['weknora', 'knowledge-base', knowledgeBaseId],
    queryFn: () => getKnowledgeBase(knowledgeBaseId),
    enabled: Boolean(knowledgeBaseId),
  });

  const asrModelsQuery = useQuery({
    queryKey: ['weknora', 'models', 'ASR'],
    queryFn: () => listModels('ASR'),
    enabled: Boolean(knowledgeBaseId),
  });

  const asrModels = asrModelsQuery.data ?? [];
  const defaultAsrModel =
    asrModels.find((model) => model.is_builtin && model.is_default) ??
    asrModels.find((model) => model.is_builtin) ??
    asrModels.find((model) => model.is_default) ??
    asrModels[0];
  const defaultAsrModelId = defaultAsrModel?.id ?? '';
  const asrEnsuredRef = useRef<string | null>(null);

  const documentsQuery = useQuery({
    queryKey: ['weknora', 'documents', knowledgeBaseId],
    queryFn: () => listDocuments(knowledgeBaseId, 1, 50),
    enabled: Boolean(knowledgeBaseId),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];

      return items.some((item) => ACTIVE_STATUSES.has(item.parse_status)) ? 3000 : false;
    },
  });

  const refreshDocuments = useCallback(async (): Promise<void> => {
    await queryClient.invalidateQueries({
      queryKey: ['weknora', 'documents', knowledgeBaseId],
    });
  }, [knowledgeBaseId, queryClient]);

  const ensureKbAsr = useCallback(async (): Promise<boolean> => {
    const knowledgeBase = knowledgeBaseQuery.data;

    if (!knowledgeBase) {
      return false;
    }

    if (knowledgeBase.asr_config?.enabled && knowledgeBase.asr_config.model_id) {
      return true;
    }

    if (!defaultAsrModelId) {
      return false;
    }

    try {
      await updateKnowledgeBase(knowledgeBase.id, {
        name: knowledgeBase.name,
        description: knowledgeBase.description,
        asrModelId: defaultAsrModelId,
        asrLanguage: 'zh',
      });
      await queryClient.invalidateQueries({
        queryKey: ['weknora', 'knowledge-base', knowledgeBaseId],
      });

      return true;
    } catch {
      return false;
    }
  }, [defaultAsrModelId, knowledgeBaseId, knowledgeBaseQuery.data, queryClient]);

  useEffect(() => {
    const knowledgeBase = knowledgeBaseQuery.data;

    if (!knowledgeBase || !defaultAsrModelId) {
      return;
    }

    if (knowledgeBase.asr_config?.enabled && knowledgeBase.asr_config.model_id) {
      return;
    }

    if (asrEnsuredRef.current === knowledgeBase.id) {
      return;
    }

    asrEnsuredRef.current = knowledgeBase.id;
    void ensureKbAsr().then((ok) => {
      if (!ok) {
        asrEnsuredRef.current = null;
      }
    });
  }, [defaultAsrModelId, ensureKbAsr, knowledgeBaseQuery.data]);

  const searchResultsQuery = useQuery({
    queryKey: ['weknora', 'kb-search', knowledgeBaseId, searchQuery],
    queryFn: () => hybridSearch(knowledgeBaseId, searchQuery),
    enabled: Boolean(knowledgeBaseId && searchQuery),
  });

  useEffect(() => {
    if (!isRecording) {
      return;
    }

    const interval = setInterval(() => setRecordSeconds((seconds) => seconds + 1), 1000);

    return () => clearInterval(interval);
  }, [isRecording]);

  useEffect(
    () => () => {
      recordingSessionRef.current += 1;
      void stopRecordingRef.current();
    },
    [],
  );

  const openAddSheet = (): void => {
    requestAnimationFrame(() => addSheetRef.current?.present());
  };

  const openCompose = (mode: 'manual' | 'url'): void => {
    setComposeMode(mode);
    setDocTitle('');
    setDocContent('');
    setDocUrl('');
    addSheetRef.current?.close();
    requestAnimationFrame(() => composeSheetRef.current?.present());
  };

  const closeCompose = (): void => {
    composeSheetRef.current?.close();
    setComposeMode(null);
  };

  const openActions = (): void => {
    setEditName(knowledgeBaseQuery.data?.name || '');
    setEditDescription(knowledgeBaseQuery.data?.description || '');
    requestAnimationFrame(() => actionsSheetRef.current?.present());
  };

  const openEdit = (): void => {
    actionsSheetRef.current?.close();
    requestAnimationFrame(() => editSheetRef.current?.present());
  };

  const togglePin = async (): Promise<void> => {
    try {
      await toggleKnowledgeBasePin(knowledgeBaseId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-base', knowledgeBaseId] }),
        queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-bases'] }),
      ]);
      actionsSheetRef.current?.close();
    } catch (pinError) {
      Alert.alert('操作失败', pinError instanceof Error ? pinError.message : '无法切换置顶');
    }
  };

  const saveEdit = async (): Promise<void> => {
    const name = editName.trim();

    if (!name) {
      Alert.alert('缺少名称', '知识库名称不能为空');

      return;
    }

    setIsSaving(true);

    try {
      await updateKnowledgeBase(knowledgeBaseId, {
        name,
        description: editDescription.trim(),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-base', knowledgeBaseId] }),
        queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-bases'] }),
      ]);
      editSheetRef.current?.close();
    } catch (saveError) {
      Alert.alert('保存失败', saveError instanceof Error ? saveError.message : '无法更新知识库');
    } finally {
      setIsSaving(false);
    }
  };

  const deleteKnowledgeBaseWithConfirm = (): void => {
    Alert.alert('删除知识库', '确定删除这个知识库及其全部文档？', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteKnowledgeBase(knowledgeBaseId);
              await queryClient.invalidateQueries({ queryKey: ['weknora', 'knowledge-bases'] });
              actionsSheetRef.current?.close();
              router.back();
            } catch (deleteError) {
              Alert.alert('删除失败', deleteError instanceof Error ? deleteError.message : '无法删除知识库');
            }
          })();
        },
      },
    ]);
  };

  const openRecording = async (): Promise<void> => {
    if (!(await ensureKbAsr())) {
      Alert.alert('语音识别未就绪', '平台语音识别模型未就绪，请联系管理员。');

      return;
    }

    const session = recordingSessionRef.current + 1;
    recordingSessionRef.current = session;
    addSheetRef.current?.close();
    setRecordSeconds(0);

    try {
      await startAudioRecording();

      // The user may have cancelled while the microphone was warming up.
      if (recordingSessionRef.current !== session) {
        await stopAudioRecording();

        return;
      }

      setIsRecording(true);
      // Present only after the add-document sheet has finished closing; two
      // bottom sheets competing in the same frame can drop the second one.
      setTimeout(() => recordingSheetRef.current?.present(), 250);
    } catch (recordingError) {
      if (recordingSessionRef.current === session) {
        Alert.alert(
          '无法开始录音',
          recordingError instanceof Error ? recordingError.message : '请检查麦克风权限后重试',
        );
      }
    }
  };

  const stopRecordingAndUpload = async (): Promise<void> => {
    if (!isRecording || isUploadingRecording) {
      return;
    }

    setIsRecording(false);
    setIsUploadingRecording(true);

    try {
      const uri = await stopAudioRecording();

      if (!uri) {
        recordingSheetRef.current?.close();

        return;
      }

      await uploadDocumentFile(knowledgeBaseId, {
        uri,
        name: recordingFileName(),
        mimeType: 'audio/mp4',
      });
      await refreshDocuments();
      recordingSheetRef.current?.close();
    } catch (recordingError) {
      recordingSheetRef.current?.close();
      Alert.alert('录音入库失败', recordingError instanceof Error ? recordingError.message : '无法上传录音');
    } finally {
      setIsUploadingRecording(false);
    }
  };

  const closePNoteImport = (): void => {
    const session = pnoteSession;
    pnoteSheetRef.current?.close();
    setTimeout(() => {
      setPnoteSession((current) => (current === session ? 0 : current));
    }, 300);
  };

  const openPNoteImport = async (): Promise<void> => {
    if (!(await ensureKbAsr())) {
      addSheetRef.current?.close();
      Alert.alert('语音识别未就绪', '平台语音识别模型未就绪，请联系管理员。');

      return;
    }

    addSheetRef.current?.close();
    setPnoteSession((current) => current + 1);
    setTimeout(() => pnoteSheetRef.current?.present(), 250);
  };

  const cancelRecording = async (): Promise<void> => {
    recordingSessionRef.current += 1;

    try {
      if (isRecording) {
        setIsRecording(false);
        await stopAudioRecording();
      }
    } finally {
      recordingSheetRef.current?.close();
    }
  };

  const handlePickFile = async (): Promise<void> => {
    addSheetRef.current?.close();

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets[0]) {
        return;
      }

      const asset = result.assets[0];
      await uploadDocumentFile(knowledgeBaseId, {
        uri: asset.uri,
        name: asset.name,
        mimeType: asset.mimeType,
      });
      await refreshDocuments();
    } catch (uploadError) {
      Alert.alert('上传失败', uploadError instanceof Error ? uploadError.message : '无法上传文件');
    }
  };

  const handleSubmit = async (): Promise<void> => {
    const title = docTitle.trim();

    if (composeMode === 'manual' && (!title || !docContent.trim())) {
      Alert.alert('缺少内容', '请填写标题和正文');

      return;
    }

    if (composeMode === 'url' && !docUrl.trim()) {
      Alert.alert('缺少链接', '请填写 URL');

      return;
    }

    setIsSubmitting(true);

    try {
      if (composeMode === 'manual') {
        await createManualDocument(knowledgeBaseId, title, docContent.trim());
      } else if (composeMode === 'url') {
        await createUrlDocument(knowledgeBaseId, docUrl.trim(), title);
      }

      await refreshDocuments();
      closeCompose();
    } catch (submitError) {
      Alert.alert('添加失败', submitError instanceof Error ? submitError.message : '无法添加文档');
    } finally {
      setIsSubmitting(false);
    }
  };

  const showDocumentActions = (document: WkKnowledgeDocument): void => {
    Alert.alert(document.title || document.file_name || '文档', '选择操作', [
      {
        text: '重解析',
        onPress: () => {
          void (async () => {
            try {
              await reparseDocument(document.id);
              await refreshDocuments();
            } catch (reparseError) {
              Alert.alert('重解析失败', reparseError instanceof Error ? reparseError.message : '操作失败');
            }
          })();
        },
      },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              await deleteDocument(document.id);
              queryClient.setQueryData<{ items: Array<WkKnowledgeDocument>; total: number }>(
                ['weknora', 'documents', knowledgeBaseId],
                (current) =>
                  current
                    ? {
                        ...current,
                        items: current.items.filter((item) => item.id !== document.id),
                        total: Math.max(0, current.total - 1),
                      }
                    : current,
              );
              // The list endpoint can briefly return the just-deleted row;
              // keep the optimistic removal and refresh after the write settles.
              setTimeout(() => {
                void refreshDocuments();
              }, 1200);
            } catch (deleteError) {
              Alert.alert('删除失败', deleteError instanceof Error ? deleteError.message : '无法删除文档');
            }
          })();
        },
      },
      { text: '取消', style: 'cancel' },
    ]);
  };

  const cancelParse = async (document: WkKnowledgeDocument): Promise<void> => {
    try {
      await cancelDocumentParse(document.id);
      await refreshDocuments();
    } catch (cancelError) {
      Alert.alert('取消失败', cancelError instanceof Error ? cancelError.message : '无法取消解析');
    }
  };

  const openPreview = (document: WkKnowledgeDocument): void => {
    setPreviewDoc(document);
    setPreviewData(null);
    setIsPreviewLoading(true);
    requestAnimationFrame(() => previewSheetRef.current?.present());

    void (async () => {
      try {
        const data = await previewDocument(document.id);
        setPreviewData(data);
      } catch (previewError) {
        Alert.alert('预览失败', previewError instanceof Error ? previewError.message : '无法加载预览');
      } finally {
        setIsPreviewLoading(false);
      }
    })();
  };

  const closePreview = (): void => {
    previewSheetRef.current?.close();
    setPreviewDoc(null);
    setPreviewData(null);
  };

  const renderPreview = (): ReactElement => {
    if (isPreviewLoading) {
      return <AppSpinner className='py-40' />;
    }

    if (!previewData) {
      return <AppText className='text-sm text-text-secondary py-20'>没有可预览的内容</AppText>;
    }

    const { contentType, base64 } = previewData;

    if (contentType.startsWith('image/')) {
      return (
        <WebView
          source={{ uri: `data:${contentType};base64,${base64}` }}
          style={{ height: 420, borderRadius: 12, backgroundColor: previewBackground }}
        />
      );
    }

    if (contentType.startsWith('text/') || contentType.includes('json')) {
      const text = new TextDecoder().decode(decode(base64));
      const isMarkdown = contentType.includes('markdown') || /\.(md|markdown)$/i.test(previewDoc?.file_name || '');

      if (isMarkdown) {
        const lines = text.split(/\r?\n/);
        const title = previewDoc?.title?.trim();

        if (title && lines[0]?.replace(/^#{1,6}\s*/, '').trim() === title) {
          lines.shift();
        }

        return (
          <ScrollView style={{ maxHeight: 420 }} nestedScrollEnabled>
            <AppMarkdownView>{lines.join('\n').trim()}</AppMarkdownView>
          </ScrollView>
        );
      }

      const css = previewBaseCss(isDarkColorScheme);
      const html = contentType.includes('html')
        ? themeHtmlDocument(text, css)
        : `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><pre>${escapeHtml(text)}</pre></body></html>`;

      return (
        <WebView source={{ html }} style={{ height: 420, borderRadius: 12, backgroundColor: previewBackground }} />
      );
    }

    return (
      <AppText className='text-sm text-text-secondary py-20'>当前版本暂不支持内嵌预览 {contentType} 文件。</AppText>
    );
  };

  const renderDocument = ({ item }: { item: WkKnowledgeDocument }): ReactElement => {
    const active = ACTIVE_STATUSES.has(item.parse_status);
    const failed = item.parse_status === 'failed';
    const tagClass = failed ? 'bg-status-danger-light' : active ? 'bg-wash' : 'bg-status-success-light';
    const tagTextClass = failed ? 'text-status-danger' : active ? 'text-ink-muted' : 'text-status-success-text';

    return (
      <AppPressable
        className='flex-row items-center gap-10 border-b border-line py-11 active:opacity-60'
        onPress={() => openPreview(item)}
        onLongPress={() => showDocumentActions(item)}>
        <View className='h-[30px] w-[30px] items-center justify-center rounded-lg bg-wash'>
          <Icon
            name='file'
            width={16}
            height={16}
            color={iconMutedColor} />
        </View>
        <View className='flex-1'>
          <AppText className='text-[14px] text-ink' numberOfLines={1}>
            {item.title || item.file_name || '未命名文档'}
          </AppText>
          <AppText numberOfLines={1} className='mt-[2px] text-[11px] text-ink-faint'>
            {[
              item.file_name && item.file_name !== (item.title || '') ? item.file_name : '',
              item.file_size ? `${(item.file_size / 1024 / 1024).toFixed(1)} MB` : '',
              !item.file_name && !item.file_size ? item.type || '文档' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </AppText>
        </View>
        <View className={`rounded-[5px] px-6 py-[2px] ${tagClass}`}>
          <AppText className={`text-[10px] ${tagTextClass}`}>{parseStatusLabel(item.parse_status)}</AppText>
        </View>

        {item.error_message ? (
          <AppText numberOfLines={2} className='mt-6 text-xs text-status-danger'>
            {item.error_message}
          </AppText>
        ) : null}

        {active ? (
          <AppPressable className='mt-6 self-start' onPress={() => void cancelParse(item)}>
            <AppText className='text-[12px] text-ink-muted'>取消</AppText>
          </AppPressable>
        ) : null}
      </AppPressable>
    );
  };

  const renderSearchResult = ({ item }: { item: WkSearchResult }): ReactElement => (
    <View className='gap-6 rounded-xl bg-wash px-16 py-14'>
      <View className='flex-row items-start justify-between gap-8'>
        <AppText className='text-md-sm sm:text-md font-medium flex-1' numberOfLines={1}>
          {item.knowledge_title || '文档'}
        </AppText>
        <AppText className='text-[10px] text-text-secondary'>
          {item.match_type === 1 ? '关键词' : '语义'}
          {typeof item.score === 'number' ? ` · ${item.score.toFixed(3)}` : ''}
        </AppText>
      </View>
      <AppText numberOfLines={5} className='text-sm text-text-secondary'>
        {plainSnippet(item.content || '（没有正文）')}
      </AppText>
    </View>
  );

  const documentItems = documentsQuery.data?.items ?? [];
  const readyCount = documentItems.filter((item) => item.parse_status === 'completed').length;
  const activeCount = documentItems.filter((item) => ACTIVE_STATUSES.has(item.parse_status)).length;

  return (
    <ScreenWrapper safeAreaProps={{ edges: ['bottom'] }} screenProps={{ scrollDisabled: true, noOutsideSpacing: true }}>
      <View className='flex-1'>
        <AppHeader
          title={knowledgeBaseQuery.data?.name || '知识库'}
          onGoBack={router.back}
          accessoryRight={
            <View className='flex-row gap-8'>
              <IconButton
                iconName='moreDots'
                className='p-0'
                onPress={openActions} />
              <IconButton
                iconName='plusInCircle'
                className='p-0'
                onPress={openAddSheet} />
            </View>
          }
        />

        <View className='px-20 pb-6 pt-4'>
          <AppText className='text-[12px] text-ink-muted' style={{ fontVariant: ['tabular-nums'] }}>
            {documentsQuery.data?.total ?? 0} 篇{readyCount > 0 ? ` · 已解析 ${readyCount} 篇` : ''}
            {activeCount > 0 ? ` · 解析中 ${activeCount} 篇` : ''}
          </AppText>
          <View className='mt-12 flex-row items-center gap-8 rounded-[10px] bg-wash px-10 py-6'>
            <Icon
              name='search'
              width={15}
              height={15}
              color={iconFaintColor} />
            <TextInput
              value={searchText}
              onChangeText={setSearchText}
              placeholder='在文档里搜…'
              placeholderTextColor={searchPlaceholderColor}
              returnKeyType='search'
              className='flex-1 p-0 text-[13.5px] text-ink'
              onSubmitEditing={() => setSearchQuery(searchText.trim())}
            />
            {searchQuery ? (
              <AppPressable
                className='p-4 active:opacity-60'
                onPress={() => {
                  setSearchText('');
                  setSearchQuery('');
                }}>
                <Icon
                  name='close'
                  width={14}
                  height={14}
                  color={iconFaintColor} />
              </AppPressable>
            ) : null}
          </View>
        </View>

        {searchQuery ? (
          <FlatList
            style={{ flex: 1 }}
            data={searchResultsQuery.data ?? []}
            keyExtractor={(item) => item.id}
            renderItem={renderSearchResult}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
            refreshControl={
              <RefreshControl refreshing={searchResultsQuery.isRefetching} onRefresh={searchResultsQuery.refetch} />
            }
            ListEmptyComponent={
              searchResultsQuery.isLoading ? (
                <AppSpinner className='pt-40' />
              ) : (
                <View className='items-center gap-8 pt-40'>
                  <AppText className='text-[15px] text-ink-muted'>没有匹配结果</AppText>
                  <AppText className='text-[12px] text-ink-faint'>换个关键词试试</AppText>
                </View>
              )
            }
          />
        ) : documentsQuery.isLoading ? (
          <AppSpinner isFullScreen />
        ) : (
          <FlatList
            style={{ flex: 1 }}
            data={documentsQuery.data?.items ?? []}
            keyExtractor={(item) => item.id}
            renderItem={renderDocument}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}
            refreshControl={
              <RefreshControl refreshing={documentsQuery.isRefetching} onRefresh={documentsQuery.refetch} />
            }
            ListEmptyComponent={
              <View className='items-center gap-8 pt-40'>
                <AppText className='text-[15px] text-ink-muted'>还没有文档</AppText>
                <AppText className='text-[12px] text-ink-faint'>点右上角 + 上传文件或添加文本</AppText>
              </View>
            }
          />
        )}
      </View>

      <AppBottomSheet
        ref={addSheetRef}
        onBackdropPress={() => addSheetRef.current?.close()}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>添加文档</AppText>
            <View className='rounded-2xl overflow-hidden'>
              <ActionSheetItem
                title='录音'
                iconName='microphone'
                onPress={() => void openRecording()} />
              <ActionSheetItem
                title='录音卡导入'
                iconName='headphones'
                onPress={() => void openPNoteImport()} />
              <ActionSheetItem
                title='上传文件'
                iconName='uploadFile'
                onPress={() => void handlePickFile()} />
              <ActionSheetItem
                title='手动文本'
                iconName='file'
                onPress={() => openCompose('manual')} />
              <ActionSheetItem
                title='从 URL 导入'
                iconName='link'
                onPress={() => openCompose('url')} />
            </View>
            <ActionSheetItem
              title='取消'
              isCentered
              className='rounded-2xl'
              onPress={() => addSheetRef.current?.close()}
            />
          </View>
        }
      />

      <AppBottomSheet
        ref={pnoteSheetRef}
        onBackdropPress={closePNoteImport}
        content={
          pnoteSession > 0 ? (
            <PNoteImportContent
              key={pnoteSession}
              knowledgeBaseId={knowledgeBaseId}
              asrEnabled={Boolean(
                knowledgeBaseQuery.data?.asr_config?.enabled && knowledgeBaseQuery.data?.asr_config?.model_id,
              )}
              onClose={closePNoteImport}
              onImported={refreshDocuments}
              onOpenAsrSettings={() => {
                closePNoteImport();
                setTimeout(openEdit, 350);
              }}
            />
          ) : (
            <View />
          )
        }
      />

      <AppBottomSheet
        ref={composeSheetRef}
        onBackdropPress={closeCompose}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>
              {composeMode === 'manual' ? '手动文本' : '从 URL 导入'}
            </AppText>
            <AppText className='text-xs text-text-secondary'>标题</AppText>
            <BottomSheetTextInput
              value={docTitle}
              onChangeText={setDocTitle}
              placeholder='文档标题' />

            {composeMode === 'manual' ? (
              <React.Fragment>
                <AppText className='text-xs text-text-secondary'>正文（Markdown）</AppText>
                <BottomSheetTextInput
                  value={docContent}
                  onChangeText={setDocContent}
                  placeholder='粘贴或输入正文'
                  multiline
                  className='min-h-[160px]'
                />
              </React.Fragment>
            ) : (
              <React.Fragment>
                <AppText className='text-xs text-text-secondary'>URL</AppText>
                <BottomSheetTextInput
                  value={docUrl}
                  onChangeText={setDocUrl}
                  placeholder='https://example.com/page'
                  autoCapitalize='none'
                  autoCorrect={false}
                  keyboardType='url'
                />
              </React.Fragment>
            )}

            <AppButton
              text='添加'
              isLoading={isSubmitting}
              onPress={handleSubmit} />
          </View>
        }
      />

      <AppBottomSheet
        ref={actionsSheetRef}
        onBackdropPress={() => actionsSheetRef.current?.close()}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>知识库操作</AppText>
            <View className='rounded-2xl overflow-hidden'>
              <ActionSheetItem
                title={knowledgeBaseQuery.data?.is_pinned ? '取消置顶' : '置顶'}
                iconName={knowledgeBaseQuery.data?.is_pinned ? 'unpin' : 'pin'}
                onPress={togglePin}
              />
              <ActionSheetItem
                title='编辑信息'
                iconName='editPencil'
                onPress={openEdit} />
              <ActionSheetItem
                title='删除知识库'
                iconName='trashCan'
                isDanger
                onPress={deleteKnowledgeBaseWithConfirm}
              />
            </View>
            <ActionSheetItem
              title='取消'
              isCentered
              className='rounded-2xl'
              onPress={() => actionsSheetRef.current?.close()}
            />
          </View>
        }
      />

      <AppBottomSheet
        ref={recordingSheetRef}
        onBackdropPress={() => void cancelRecording()}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>录音入库</AppText>
            <AppText className='text-sm text-text-secondary'>
              录音结束后会自动上传，服务端转写并按知识库解析。长录音可能需要几分钟。
            </AppText>
            <AppText className='text-2xl font-medium text-center py-12'>
              {String(Math.floor(recordSeconds / 60)).padStart(2, '0')}:{String(recordSeconds % 60).padStart(2, '0')}
            </AppText>
            <View className='flex-row gap-8'>
              <AppButton
                text='取消'
                variant='outline'
                className='flex-1'
                disabled={isUploadingRecording}
                onPress={() => void cancelRecording()}
              />
              <AppButton
                text={isUploadingRecording ? '上传中…' : '完成并入库'}
                className='flex-1'
                isLoading={isUploadingRecording}
                onPress={() => void stopRecordingAndUpload()}
              />
            </View>
          </View>
        }
      />

      <AppBottomSheet
        ref={editSheetRef}
        onBackdropPress={() => editSheetRef.current?.close()}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium'>编辑知识库</AppText>
            <AppText className='text-xs text-text-secondary'>名称</AppText>
            <BottomSheetTextInput
              value={editName}
              onChangeText={setEditName}
              placeholder='知识库名称' />
            <AppText className='text-xs text-text-secondary'>描述</AppText>
            <BottomSheetTextInput
              value={editDescription}
              onChangeText={setEditDescription}
              placeholder='知识库描述' />

            <AppButton
              text='保存'
              isLoading={isSaving}
              onPress={saveEdit} />
          </View>
        }
      />

      <AppBottomSheet
        ref={previewSheetRef}
        onBackdropPress={closePreview}
        content={
          <View className='gap-12 pb-8'>
            <AppText className='text-md-sm sm:text-md font-medium' numberOfLines={1}>
              {previewDoc?.title || previewDoc?.file_name || '文档预览'}
            </AppText>
            {renderPreview()}
            <AppButton
              text='关闭'
              variant='outline'
              onPress={closePreview} />
          </View>
        }
      />
    </ScreenWrapper>
  );
}
