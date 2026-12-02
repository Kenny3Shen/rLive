import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import {
  Captions,
  CaptionsOff,
  Cast,
  Check,
  ChevronLeft,
  Download,
  ExternalLink,
  FastForward,
  Home,
  Link2,
  MessageSquareOff,
  MessageSquareText,
  Settings,
  Smartphone,
} from "lucide-react";
import { useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { getClientPlatform } from "@/shared/clientPlatform";
import { preloadImageProxy } from "@/shared/api/imageProxy";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerScope,
  DrawerTitle,
  DrawerViewport,
} from "@/components/ui/drawer";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Button as MediaButton } from "@/components/videojs/ui/button";
import { ButtonTooltip } from "@/components/videojs/ui/button-tooltip";
import { ErrorState } from "@/shared/components/ErrorState";
import {
  AsrSettingsBody,
  PLAYER_HUD_BUTTON_CLASS,
  PLAYER_HUD_ICON_CLASS,
  PLAYER_HUD_TITLE_CLASS,
  PlayerControls,
  VOD_PLAYBACK_RATES,
  formatPlaybackRateLabel,
  PlayerMenuRadioGroup,
  type PlayerMenuRadioOption,
} from "@/shared/components/player/PlayerControls";
import { PlayerAudioOnlyButton } from "@/shared/components/player/PlayerAudioOnlyButton";
import { PlaybackSettingRow } from "@/shared/components/player/PlaybackSettingRow";
import {
  useCompactPlayerViewport,
  usePortraitOrientation,
  useStackedDetailsViewport,
} from "@/shared/hooks/usePlayerViewport";
import { useDetailsResize } from "@/shared/hooks/useDetailsResize";
import { canResizeVideoDetails } from "@/shared/gestures/detailsResize";
import { PlayerLoadingBackButton } from "@/shared/components/player/PlayerLoadingBackButton";
import {
  PLAYER_HUD_SURFACE_POSITION_CLASS,
  PLAYER_HUD_SURFACE_TOP_CLASS,
} from "@/shared/components/player/playerBackGeometry";
import { usePlayerChromeIdle } from "@/shared/hooks/usePlayerChromeIdle";
import { usePlayerEdgeGesture } from "@/shared/hooks/usePlayerEdgeGesture";
import { usePlayerStageTapGestures } from "@/shared/hooks/usePlayerStageTapGestures";
import { isTouchLikePointer } from "@/shared/gestures/playerEdgeGesture";
import {
  isContextMenuOwnedByPress,
  LONG_PRESS_SPEED_RATE,
  LONG_PRESS_TRIGGER_MS,
} from "@/shared/gestures/longPress";
import { clearStaleSelection } from "@/shared/selection";
import {
  PlayerBrightnessShade,
  PlayerEdgeGestureFeedback,
} from "@/shared/components/player/PlayerEdgeGestureOverlays";
import {
  PlayerFullscreenLock,
  showPlayerFullscreenLock,
} from "@/shared/components/player/PlayerFullscreenLock";
import { useScreenWakeLock } from "@/shared/hooks/useScreenWakeLock";
import { useVideoStartupReveal } from "@/shared/motion/useVideoStartupReveal";
import { copyText } from "@/shared/clipboard";
import { openExternalUrl } from "@/shared/externalUrl";
import {
  DEFAULT_PLAYER_VOLUME,
  readPlayerVolume,
  rememberPlayerVolume,
} from "@/shared/playerVolume";
import { cn } from "@/lib/utils";
import {
  createVideoJsPlayer,
  isInterruptedPlayRequest,
  loadVideoJsModules,
  videoJsPlaybackErrorSeverity,
  videoJsPlayerErrorMessage,
  videoJsRecoverableErrorMessage,
  type VideoJsPlaybackKind,
  type VideoJsPlayerInstance,
} from "@/features/room/player/videoJsPlayer";
import { requestPlayerAutoplay } from "@/features/room/player/autoplay";
import {
  useVideoJsPiP,
  useVideoJsPlaybackRate,
  VideoJsContainer,
  VideoJsPlayerProvider,
  VideoJsVideo,
} from "@/features/room/player/videoJsControls";
import { useAndroidPlayerControls } from "@/features/room/player/androidPlayerControls";
import {
  retainMeasuredAspectRatio,
  videoAspectRatio,
  useAndroidFullscreenOrientation,
} from "@/features/room/player/androidOrientation";
import { runningOnAndroidTauri } from "@/features/room/player/androidImmersive";
import { useRecordingPlayerFullscreen } from "@/features/recording/useRecordingPlayerFullscreen";
import type {
  VideoHistoryItem,
  VideoHistoryKind,
  VideoItem,
  VideoPlayInfo,
} from "@/shared/types/video";
import { DanmakuComposer } from "@/features/room/BilibiliDanmakuComposer";
import {
  videoGetArchive,
  videoGetCastUrl,
  videoGetDanmaku,
  videoGetPlayInfo,
  videoGetRelated,
  videoGetSeason,
  videoGetStoryboard,
  videoGetSubtitle,
  videoGetPlayerMeta,
  videoPreloadNext,
  videoStopPlay,
} from "./videoApi";
import {
  formatVideoDuration,
  videoHistoryAdd,
  videoHistoryFind,
  videoPgcEntryEpisode,
  videoResumeCid,
  videoResumePosition,
  VIDEO_HISTORY_QUERY_KEY,
} from "./videoHistory";
import { videoSeekGestureIntent, videoSeekGestureTarget } from "./videoSurfaceGesture";
import { isVideoTailBuffered } from "./videoTailBuffer";
import { createVideoWaitingRecovery, type VideoWaitingRecovery } from "./videoWaitingRecovery";
import {
  hasPlayableAutoRecoveryData,
  resumeSnapshotFor,
  shouldCaptureResume,
  VideoPlaybackHistory,
  VideoPlaybackSessions,
  videoPlaybackForKey,
  videoPlaybackSnapshot,
  videoPlaybackSourceUrl,
  type VideoPlaybackResult,
  type VideoResumeSnapshot,
} from "./videoPlaybackLifecycle";
import { isWatchProgressWorthKeeping, shouldReportWatchProgress } from "@/shared/watchProgress";
import {
  disposeVideoExitQuiet,
  quietVideoPlayerForExit,
  releaseVideoExitQuiet,
  type QuietableDanmakuRenderer,
} from "./videoExitQuiet";
import { chaptersToVtt } from "./chaptersVtt";
import { activeChapterIndex, playableChapters } from "./videoChapters";
import { createPlaybackClock, usePlaybackClock } from "./videoPlaybackClock";
import { VideoChapterMenu } from "./VideoChapterMenu";
import { subtitleJsonToVtt } from "./subtitleVtt";
import { storyboardToVtt } from "./storyboardVtt";
import { CastMenu } from "@/features/room/CastMenu";
import { applyWebPlayerAudio } from "@/features/room/player/useWebPlayer";
import { useAsrCaptions } from "@/features/asr/useAsrCaptions";
import { AsrCaptionOverlay } from "@/features/asr/AsrCaptionOverlay";
import { useSettingsStore } from "@/shared/stores/settingsStore";
import {
  PlayerHudOverflowMenu,
  PlayerToolPanel,
  PlayerToolTile,
} from "@/shared/components/player/PlayerHudMenu";
import {
  glassMutedTextClass,
  glassOptionClass,
  glassOptionSelectedClass,
  glassPanelClass,
  glassSeparatorClass,
  glassTitleClass,
} from "@/shared/components/player/glassSurface";
import { VideoDanmakuLayer } from "./VideoDanmakuLayer";
import { VideoDownloadDialog, type VideoDownloadTarget } from "./VideoDownloadDialog";
import { videoDownloadSupported } from "./videoDownload";
import type { SidebarTab, SidebarTabMemory } from "./VideoSidebar";
import { VideoSidebarSkeleton } from "./VideoSidebarSkeleton";
import { useHoverOpen } from "@/components/videojs/lib/use-hover-open";
import { mediaPopupTriggerOpenClass } from "@/components/videojs/lib/popup-surface";
import {
  mergeVideoDanmakuEntries,
  videoDanmakuEntries,
  videoDanmakuSegmentsFor,
  type VideoDanmakuEntry,
} from "./videoDanmaku";
import {
  VIDEO_HOME_PATH,
  canCompleteVideoShortsNavigation,
  parseVideoPlayParams,
  shouldAutoEnterVideoShorts,
  videoDetailsIntentForKey,
  videoDetailsNavigationState,
  videoFrameHintFromState,
  videoOriginalUrl,
  videoShortsEntryNavigationState,
  videoPlayPath,
} from "./videoRoute";
import { shortsPath } from "@/features/shorts/shortsFeed";
import {
  canReleaseVideoMedia,
  canReleaseExistingVideoSource,
  useVideoStartupGate,
  videoStartupSessionKey,
} from "./useVideoStartupGate";
import { videoDimensionAspect } from "@/shared/videoDimension";
import { navigateBackFromVideo, navigateToVideoHome } from "./videoHomeNavigation";
import {
  dedupeVideoItems,
  nextSelectionItem,
  playlistContainsCurrentItem,
  playlistItemFromArchivePage,
  playlistItemFromVideoItem,
  shouldReplacePlaylistHistory,
  usePlaylistStore,
  videoEndedAction,
  videoEndedTargets,
  type PlaylistItem,
} from "./playlistStore";
import { filterBlockedUploaders } from "./videoUploaderBlock";
import { useVideoBlockedUploaders } from "./useVideoBlockedUploaders";
import { notify, setToastPortalContainer } from "@/components/ui/toast";

const VideoSidebar = lazy(() =>
  import("./VideoSidebar").then((module) => ({ default: module.VideoSidebar })),
);

/** 自动连播相关视频的等待时长：播完后留出反悔时间，也比换集慢一拍。 */
const RELATED_AUTOPLAY_DELAY_MS = 3_000;

type VideoEpisodeNavigationState = {
  videoEpisodeTransition?: { ownerId: string; startupEntryKey: string };
};

function episodePlaybackKey(
  bvid: string | null,
  cid: number,
  epId: string | null,
  qualityQn: number | null,
  playerRevision: number,
): string {
  return JSON.stringify([bvid, cid, epId, qualityQn, playerRevision]);
}
/** 移动超过这个距离视为滑动手势，取消长按判定。 */
const LONG_PRESS_CANCEL_MOVE_PX = 12;
/**
 * 手势认领后封锁点按识别器的时长（ms）。
 *
 * 必须盖住识别器自身的双击判定窗口（约 200ms）：滑动/长按抬手后到达的延迟单击、
 * 以及与下一次轻点凑成的双击，都要在这段时间里被否决。取值同量级于共享横滑的
 * click 抑制（420ms）但更短，滑动之后有意的连点仍然来得及生效。
 */
const SURFACE_TAP_SUPPRESSION_MS = 300;

function relatedPlaylistItems(
  items: readonly VideoItem[] | undefined,
  currentBvid: string,
  blockedUploaders: ReadonlySet<string> | null,
): PlaylistItem[] {
  return filterBlockedUploaders(
    dedupeVideoItems(items?.filter((item) => item.bvid !== currentBvid) ?? []),
    blockedUploaders,
  ).map(playlistItemFromVideoItem);
}

function isPlayerControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, a, input, select, textarea, [contenteditable="true"], [role="button"], [role="slider"], [role="dialog"], [data-player-controls], [data-player-hud], [data-player-fullscreen-lock]',
    ),
  );
}

/**
 * `/video/play`：B 站视频（VOD）播放页。
 *
 * 与录制回放（`RecordingPlayer`）共用同一套 chrome —— `PlayerControls`、
 * 全屏适配器、紧凑视口与屏幕常亮 —— 因为它们是同一类表面：一条有确定时长、
 * 可拖进度的本地代理媒体。差别只在协议内核（DASH）与弹幕调度源。
 */
export function VideoPlayerPage() {
  return (
    <VideoJsPlayerProvider>
      <DrawerScope>
        <VideoPlayerPageContent />
      </DrawerScope>
    </VideoJsPlayerProvider>
  );
}

function VideoPlayerPageContent() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  // 媒体代理和自动切集状态均由本次页面挂载独占。
  const playbackOwnerId = useId();
  const episodeTransition = (location.state as VideoEpisodeNavigationState | null)
    ?.videoEpisodeTransition;
  const continuingEpisode =
    navigationType === "REPLACE" && episodeTransition?.ownerId === playbackOwnerId;
  const startupEntryKey = continuingEpisode ? episodeTransition.startupEntryKey : location.key;
  /** 舞台 + 详情区的外框：内容滑动调整占比时以它为分母。 */
  const detailsFrameRef = useRef<HTMLElement | null>(null);
  const params = parseVideoPlayParams(searchParams);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const backRequestedEntryKeyRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const danmakuRendererRef = useRef<QuietableDanmakuRenderer | null>(null);
  const playerRef = useRef<VideoJsPlayerInstance | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const lockRef = useRef<HTMLDivElement | null>(null);
  const [fullscreenLocked, setFullscreenLocked] = useState(false);
  // 长按倍速的临时状态全在 ref 里：按住期间不应触发重渲染（弹幕层在动，
  // 状态更新会打扰合成器），只有角标的显示与否走 state。
  const speedHoldTimerRef = useRef<number | null>(null);
  const speedHoldRef = useRef(false);
  const speedHoldRestoreRateRef = useRef(1);
  /**
   * 最近一次长按倍速**触发**的时刻（0 表示从未），供 `onContextMenu` 判定归属。
   *
   * 只靠 `speedHoldRef` 不够：Android WebView 在系统长按点先派发 `pointercancel`
   * 再派发 contextmenu，取消路径已经把 `speedHoldRef` 清掉，菜单却还没弹。宽限期
   * 与卡片长按共用 `LONG_PRESS_CONTEXTMENU_GRACE_MS`。
   */
  const speedHoldTriggeredAtRef = useRef(0);
  /**
   * 被手势认领过的按压对点按识别器的封锁截止时刻（`Date.now()` 毫秒）。
   *
   * 用截止时刻而不是布尔量：识别器的单击回调要等满双击窗口才触发，双击回调更晚，
   * 那时这次按压早已结束。若在下一次 pointerdown 把标志清零，一次横滑之后紧跟的
   * 轻点就会与滑动那一下凑成「双击」，凭空切换播放状态。窗口按抬手时刻续期，
   * 越过它的点按才重新算数。
   */
  const suppressTapUntilRef = useRef(0);
  /**
   * 画面上这一次按压的完整归属。
   *
   * `mode` 是显式的所有权而不是若干并列布尔量：横向 seek、长按倍速与左右半屏
   * 亮度/音量共享同一次 pointer session，谁认领了指针必须一眼可读，否则会出现
   * 「方向已判定却没有手势接手」的空档（横向滑动此前既不调节也不快进就是这个空档）。
   */
  const surfacePressRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    mode: "pending" | "seek";
    /** pointerdown 时算出的候选资格，方向锁定时据此选归属。 */
    seek: boolean;
    moved: boolean;
    width: number;
    /** 本次拖动的 seek 基准：按下瞬间的媒体位置与该分集时长。 */
    startTime: number;
    duration: number;
    seekTarget: number;
  } | null>(null);
  const seekPreviewRef = useRef<HTMLDivElement | null>(null);
  const seekPreviewTimeRef = useRef<HTMLSpanElement | null>(null);
  const seekPreviewDeltaRef = useRef<HTMLSpanElement | null>(null);
  /** 上次记住的音量与静音态：所有会话级播放表面共享一份（见 shared/playerVolume）。 */
  const [initialAudio] = useState(() =>
    runningOnAndroidTauri() ? { volume: 100, muted: false } : readPlayerVolume(),
  );
  const volumeRef = useRef(initialAudio.volume);
  const mutedRef = useRef(initialAudio.muted);
  const previousVolumeRef = useRef(initialAudio.volume);

  const [loading, setLoading] = useState(true);
  const [waiting, setWaiting] = useState(false);
  // 桌面方向键跳转的短暂缓冲只显示缓冲提示，不唤醒上下控制栏。
  const [keyboardSeeking, setKeyboardSeeking] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  /**
   * 非致命引擎错误：画面可以继续播，但这是「刚才有一次请求没成」的事实。
   *
   * 与 `playbackError` 分开：后者是铺满舞台的失败卡，前者只该是一条可关闭的提示。
   * 只由**真实恢复播放**清除（见 `onPlaying`），而不是按时间自动消失 —— 清早了用户
   * 看不到，清晚了提示会一直挂在已经稳定的画面上。
   */
  const [recoverableError, setRecoverableError] = useState<string | null>(null);
  const [paused, setPaused] = useState(true);
  const [muted, setMuted] = useState(initialAudio.muted);
  const [volume, setVolume] = useState(initialAudio.volume);
  // 进度不进页面 state：timeupdate 约 4Hz，整页重渲染会挤占主线程让飘动弹幕丢帧。
  const [playbackClock] = useState(() => createPlaybackClock());
  const exitQuiet = useMemo(
    () => ({ clock: playbackClock, videoRef, danmakuRendererRef }),
    [playbackClock],
  );
  const exitQuietFrameRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (exitQuietFrameRef.current !== null) cancelAnimationFrame(exitQuietFrameRef.current);
      disposeVideoExitQuiet(exitQuiet);
    },
    [exitQuiet],
  );
  /**
   * 返回请求在导航回调里同步静默旧播放页的时间发布。FrozenRouter 会保留这个
   * 页面与活跃媒体到退场动画结束；若等待 React 卸载再停，导航提交已经被
   * `useSyncExternalStore` 的同步更新打断。历史条目仍是当前页时恢复，避免
   * 被守卫拒绝的点击或快速返回重入后留下静默播放器。
   */
  const quietForExit = useCallback(() => {
    quietVideoPlayerForExit(exitQuiet);
    if (exitQuietFrameRef.current !== null) cancelAnimationFrame(exitQuietFrameRef.current);
    exitQuietFrameRef.current = requestAnimationFrame(() => {
      exitQuietFrameRef.current = null;
      if ((window.history.state?.key ?? "default") === location.key) {
        releaseVideoExitQuiet(exitQuiet);
      }
    });
  }, [exitQuiet, location.key]);
  // 浏览器/系统 Back 也复用恢复判定；守卫拒绝或快速重入时不会遗留静默状态。
  useEffect(() => {
    window.addEventListener("popstate", quietForExit);
    return () => window.removeEventListener("popstate", quietForExit);
  }, [quietForExit]);
  // 同路径 POP 会复用播放组件，必须在新条目提交时恢复。冻结的旧离场层
  // 仍持有旧 location.key，因此不会提前恢复它的高频通知。
  useLayoutEffect(() => {
    if ((window.history.state?.key ?? "default") === location.key) {
      releaseVideoExitQuiet(exitQuiet);
    }
  }, [exitQuiet, location.key]);
  const [duration, setDuration] = useState(0);
  const [frameSize, setFrameSize] = useState<{
    key: string;
    ratio: number | null;
  } | null>(null);
  /**
   * 侧栏页签记忆：只由 VideoSidebar 读写。不放进本页 state，切页签只重渲染侧栏，
   * 不带着播放页整棵树（播放器、控制栏、弹幕层）一起提交。
   */
  const [sidebarTabMemory] = useState<SidebarTabMemory>(() => {
    let remembered: SidebarTab | null = null;
    const listeners = new Set<(tab: SidebarTab) => void>();
    return {
      get: () => remembered,
      set: (tab: SidebarTab) => {
        remembered = tab;
      },
      request: (tab: SidebarTab) => {
        remembered = tab;
        for (const listener of listeners) listener(tab);
      },
      subscribe: (listener: (tab: SidebarTab) => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
  });
  const [danmakuVisible, setDanmakuVisible] = useState(true);
  const [playerRevision, setPlayerRevision] = useState(0);
  const [speedHoldActive, setSpeedHoldActive] = useState(false);
  const [overlayInteractionOpen, setOverlayInteractionOpen] = useState(false);
  /** 期望画质（null = 后端自选最高可用档）。切换后带着它重取播放信息。 */
  const [qualityQn, setQualityQn] = useState<number | null>(null);
  /** 仅音频（听视频）：跳过视频轨代理省流，切换时记录续播点后重建播放器。 */
  const [audioOnly, setAudioOnly] = useState(false);
  /** 下载确认框；桌面端从 HUD 溢出菜单与底部操作栏进入。 */
  const [downloadOpen, setDownloadOpen] = useState(false);

  useEffect(() => {
    // 播放器模块与取流 IPC 同时准备，所有画幅共用已有 import 缓存。
    void loadVideoJsModules(audioOnly ? "native" : "dash").catch(() => {});
  }, [audioOnly]);
  const pictureInPicture = useVideoJsPiP();
  const playbackRate = useVideoJsPlaybackRate();
  /** 投屏面板与 CC 字幕弹层的开关态。投屏面板住在 HUD 溢出菜单里
   *  （`PlayerToolPanel` + `CastMenu`），窗口化与全屏同一入口。 */
  const [castOpen, setCastOpen] = useState(false);
  /** 全屏 HUD 右上角 `⋮` 溢出菜单的开关态（与直播页 HUD 同一形态）。 */
  const [hudMenuOpen, setHudMenuOpen] = useState(false);
  /** 正在投屏的设备名（null = 无会话），供入口磁贴展示「投屏中」。 */
  const [castingDevice, setCastingDevice] = useState<string | null>(null);
  const [subtitleOpen, setSubtitleOpen] = useState(false);
  const setSubtitleMenuOpen = useCallback((open: boolean) => {
    setSubtitleOpen(open);
  }, []);
  // 字幕按钮悬停展开与控制栏播放设置菜单同一套时序（useHoverOpen 带
  // 嵌套弹层防护：本地字幕设置里的 Select 展开期间不收起）。
  const subtitleHover = useHoverOpen(subtitleOpen, setSubtitleMenuOpen);
  /** 控制栏章节菜单的开关态；展开期间与字幕弹层一样保持控制栏可见。 */
  const [chapterMenuOpen, setChapterMenuOpen] = useState(false);
  /** 窗口全屏（应用内全屏）：隐藏页面 chrome（顶栏/侧栏/底部 Shell）让舞台
   *  撑满应用窗口，但保留系统窗口栏（最小化/最大化/关闭），与直播页的
   *  网页全屏同一语义；与画面全屏（元素级 top layer）相互独立、可叠加。 */
  const [webFullscreen, setWebFullscreen] = useState(false);
  /** 选中的字幕语言（null = 关闭字幕）。 */
  const [subtitleLan, setSubtitleLan] = useState<string | null>(null);
  /** 当前字幕的 VTT blob 地址。 */
  const [subtitleVttUrl, setSubtitleVttUrl] = useState<string | null>(null);
  const asrEnabled = useSettingsStore((state) => state.asrEnabled);
  const asrPending = useSettingsStore((state) => state.asrPending);
  const asrWindowSeconds = useSettingsStore((state) => state.asrWindowSeconds);
  const asrFontSize = useSettingsStore((state) => state.asrFontSize);
  const asrTranslationOnly = useSettingsStore((state) => state.asrTranslationOnly);
  const asrTranslationEnabled = useSettingsStore((state) => state.asrTranslationEnabled);
  const asrTranslationFrom = useSettingsStore((state) => state.asrTranslationFrom);
  const asrTranslationTo = useSettingsStore((state) => state.asrTranslationTo);
  const asrSpeakerDiarizationEnabled = useSettingsStore(
    (state) => state.asrSpeakerDiarizationEnabled,
  );
  const setAsrFontSize = useSettingsStore((state) => state.setAsrFontSize);
  const setAsrTranslationOnly = useSettingsStore((state) => state.setAsrTranslationOnly);
  const setAsrTranslationEnabled = useSettingsStore((state) => state.setAsrTranslationEnabled);
  const setAsrTranslationFrom = useSettingsStore((state) => state.setAsrTranslationFrom);
  const setAsrTranslationTo = useSettingsStore((state) => state.setAsrTranslationTo);
  const setAsrSpeakerDiarizationEnabled = useSettingsStore(
    (state) => state.setAsrSpeakerDiarizationEnabled,
  );
  // 记住重建前的位置与播放状态：画质/仅音频/重试都会重建播放器（新的代理端口
  // = 新的 MPD 地址），不存就会从头播。快照带上当时的 videoKey —— 换集后旧
  // key 的快照自动作废，否则上一集的卡顿现场（waiting）会被下一集当成续播点。
  // 记录方在 videoKey 之前定义，经 ref 读它：进 deps 会撞 TDZ，靠闭包又会
  // 捕获旧值（回调按其他依赖记忆），只有 ref 两边都避得开。
  const videoKeyRef = useRef("");
  const resumeAtRef = useRef<VideoResumeSnapshot | null>(null);
  // 读取当前播放器自己的已就绪位置，而不是在取流失败时把共享媒体的 0 秒当作断点。
  const captureResumeRef = useRef<(() => void) | null>(null);
  // 用户在起播完成前按过暂停。自动起播的静音重试必须尊重它，
  // 否则卡加载时点暂停会被重试重新拉起，按钮状态与实际播放相反。
  const userPausedRef = useRef(false);
  /** 等待看门狗发起的本次取流是否仍是当前设置下的自动恢复轮次。 */
  const autoRecoveryActiveRef = useRef<(() => boolean) | null>(null);
  const autoRecoverySettleRef = useRef<() => void>(() => {});
  const playInfoResultRef = useRef<VideoPlaybackResult | undefined>(undefined);
  const playUrlRef = useRef<string | undefined>(undefined);
  const playDurationRef = useRef(0);
  /** 当前真正绑定到唯一 `<video>` 的地址；placeholder 不等于已绑定源。 */
  const activeMediaSourceRef = useRef<{ url: string; kind: VideoJsPlaybackKind } | null>(null);
  const playbackStartupKeyRef = useRef("");
  const playInfoSettledRef = useRef(false);
  const playerSettingsRef = useRef({ playerRevision, qualityQn, audioOnly, videoKey: "" });

  /** 只结算令牌所属的那一轮自动恢复：迟到旧请求不会清掉下一轮令牌。 */
  const clearAutoRecoveryAttempt = useCallback((attempt: () => boolean) => {
    if (autoRecoveryActiveRef.current === attempt) autoRecoveryActiveRef.current = null;
  }, []);

  /**
   * 进入下一轮播放会话。它不读取媒体 ref，既供 waiting 控制器的惰性初始化
   * 安全持有，也作为手动重试完成现场快照后的统一重建入口。
   */
  const advancePlaybackSession = useCallback(
    (auto = false) => {
      const settings = playerSettingsRef.current;
      const isCurrent = () =>
        autoRecoveryActiveRef.current === isCurrent &&
        playerSettingsRef.current.playerRevision === settings.playerRevision + 1 &&
        playerSettingsRef.current.qualityQn === settings.qualityQn &&
        playerSettingsRef.current.audioOnly === settings.audioOnly &&
        playerSettingsRef.current.videoKey === settings.videoKey;
      autoRecoveryActiveRef.current = auto ? isCurrent : null;
      if (auto) {
        // 仅结算这一轮自己的令牌；旧请求迟到时不能清掉后续自动恢复的令牌。
        autoRecoverySettleRef.current = () => clearAutoRecoveryAttempt(isCurrent);
      }
      setPlaybackError(null);
      setWaiting(false);
      setLoading(true);
      setPlayerRevision((revision) => revision + 1);
    },
    [clearAutoRecoveryAttempt],
  );

  /** 手动重建前记录当前位置；自动恢复已在 waiting 事件发生时记录现场。 */
  const rebuildPlaybackSession = useCallback(() => {
    captureResumeRef.current?.();
    advancePlaybackSession();
  }, [advancePlaybackSession]);

  // 点播 waiting 自动恢复：超时判定/预算/稳定重置收在纯逻辑模块（见
  // ./videoWaitingRecovery），页面只把媒体事件喂进去、把决策接回上面的重建
  // 链路。惰性 state 初始化只创建一次控制器；控制器本身不参与渲染。
  const [waitingRecovery] = useState<VideoWaitingRecovery>(() =>
    createVideoWaitingRecovery({
      onAutoRetry: () => {
        // waiting 事件已保存可续播现场；这里只登记本轮自动恢复。
        advancePlaybackSession(true);
      },
      onExhausted: () => {
        // 自动预算耗尽：改走可见错误面板，把重试交还给用户（retryPlayback 会
        // 清预算，手动重试不受影响）。
        setPlaybackError("视频长时间无响应，自动恢复未成功。请点击重试，或稍后再试");
        setLoading(false);
        setWaiting(false);
      },
    }),
  );

  /**
   * 手动重试（错误面板的重试按钮、HUD 的刷新播放）：用户亲自出手视同预算
   * 重置，再走与自动恢复同一条重建链路。
   */
  const retryPlayback = useCallback(() => {
    autoRecoveryActiveRef.current = null;
    waitingRecovery.notifyManualRetry();
    rebuildPlaybackSession();
  }, [rebuildPlaybackSession, waitingRecovery]);

  const compact = useCompactPlayerViewport();
  const portraitOrientation = usePortraitOrientation();
  /** 侧栏是否列在舞台下方（窄屏）；宽屏两者并排，占比拖动无意义。 */
  const stackedDetails = useStackedDetailsViewport();
  const clientPlatform = getClientPlatform();
  const mobileClient = clientPlatform !== "desktop";
  const {
    revealControls,
    toggleControls,
    holdControlsVisible,
    scheduleControlsHide,
    dismissControls,
  } = usePlayerChromeIdle({
    controlsRef,
    hudRef,
    lockRef,
    fullscreenLocked,
    keepVisible:
      paused ||
      loading ||
      (waiting && !keyboardSeeking) ||
      Boolean(playbackError) ||
      overlayInteractionOpen ||
      subtitleOpen ||
      chapterMenuOpen,
  });
  const fullscreen = useRecordingPlayerFullscreen(stageRef, () => {
    if (!fullscreenLocked) return true;
    revealControls();
    return false;
  });
  const { exit: fullscreenExit, toggle: fullscreenToggle } = fullscreen;
  const fullscreenLockMounted = showPlayerFullscreenLock(fullscreen.fullscreen);

  useScreenWakeLock(!paused && !loading && !playbackError);

  useEffect(() => {
    if (!fullscreen.fullscreen) return;
    setToastPortalContainer(stageRef.current);
    return () => setToastPortalContainer(null);
  }, [fullscreen.fullscreen]);

  const rawCid = params?.cid ?? 0;
  /**
   * 显式 cid 已足够发起播放，稿件详情必须让位给取流。
   *
   * URL 缺 cid 时详情本身就是取流键的前置条件，只能继续先行；显式 cid
   * 则在当前会话真正出画后才放行，避免侧栏/自动分流与首个媒体分片抢带宽。
   */
  const archiveBootstrapKey = JSON.stringify([
    params?.bvid ?? "",
    params?.epId ?? "",
    rawCid,
    qualityQn,
    audioOnly,
    playerRevision,
  ]);
  const [archiveUnlockedKey, setArchiveUnlockedKey] = useState<string | null>(null);

  // 番剧 / 影视卡片直入：链接只带 season（索引/排行榜接口都不给 bvid/cid），
  // 先取 season 详情挑出要播的那一集，再把 URL 规范成带完整取流键的形态
  // （replace，不占返回栈）。挑集规则与历史卡一致：上次看到的那一集还挂在
  // 分集表里就进它，否则首集；换集仍走右侧栏「分集」。bvid/cid 已在手
  // （搜索、历史、分集链路）时不经此路径。
  const seasonEntry = params && params.cid <= 0 && !params.bvid ? params.seasonId : null;
  const entrySeasonQuery = useQuery({
    queryKey: ["video_season", seasonEntry ?? "", ""],
    enabled: seasonEntry !== null,
    queryFn: () => videoGetSeason({ seasonId: seasonEntry! }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const entryHistoryQuery = useQuery({
    // 与下方续播查询同 key 形状与选项：这里读过的记录，播放页挂上同 key
    // 查询时可能仍在缓存里直接复用；被回收了也只是多一次本地读盘。
    queryKey: ["video_history_resume", "pgc", seasonEntry ?? ""],
    enabled: seasonEntry !== null,
    queryFn: () => videoHistoryFind("pgc", seasonEntry!),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  useEffect(() => {
    if (seasonEntry === null) return;
    const season = entrySeasonQuery.data;
    // 历史也落定后才挑集：它慢半拍就把人打发到首集，续播语义就破了。
    if (!season || entryHistoryQuery.isPending) return;
    // 空分集（版权/地区限制）不跳转，留在直入失败态给出可读解释。
    const episode = videoPgcEntryEpisode(season.episodes, entryHistoryQuery.data);
    if (!episode) return;
    navigate(
      videoPlayPath({
        bvid: episode.bvid,
        cid: episode.cid,
        epId: episode.ep_id,
        title: season.title,
        aid: episode.aid,
      }),
      { replace: true },
    );
  }, [
    seasonEntry,
    entrySeasonQuery.data,
    entryHistoryQuery.data,
    entryHistoryQuery.isPending,
    navigate,
  ]);

  // 稿件详情：搜索/UP 列表条目没有 cid 时补齐取流键（P1），同时取 UGC 合集——
  // 稿件属于合集时连播沿合集走。与右侧栏 archive 查询同 key、同 staleTime，
  // 共享一次请求。PGC（epId）有专属分集接口，不经此路径。
  const archiveQuery = useQuery({
    queryKey: ["video_archive", params?.bvid ?? ""],
    enabled:
      Boolean(params?.bvid) &&
      !params?.epId &&
      (rawCid <= 0 || archiveUnlockedKey === archiveBootstrapKey),
    queryFn: () => videoGetArchive(params!.bvid!),
    staleTime: 5 * 60_000,
    retry: false,
  });

  // PGC 剧集详情：观看历史按「作品」去重，PGC 的作品标识是 season_id，而 URL 只带
  // ep_id，必须靠它换出 season_id 与剧集名。与右侧栏 season 查询同 key、同
  // staleTime，共享一次请求（侧栏本来就要这份数据，这里不额外发起网络请求）。
  const seasonQuery = useQuery({
    queryKey: ["video_season", "", params?.epId ?? ""],
    enabled: Boolean(params?.epId),
    queryFn: () => videoGetSeason({ epId: params!.epId! }),
    staleTime: 5 * 60_000,
    retry: false,
  });

  /**
   * 本次播放属于哪部作品，即观看历史的主键。
   *
   * 刻意不经 `cid` 推导：跨分 P 续播要拿这条历史反过来决定播哪一个 cid，
   * 身份若再依赖 cid 就成了环。UGC 的 oid 是 URL 直接给的 bvid，
   * PGC 的 oid 是 season_id（要等 season 详情换出来）。
   */
  const historyKind: VideoHistoryKind | null = !params
    ? null
    : params.epId
      ? "pgc"
      : params.bvid
        ? "ugc"
        : null;
  const historyOid = (params?.epId ? seasonQuery.data?.season_id : params?.bvid) ?? "";

  /**
   * 这部作品上次看到哪。
   *
   * 独立的 key 前缀（不是 `VIDEO_HISTORY_QUERY_KEY`）：历史页清空/删除时按
   * `["video-history"]` 前缀写缓存，续播查询的数据形状是单条记录而不是列表，
   * 混在同一前缀下会被写成数组。`staleTime: Infinity` 让它一次解析后不再变动——
   * 边看边上报会不断改写这部作品的历史，但续播位置只在进页时有意义。
   */
  const resumeQuery = useQuery({
    queryKey: ["video_history_resume", historyKind ?? "", historyOid],
    enabled: !continuingEpisode && historyKind !== null && historyOid.length > 0,
    queryFn: () => videoHistoryFind(historyKind!, historyOid),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  /**
   * 播放器要等续播身份和历史一起落定，否则先从 0 播再跳会闪一下。
   * PGC 的 season 详情负责提供历史主键，本身也是这条依赖的一部分；否则
   * `historyOid` 从空变成 season_id 时会让已经起播的媒体白白重建一次。
   */
  const resumePending =
    !continuingEpisode &&
    historyKind !== null &&
    ((historyKind === "pgc" && seasonQuery.isPending) ||
      (historyOid.length > 0 && resumeQuery.isPending));
  // 取流键。URL 带了就用它（用户明确点的那一集）；只带 bvid 进来（首页/搜索/UP 主
  // 卡片）时，上次看到一半的那一 P 优先于详情给的 P1 —— 「上次退出的地方」包含
  // 「上次看的是哪一 P」。续播查询未落定前保持 0：先按 P1 取流再切到上次那一 P
  // 会白起一轮代理会话，还要多一次播放器重建。
  const cid =
    rawCid > 0 ? rawCid : resumePending ? 0 : videoResumeCid(resumeQuery.data, archiveQuery.data);
  // 弹幕发送历史与 PGC 分集都用 aid；URL 直入时用详情补齐。
  const aid = params?.aid || archiveQuery.data?.aid || null;

  const videoKey = `${params?.bvid ?? params?.epId ?? ""}:${cid}`;
  // 不按播放器换代重置：同内容的 metadata/resize/重试不能重复发起自动导航。
  const autoShortsKeyRef = useRef<string | null>(null);
  const shortsNavigationRef = useRef<{ cancelled: boolean } | null>(null);
  const cancelShortsNavigation = useCallback(() => {
    if (shortsNavigationRef.current) shortsNavigationRef.current.cancelled = true;
    shortsNavigationRef.current = null;
  }, []);
  useLayoutEffect(() => {
    autoShortsKeyRef.current = null;
  }, [videoKey]);
  useLayoutEffect(() => cancelShortsNavigation, [cancelShortsNavigation, location.key, videoKey]);
  // 离场动画会保留旧页面与冻结路由；浏览器 Back 已经发生时要立即取消在途导航。
  useEffect(() => {
    window.addEventListener("popstate", cancelShortsNavigation);
    return () => window.removeEventListener("popstate", cancelShortsNavigation);
  }, [cancelShortsNavigation]);
  // 渲染期不读 ref：内容键同步给记录续播快照的回调。
  useLayoutEffect(() => {
    videoKeyRef.current = videoKey;
  }, [videoKey]);
  const frameAspectRatio =
    frameSize && (frameSize.key === videoKey || continuingEpisode) ? frameSize.ratio : null;
  /**
   * 列表卡片带来的画幅先验。
   *
   * 只用于在媒体元数据到达前决定是否进入竖屏等待态；最终分流仍由
   * `shouldAutoEnterVideoShorts` 核对详情、分 P 与画幅。没有先验的入口
   * （搜索、历史等）保持原有行为。
   */
  const frameHintAspectRatio = videoFrameHintFromState(location.state, videoKey);
  const detailsResizeEnabled =
    mobileClient &&
    portraitOrientation &&
    stackedDetails &&
    !webFullscreen &&
    !fullscreen.fullscreen &&
    !audioOnly &&
    canResizeVideoDetails(frameAspectRatio);
  const detailsContentRef = useDetailsResize({
    enabled: detailsResizeEnabled,
    aspectRatio: frameAspectRatio,
    containerRef: detailsFrameRef,
    resetKey: videoKey,
  });
  const androidPlayerControls = useAndroidPlayerControls(clientPlatform === "android", videoKey);
  const nativePlayerControlsActive = androidPlayerControls.supported;
  const playerControlVolume = androidPlayerControls.state?.mediaVolume ?? volume;
  const playerControlMuted = androidPlayerControls.state
    ? muted || androidPlayerControls.state.mediaVolume <= 0
    : muted;
  // 旋转与全屏绑定：转到横屏自动全屏，转回竖屏自动退出（仅限自动进来的那次）。
  useAndroidFullscreenOrientation({
    enabled: clientPlatform === "android",
    fullscreen: fullscreen.fullscreen,
    aspectRatio: frameAspectRatio,
    isLandscape: !portraitOrientation,
    enterFullscreen: fullscreenToggle,
    exitFullscreen: fullscreenExit,
  });

  const [lockSession, setLockSession] = useState({
    fullscreen: fullscreen.fullscreen,
    videoKey,
  });
  if (lockSession.fullscreen !== fullscreen.fullscreen || lockSession.videoKey !== videoKey) {
    setLockSession({ fullscreen: fullscreen.fullscreen, videoKey });
    if (!continuingEpisode || lockSession.fullscreen !== fullscreen.fullscreen) {
      setFullscreenLocked(false);
    }
  }

  /**
   * 本次播放要写进观看历史的那一行。
   *
   * `oid` 为空表示身份还没解析出来（PGC 的 season 详情未到、或 UGC 连 bvid 都没有），
   * 此时不上报——宁可漏记开头几秒，也不能写一行认不出是哪部作品的历史。
   */
  const historyEntry = useMemo<VideoHistoryItem | null>(() => {
    if (!params || historyKind === null || historyOid.length === 0) return null;
    const watchedAt = 0; // 上报时取当前时间，这里只组装身份与元数据。
    if (historyKind === "pgc") {
      const season = seasonQuery.data;
      const episode = season?.episodes.find((item) => item.ep_id === params.epId) ?? null;
      if (!season) return null;
      return {
        kind: "pgc",
        oid: historyOid,
        title: season.title,
        cover: episode?.cover || season.cover,
        // 剧集没有单一作者，副行留给分集标题。
        author: "",
        part_title: episode?.long_title || episode?.title || "",
        bvid: episode?.bvid ?? "",
        cid: episode?.cid ?? params.cid,
        ep_id: params.epId ?? "",
        aid: episode?.aid || params.aid || "",
        part_id: "",
        progress: 0,
        duration: 0,
        watched_at: watchedAt,
      };
    }
    const archive = archiveQuery.data;
    // 分 P 标题：多 P 稿件才有意义，单 P 稿件的 pages 为空，留空即可。
    const part = archive?.pages.find((page) => page.cid === cid) ?? null;
    return {
      kind: "ugc",
      // UGC 的 oid 就是 bvid，两个字段同源。
      oid: historyOid,
      // 详情未到时用 URL 带的标题兜底：至少历史里不是空标题。
      title: archive?.title || params.title || "",
      cover: archive?.cover ?? "",
      author: archive?.author ?? "",
      part_title: part ? part.part || `P${part.page}` : "",
      bvid: historyOid,
      cid,
      ep_id: "",
      aid: aid ?? "",
      part_id: "",
      progress: 0,
      duration: 0,
      watched_at: watchedAt,
    };
  }, [aid, archiveQuery.data, cid, historyKind, historyOid, params, seasonQuery.data]);

  // 元数据可晚于播放器到达，但每个 cid 的条目对象独立存活：换集的 layout
  // 更新不能覆盖旧播放器随后在 passive cleanup 中要 flush 的身份。
  const historySession = useMemo(() => new VideoPlaybackHistory(cid), [cid]);
  const historyResumeAtRef = useRef(0);
  useLayoutEffect(() => {
    historySession.update(historyEntry);
    historyResumeAtRef.current = continuingEpisode
      ? 0
      : videoResumePosition(resumeQuery.data, { cid, epId: params?.epId ?? null });
  }, [cid, continuingEpisode, historyEntry, historySession, params?.epId, resumeQuery.data]);
  /**
   * 跨分 P 续播的提示。
   *
   * 同一分 P 内的位置续播是静默的（用户看到的还是他点开的那个内容），但落到
   * 别的一 P 是内容身份的变化，不说一声会让人以为点错了。按 cid 记忆去重，
   * 换画质/重试不会重复弹。
   */
  const crossPartNoticeRef = useRef(0);
  useEffect(() => {
    const archive = archiveQuery.data;
    if (rawCid > 0 || cid <= 0 || !archive || cid === archive.cid) return;
    if (crossPartNoticeRef.current === cid) return;
    crossPartNoticeRef.current = cid;
    const part = archive.pages.find((page) => page.cid === cid);
    notify.info(
      part ? `已续播上次观看的 P${part.page}` : "已续播上次观看的分 P",
      part?.part || undefined,
    );
  }, [archiveQuery.data, cid, rawCid]);

  /** 这一集上次写盘的时刻；null = 还没写过。换集时由播放器 effect 重置。 */
  const historyReportedAtRef = useRef<number | null>(null);

  const queryClient = useQueryClient();

  /**
   * 把进度写进本地观看历史。
   *
   * 身份由播放器所属的 historySession 提供，允许同 cid 补齐标题/封面，但
   * 换集后旧实例仍能正确 flush。`force` 用于暂停/播完/离开，绕过节流窗口。
   * 失败只吞掉——历史是本地记账,不该让它的故障打断播放。
   */
  const reportVideoProgress = useCallback(
    (entry: VideoHistoryItem, position: number, totalDuration: number, force: boolean) => {
      const now = Date.now();
      if (force) {
        if (!isWatchProgressWorthKeeping(position)) return;
      } else if (!shouldReportWatchProgress(position, historyReportedAtRef.current, now)) {
        return;
      }
      historyReportedAtRef.current = now;
      void videoHistoryAdd({
        ...entry,
        progress: position,
        duration: totalDuration > 0 ? totalDuration : 0,
        watched_at: now,
      })
        .then(() => queryClient.invalidateQueries({ queryKey: VIDEO_HISTORY_QUERY_KEY }))
        .catch(() => undefined);
    },
    [queryClient],
  );
  // 按字段订阅：邻项选择器返回 store 内既有对象，队列不变时引用稳定。
  const nextItem = usePlaylistStore((state) => state.getNextItem());
  const prevItem = usePlaylistStore((state) => state.getPreviousItem());
  const playlistLength = usePlaylistStore((state) => state.items.length);
  const playlistKind = usePlaylistStore((state) => state.kind);
  const loopPlayback = usePlaylistStore((state) => state.loopPlayback);
  const autoPlayNext = usePlaylistStore((state) => state.autoPlayNext);
  const autoPlayRelated = usePlaylistStore((state) => state.autoPlayRelated);
  const toggleLoopPlayback = usePlaylistStore((state) => state.toggleLoopPlayback);
  const toggleAutoPlayNext = usePlaylistStore((state) => state.toggleAutoPlayNext);
  const toggleAutoPlayRelated = usePlaylistStore((state) => state.toggleAutoPlayRelated);
  const bvid = params?.bvid ?? null;
  const epId = params?.epId ?? null;
  // 播放页自身**不**按屏蔽名单拦路（屏蔽是「别再推给我」而不是「禁止我打开」），
  // 只让侧栏相关视频与播完后的相关连播跳过被屏蔽的 UP 主。
  const blockedUploaders = useVideoBlockedUploaders();

  /**
   * 控制条「播放下一个」的目标：当前视频自身选集里的下一项。它与来源队列无关，
   * 没有选集或已在最后一集时为 null（按钮随之不出现）。
   */
  const selectionNextItem = nextSelectionItem({
    epId,
    bvid,
    cid,
    episodes: seasonQuery.data?.episodes,
    archive: archiveQuery.data,
  });
  /** 预加载从末片缓冲就绪后开始，双开关开启时同时准备下一集的播放代理。 */
  const videoNextEpisodePreload = useSettingsStore((state) => state.videoNextEpisodePreload);
  const prepareNextPlayback =
    videoNextEpisodePreload && autoPlayNext && !loopPlayback && !audioOnly;
  /**
   * 已预热的下一集身份。用 ref 而不是 state：预热是副作用，不驱动渲染；
   * 换集后 cid 变，自然就允许对新的一集再预热一次。
   */
  const preloadedNextRef = useRef<string | null>(null);
  /**
   * 已把末片缓冲进本机的那一轮媒体会话（其 `playUrl`）。
   *
   * 这是预热的闸门：存会话身份而不是布尔量。取流地址本身就是一轮代理会话的
   * 唯一标识（每次 `video_get_play_info` 都新绑端口），换集、换画质与重试都会
   * 换一个空缓冲的新地址，旧身份自然失配、闸门随之关闭，不必在渲染期或 effect
   * 里手动重置，也就没有「新会话还在取流、上一轮的 true 已经放行预热」的窗口。
   */
  const [tailBufferedUrl, setTailBufferedUrl] = useState<string | null>(null);

  const selectionNextItemRef = useRef<PlaylistItem | null>(null);
  useLayoutEffect(() => {
    selectionNextItemRef.current = selectionNextItem;
  }, [selectionNextItem]);
  const episodeNavigationRef = useRef({
    entryKey: location.key,
    startupEntryKey,
    season: seasonQuery.data,
    seasonUpdatedAt: seasonQuery.dataUpdatedAt,
  });
  useLayoutEffect(() => {
    episodeNavigationRef.current = {
      entryKey: location.key,
      startupEntryKey,
      season: seasonQuery.data,
      seasonUpdatedAt: seasonQuery.dataUpdatedAt,
    };
  }, [location.key, seasonQuery.data, seasonQuery.dataUpdatedAt, startupEntryKey]);

  /** 自动连播、控件与快捷键共用导航；是否替换历史由调用方按目标语义决定。 */
  const goToPlaylistItem = useCallback(
    (item: PlaylistItem, replace = false, state?: VideoEpisodeNavigationState) => {
      navigate(
        videoPlayPath({
          bvid: item.bvid,
          cid: item.cid,
          epId: item.epId,
          title: item.title,
          aid: item.aid,
        }),
        { replace, state },
      );
    },
    [navigate],
  );

  /** 来源队列没有下一项时，按相关视频接口顺序建立新的推荐队列并跳转。 */
  const playRelatedItem = useCallback(
    (canNavigate: () => boolean) => {
      void queryClient
        .fetchQuery({
          queryKey: ["video_related", bvid ?? ""],
          queryFn: () => videoGetRelated(bvid!),
          staleTime: 5 * 60_000,
        })
        .then((page) => {
          if (!canNavigate()) return;
          const items = relatedPlaylistItems(page.items, bvid ?? "", blockedUploaders);
          const target = items[0];
          if (!target) return;
          const state = usePlaylistStore.getState();
          state.setPlaylist(items, target.id, "feed");
          goToPlaylistItem(target);
        })
        .catch(() => undefined);
    },
    [bvid, blockedUploaders, goToPlaylistItem, queryClient],
  );

  // 只响应路由身份变化：点相关/投稿卡片会先装新队列，再提交导航，
  // 不能因 store 更新而拿旧路由把新队列清空或抢回旧选集。若新视频不在旧队列中，
  // 立即丢弃旧队列，避免结束事件在稿件详情到达前沿用推荐页的下一项。
  useEffect(() => {
    const list = usePlaylistStore.getState();
    const matchesCurrent =
      Boolean(bvid) &&
      (playlistContainsCurrentItem(list.items, bvid, rawCid) ||
        (cid > 0 && playlistContainsCurrentItem(list.items, bvid, cid)));
    if (matchesCurrent) {
      const currentId = `${bvid}_${rawCid}`;
      if (list.currentId !== currentId && list.items.some((item) => item.id === currentId)) {
        list.setCurrentItem(currentId);
      }
      return;
    }
    if (bvid && (rawCid > 0 || cid > 0) && list.items.length > 0) list.clearPlaylist();
  }, [bvid, cid, rawCid]);

  // PGC 分集不经 archiveQuery：进入的剧集不在播放列表（epId 维度，UGC
  // 列表项的 epId 恒为 null）时，那份列表是残留快照，同样清空——否则
  // 「下一个」会跳回之前看过的 UGC 视频。侧栏点选分集装好的列表
  // 含当前 epId，不受影响。
  useEffect(() => {
    const list = usePlaylistStore.getState();
    if (!epId || list.items.length === 0) return;
    if (list.items.some((item) => item.epId === epId)) return;
    list.clearPlaylist();
  }, [epId]);

  // 来源队列优先；没有有效来源时才为多 P 直链建立选集队列。
  // 合集只展示在侧栏，不能凭稿件元数据接管推荐、搜索或 UP 投稿顺序。
  useEffect(() => {
    const archive = archiveQuery.data;
    const list = usePlaylistStore.getState();
    if (!archive || !bvid || cid <= 0) return;
    if (
      playlistContainsCurrentItem(list.items, bvid, rawCid) ||
      playlistContainsCurrentItem(list.items, bvid, cid)
    )
      return;
    if (archive.pages.length > 0) {
      list.setPlaylist(
        archive.pages.map((page) => playlistItemFromArchivePage(archive.bvid, archive.aid, page)),
        `${bvid}_${cid}`,
        "sequence",
      );
    } else if (list.items.length > 0) {
      list.clearPlaylist();
    }
  }, [archiveQuery.data, bvid, cid, rawCid]);

  const [playbackSessions] = useState(() => new VideoPlaybackSessions(videoStopPlay));
  useLayoutEffect(() => {
    if (!prepareNextPlayback) {
      playbackSessions.releaseNext();
      preloadedNextRef.current = null;
    }
  }, [playbackSessions, prepareNextPlayback]);

  /** 取流结果是有所有权的资源，只有显式换画质/重试才申请新会话。 */
  const playInfoQuery = useQuery({
    queryKey: [
      "video_play_info",
      playbackOwnerId,
      cid,
      params?.bvid ?? "",
      params?.epId ?? "",
      qualityQn,
      audioOnly,
      playerRevision,
    ],
    enabled: params !== null && cid > 0,
    queryFn: (context) => {
      // 本轮令牌和结算函数必须在发起取流时捕获：旧请求迟到时不能读到新令牌。
      const attempt = autoRecoveryActiveRef.current;
      const settle = autoRecoverySettleRef.current;
      return playbackSessions.acquireForQuery(
        videoKey,
        context,
        () =>
          videoGetPlayInfo({
            bvid: params?.bvid ?? null,
            cid,
            ep_id: params?.epId ?? null,
            qn: qualityQn,
            audio_only: audioOnly,
            // 与下一分集预热使用同一缓存键空间；仅音频模式不读写分片缓存。
            media_cache: videoNextEpisodePreload && !audioOnly,
          }),
        {
          preparedKey: prepareNextPlayback
            ? episodePlaybackKey(bvid, cid, epId, qualityQn, playerRevision)
            : null,
          autoRecoveryCheck: (held) => {
            const media = videoRef.current;
            const stillHeldSource =
              held.key === videoKey &&
              playInfoResultRef.current === held &&
              held === playbackSessions.heldResult() &&
              playUrlRef.current === videoPlaybackSourceUrl(held);
            const validAutoAttempt =
              autoRecoveryActiveRef.current === attempt &&
              !!attempt?.() &&
              !!media &&
              hasPlayableAutoRecoveryData(media);
            if (!validAutoAttempt || !stillHeldSource) return { keepHeld: false };
            // 新结果还没提交：旧播放器已恢复时撤销这次重建，失败请求也只
            // 沿用仍活着的旧会话。query 状态由 media 事件负责复位。
            setWaiting(false);
            setLoading(false);
            setPlaybackError(null);
            return { keepHeld: true };
          },
          onSettled: settle,
        },
      );
    },
    // 换画质/重试期间保留旧数据：旧播放器继续播到新信息就位，而不是先黑屏等请求。
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // 请求池按对象身份移交所有权，不能被 query 的结构共享复制成另一份结果。
    structuralSharing: false,
    gcTime: 0,
    retry: false,
  });
  // 失败也属于「非 placeholder」状态，不能因此认定新 cid 已落定。身份随
  // 结果返回，A→B 失败→重试时即使 query 再给 A 的 placeholder，也绝不播放 A。
  const switchingItem = Boolean(playInfoQuery.data && playInfoQuery.data.key !== videoKey);
  const playInfo: VideoPlayInfo | undefined = videoPlaybackForKey(playInfoQuery.data, videoKey);
  /**
   * 实际选中视频轨的宽高比。
   *
   * 它比列表先验更可靠，又比媒体元素的 `loadedmetadata` 更早：取流结果一到就能
   * 判定竖画幅，不必等 `<video>` 挂载并解码首帧。
   */
  const streamAspectRatio = videoDimensionAspect(playInfo?.dimension);
  /** 自动恢复提交前核对当前 query 结果与媒体源，不能靠渲染闭包读旧值。 */
  useLayoutEffect(() => {
    playerSettingsRef.current = { playerRevision, qualityQn, audioOnly, videoKey };
    playInfoResultRef.current = playInfoQuery.data;
    playDurationRef.current = playInfo?.duration ?? 0;
    playInfoSettledRef.current = !playInfoQuery.isFetching && !playInfoQuery.isPlaceholderData;
    // keepPreviousData 的占位渲染仍属于本轮取流，令牌留到结果终态结算。
    if (autoRecoveryActiveRef.current && !autoRecoveryActiveRef.current()) {
      autoRecoveryActiveRef.current = null;
    }
  }, [
    audioOnly,
    playerRevision,
    playInfoQuery.data,
    playInfoQuery.isFetching,
    playInfoQuery.isPlaceholderData,
    playInfo?.duration,
    qualityQn,
    videoKey,
  ]);

  const mpdUrl = playInfo?.mpd_url;
  // 仅音频时直接播音轨地址并使用浏览器原生媒体能力；视频轨使用 Video.js 的 DASH 适配器。
  const playUrl = playInfo?.audio_only ? playInfo.audio_url : mpdUrl;
  const playbackStartupKey = videoStartupSessionKey({
    videoKey,
    qualityQn,
    audioOnly,
    playerRevision,
    playUrl,
  });
  const {
    mediaReady,
    chromeReady: playbackChromeReady,
    release: releaseStartup,
  } = useVideoStartupGate(playbackStartupKey);
  const controlsAvailable = playbackChromeReady || continuingEpisode;
  useVideoStartupReveal({
    containerRef: detailsFrameRef,
    entryKey: startupEntryKey,
    ready: playbackChromeReady,
    orientation: portraitOrientation ? "portrait" : "landscape",
    mobileClient,
  });
  const mediaReadyRef = useRef(mediaReady);
  useLayoutEffect(() => {
    mediaReadyRef.current = mediaReady;
  }, [mediaReady]);
  useEffect(() => {
    if (mediaReady) setArchiveUnlockedKey(archiveBootstrapKey);
  }, [archiveBootstrapKey, mediaReady]);
  const playKind: VideoJsPlaybackKind = playInfo?.audio_only ? "native" : "dash";
  // Video.js 的 dash.js 适配器原生处理带 SegmentList 的 MPD，不再维护私有分片时间轴补丁。
  useLayoutEffect(() => {
    playUrlRef.current = playUrl;
    playbackStartupKeyRef.current = playbackStartupKey;
  }, [playUrl, playbackStartupKey]);

  /**
   * 设置改变时完整 key 会先关闭闸门，但 keepPreviousData 仍可能返回同一地址。
   * 查询真正结算后，若现存媒体就是该地址且已经可播，只重新放行闸门，不重绑源。
   * 旧查询的 placeholder/pending 状态不能走这里，避免比新结果更早放行。
   */
  useEffect(() => {
    const media = videoRef.current;
    if (
      !canReleaseExistingVideoSource({
        activeSource: activeMediaSourceRef.current?.url ?? null,
        activeKind: activeMediaSourceRef.current?.kind ?? null,
        playUrl,
        playKind,
        queryFetching: playInfoQuery.isFetching,
        placeholder: playInfoQuery.isPlaceholderData,
        mediaReady,
        readyState: media?.readyState ?? 0,
        mediaError: Boolean(media?.error),
      })
    ) {
      return;
    }
    releaseStartup(playbackStartupKey);
  }, [
    mediaReady,
    playbackStartupKey,
    playInfoQuery.isFetching,
    playInfoQuery.isPlaceholderData,
    playKind,
    playUrl,
    releaseStartup,
  ]);

  // 换集过渡：清掉旧集的播放错误并停住旧画面/声音（playInfo 已抹成 undefined，
  // 播放器 effect 会随之销毁旧实例），等新集信息就位再重建。
  const [wasSwitchingItem, setWasSwitchingItem] = useState(switchingItem);
  if (switchingItem !== wasSwitchingItem) {
    setWasSwitchingItem(switchingItem);
    if (switchingItem) {
      setPlaybackError(null);
      setPaused(true);
    }
  }
  useEffect(() => {
    if (!switchingItem) return;
    const media = videoRef.current;
    if (media && !media.paused) media.pause();
  }, [switchingItem]);

  /** 切换画质：记录续播点后带着 qn 重取。 */
  const changeQuality = useCallback(
    (qn: number) => {
      if (qn === qualityQn) return;
      autoRecoveryActiveRef.current = null;
      captureResumeRef.current?.();
      setQualityQn(qn);
    },
    [qualityQn],
  );

  /** 仅音频（听视频）：与切画质同一重建链路（记录续播点 → 重取播放信息）。 */
  const toggleAudioOnly = useCallback(() => {
    autoRecoveryActiveRef.current = null;
    captureResumeRef.current?.();
    const nextAudioOnly = !audioOnly;
    if (nextAudioOnly && pictureInPicture?.isPictureInPicture) {
      void pictureInPicture.exitPictureInPicture();
    }
    setAudioOnly(nextAudioOnly);
  }, [audioOnly, pictureInPicture]);

  // CC 字幕和章节来自同一个 player v2 请求；缺失/失败均不阻塞播放。
  const playerMetaQuery = useQuery({
    queryKey: ["video_player_meta", cid, params?.bvid ?? "", params?.epId ?? ""],
    enabled: cid > 0 && mediaReady,
    queryFn: () =>
      videoGetPlayerMeta({
        bvid: params?.bvid ?? null,
        cid,
        ep_id: params?.epId ?? null,
      }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const subtitles = useMemo(() => playerMetaQuery.data?.subtitles ?? [], [playerMetaQuery.data]);
  const chapters = playerMetaQuery.data?.chapters;
  /** 章节菜单的条目：与章节轨同一份数据，只剔除零长和越过实际时长的项。 */
  const menuChapters = useMemo(() => playableChapters(chapters, duration), [chapters, duration]);
  const hasMenuChapters = menuChapters.length > 0;
  // 只在当前章节变化时重渲染，进度本身不触发播放页渲染。
  const activeChapter = usePlaybackClock(playbackClock, (seconds) =>
    activeChapterIndex(menuChapters, seconds),
  );
  useEffect(() => {
    // 切 P/换集后没有章节，按钮随之消失，残留的展开态会让控制栏一直常驻。
    // oxlint-disable-next-line react/set-state-in-effect
    if (!hasMenuChapters) setChapterMenuOpen(false);
  }, [hasMenuChapters]);

  // 视频缩略图（storyboard）快照：无快照或纯音频不请求。
  const storyboardQuery = useQuery({
    queryKey: ["video_storyboard", cid, bvid ?? "", epId ?? ""],
    enabled: cid > 0 && !audioOnly && mediaReady,
    queryFn: async () => {
      // 雪碧图必须经本机图片代理（videoshot CDN 拒绝非 bilibili Referer），
      // 而代理端口是异步取回的。先等它就绪，否则 VTT 可能烧进直连 URL ——
      // VTT 只在快照数据变化时重算，错过就是整页没有缩略图。
      await preloadImageProxy();
      return videoGetStoryboard({ bvid, cid, ep_id: epId });
    },
    staleTime: 10 * 60_000,
    retry: false,
  });

  const [storyboardVttUrl, setStoryboardVttUrl] = useState<string | null>(null);
  const storyboardData = storyboardQuery.data;
  useEffect(() => {
    if (!mediaReady || !storyboardData) {
      // oxlint-disable-next-line react/set-state-in-effect
      setStoryboardVttUrl(null);
      return;
    }
    const vtt = storyboardToVtt(storyboardData, duration);
    if (!vtt) {
      // oxlint-disable-next-line react/set-state-in-effect
      setStoryboardVttUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    // oxlint-disable-next-line react/set-state-in-effect
    setStoryboardVttUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [mediaReady, storyboardData, duration]);

  // 投屏直链：打开弹层时才取（html5 playurl 的 MP4，与主播放链路无关）。
  const castQuery = useQuery({
    queryKey: ["video_cast_url", cid, params?.bvid ?? "", params?.epId ?? ""],
    enabled: castOpen && cid > 0 && mediaReady,
    queryFn: () =>
      videoGetCastUrl({
        bvid: params?.bvid ?? null,
        cid,
        ep_id: params?.epId ?? null,
      }),
    staleTime: 5 * 60_000,
    retry: false,
  });

  // layout 提交即从请求池接管（也包含已显示的 placeholder）；旧播放器的
  // passive cleanup 全部完成之后才停旧代理。error/undefined 不清空所有权。
  useLayoutEffect(() => {
    if (playInfoQuery.data) playbackSessions.retain(playInfoQuery.data);
  }, [playInfoQuery.data, playbackSessions]);
  useEffect(() => {
    playbackSessions.releasePrevious();
  }, [playInfoQuery.data, playbackSessions]);
  const playbackMountEpochRef = useRef(0);
  useEffect(() => {
    const epoch = ++playbackMountEpochRef.current;
    return () => {
      // StrictMode 的 effect 重放仍会使用同一结果，延后一轮微任务确认真正卸载。
      queueMicrotask(() => {
        // 这里比较的是生命周期代号，而不是已卸载的 DOM 节点。
        // oxlint-disable-next-line react-hooks/exhaustive-deps
        if (playbackMountEpochRef.current === epoch) playbackSessions.clear();
      });
    };
  }, [playbackSessions]);

  /**
   * 弹幕分段懒加载。
   *
   * 6 分钟一段，按播放进度取当前段与下一段（跨段的滚动弹幕要提前入场，见
   * `videoDanmakuSegmentsFor`）。已请求过的段号不再请求；`has_more === false`
   * 表示段号越界，之后不再向更大的段号推进。
   */
  const [danmakuEntries, setDanmakuEntries] = useState<readonly VideoDanmakuEntry[]>([]);
  const loadedSegmentsRef = useRef(new Map<number, readonly VideoDanmakuEntry[]>());
  const exhaustedFromRef = useRef<number | null>(null);
  const inFlightSegmentsRef = useRef(new Set<number>());
  // 在途请求计数与「是否已有段落定」驱动弹幕栏的加载态：空结果只有在本段
  // 请求落定之后才能宣布「暂无弹幕」，否则无弹幕视频的弹幕栏会永远转圈。
  const [danmakuRequestsInFlight, setDanmakuRequestsInFlight] = useState(0);
  const [danmakuSegmentSettled, setDanmakuSegmentSettled] = useState(false);
  // 弹幕开关只影响这个 ref 的读数，不进 `ensureDanmakuSegments` 的依赖：
  // 播放器 effect 依赖那个回调，若它的身份随开关变化，开关弹幕会把整个播放器
  // 销毁重建、从 0 秒重播（弹幕是叠加层，没有理由动到媒体本身）。
  const danmakuVisibleRef = useRef(danmakuVisible);
  useLayoutEffect(() => {
    danmakuVisibleRef.current = danmakuVisible;
  }, [danmakuVisible]);

  // 换视频要丢掉上一条的弹幕，否则新视频会投放旧视频的内容。
  const [danmakuCid, setDanmakuCid] = useState(cid);
  if (danmakuCid !== cid) {
    setDanmakuCid(cid);
    setDanmakuEntries([]);
    setDanmakuSegmentSettled(false);
  }
  useEffect(() => {
    loadedSegmentsRef.current = new Map();
    inFlightSegmentsRef.current = new Set();
    exhaustedFromRef.current = null;
  }, [cid]);

  const ensureDanmakuSegments = useCallback(
    (positionMs: number) => {
      if (!cid || !danmakuVisibleRef.current || !mediaReadyRef.current) return;
      // 换视频会把 map/set 换成新实例；在途请求带着旧引用回来时据此丢弃，
      // 否则旧视频的段落会写进新视频的弹幕里。
      const segmentsMap = loadedSegmentsRef.current;
      const inFlight = inFlightSegmentsRef.current;
      for (const segment of videoDanmakuSegmentsFor(positionMs)) {
        const exhaustedFrom = exhaustedFromRef.current;
        if (exhaustedFrom !== null && segment >= exhaustedFrom) continue;
        if (segmentsMap.has(segment)) continue;
        if (inFlight.has(segment)) continue;
        inFlight.add(segment);
        setDanmakuRequestsInFlight((count) => count + 1);
        void videoGetDanmaku(cid, segment)
          .then((result) => {
            if (loadedSegmentsRef.current !== segmentsMap) return;
            segmentsMap.set(segment, videoDanmakuEntries(result.items, segment));
            // `has_more === false` 是上游 HTTP 304 的封装：这一段之后没有内容了。
            if (!result.has_more) {
              exhaustedFromRef.current =
                exhaustedFromRef.current === null
                  ? segment + 1
                  : Math.min(exhaustedFromRef.current, segment + 1);
            }
            setDanmakuSegmentSettled(true);
            setDanmakuEntries(mergeVideoDanmakuEntries([...segmentsMap.values()]));
          })
          .catch(() => {
            // 单段失败不影响其余段落；下次经过这个位置会再试一次。
            // 失败不算落定：加载态继续为真，比误报「暂无弹幕」诚实。
          })
          .finally(() => {
            inFlight.delete(segment);
            setDanmakuRequestsInFlight((count) => count - 1);
          });
      }
    },
    [cid],
  );

  // 媒体就绪或重新开启弹幕后从当前进度加载，续播不白取开头分段。
  useEffect(() => {
    if (danmakuVisible && mediaReady) {
      ensureDanmakuSegments((videoRef.current?.currentTime ?? 0) * 1_000);
    }
  }, [danmakuVisible, ensureDanmakuSegments, mediaReady]);

  const seekTo = useCallback(
    (target: number) => {
      const media = videoRef.current;
      const activeSource = activeMediaSourceRef.current;
      if (
        !media ||
        media.readyState === 0 ||
        !activeSource ||
        activeSource.url !== playUrlRef.current ||
        !Number.isFinite(target)
      ) {
        return;
      }
      // 上限离时长留 0.25s 余量：跳到正正好 duration 会被媒体元素当成播放结束，
      // 留余量让最后一帧真的播出来、再自然触发 ended（自动连播走它的正常路径）。
      const clamped = Math.max(0, duration > 0 ? Math.min(target, duration - 0.25) : target);
      playbackClock.set(clamped);
      setWaiting(true);
      // DASH 的 seek 走原生 `currentTime`，Video.js DASH 适配器会按当前位置处理分片。
      // 不维护播放器私有分片时间轴补丁。
      media.currentTime = clamped;
    },
    [duration, playbackClock],
  );

  /**
   * 下一分集预加载。
   *
   * 闸门是「当前会话的末片已进缓冲」（`tailBufferedUrl` 对上当前 `playUrl`，
   * 见 `isVideoTailBuffered`）：整段还没取完之前，带宽属于正在看的那一集；
   * 片尾分片就位说明取流已追到结尾，预热下一集的起播字节才不再与当前播放抢带宽。
   * 换集/换画质/重试都换取流地址，闸门因此自然重新关闭，新会话的末片再次进
   * 缓冲前不会放行。
   *
   * 按当前代理、下一集身份和预加载模式去重。准备代理失败时，切集照常取流。
   */
  const preloadEpisode = videoEndedTargets(selectionNextItem, nextItem, playlistKind).episode;
  useEffect(() => {
    // 仅音频模式不启用分片缓存（后端忽略该位），预热也不会被读回，直接不做。
    if (!mediaReady || !videoNextEpisodePreload || audioOnly || loading || playbackError) return;
    // 末片闸门：当前会话的最后一个分片还没进缓冲，就不碰下一集的取流。
    if (!playUrl || tailBufferedUrl !== playUrl) return;
    if (!preloadEpisode || preloadEpisode.cid <= 0) {
      playbackSessions.releaseNext();
      preloadedNextRef.current = null;
      return;
    }
    const next = preloadEpisode;
    const key = episodePlaybackKey(
      next.bvid || null,
      next.cid,
      next.epId,
      qualityQn,
      playerRevision,
    );
    const preloadKey = JSON.stringify([playUrl, key, prepareNextPlayback]);
    if (preloadedNextRef.current === preloadKey) return;
    preloadedNextRef.current = preloadKey;
    const request = () =>
      videoPreloadNext(
        {
          bvid: next.bvid || null,
          cid: next.cid,
          ep_id: next.epId,
          qn: qualityQn,
          audio_only: false,
        },
        prepareNextPlayback,
      );
    if (prepareNextPlayback) playbackSessions.prepareNext(key, request);
    else void request().catch(() => undefined);
  }, [
    mediaReady,
    videoNextEpisodePreload,
    audioOnly,
    loading,
    playbackError,
    tailBufferedUrl,
    playUrl,
    playbackSessions,
    playerRevision,
    preloadEpisode,
    prepareNextPlayback,
    qualityQn,
  ]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playUrl) return;
    // 续播位置还没查出来就先不建播放器：先从 0 起播再跳会让画面闪一下，
    // 而这条查询是本地 SQLite，通常早于 playUrl（网络请求）就位。
    if (resumePending) return;
    const media = video;
    // 本轮的取流地址：effect 已保证它存在，之后的闸门登记不再需要可空判断。
    const sessionUrl = playUrl;
    // 时长在绑定时快照：内容切换后旧播放器的迟到事件和 cleanup 不能读到新集时长。
    const sourceDuration = playDurationRef.current;
    activeMediaSourceRef.current = { url: sessionUrl, kind: playKind };
    let cancelled = false;
    let endedTimer: ReturnType<typeof setTimeout> | null = null;
    let endedSequence = 0;
    // DASH 在建播放器时通过 MPD anchor 定位；原生音频仍需等 metadata 才能 seek。
    // 两条路径都在 onReady 一次性恢复本次快照的播放/暂停意图。
    let pendingInitialResume: { position: number; playing: boolean } | null = null;
    // 未恢复到有效媒体位置前，失败实例的 0 秒不能覆盖上一轮留下的断点。
    let positionReady = false;
    let initialResumePosition = 0;
    let initialSeekPending = false;
    /**
     * 所有可播事件共用的放行入口。
     *
     * 设置变化期间继续拦截 pending/placeholder；恢复续播位置时还要等 seek
     * 完成。暂停的纯音频只会在 metadata 后执行 seek，随后可能只收到 seeked
     * 或第二轮 canplay，不能把 `playing` 当作唯一出口。
     */
    function releaseCurrentStartup() {
      const currentSource = activeMediaSourceRef.current;
      const allowed = canReleaseVideoMedia({
        sessionMatchesTarget: playUrlRef.current === sessionUrl,
        querySettled: playInfoSettledRef.current,
        activeSourceMatches: currentSource?.url === sessionUrl && currentSource.kind === playKind,
        readyState: media.readyState,
        mediaSeeking: media.seeking,
        mediaError: Boolean(media.error),
        positionReady,
        initialSeekPending,
      });
      if (!allowed) {
        return;
      }
      releaseStartup(playbackStartupKeyRef.current);
    }
    function establishPosition() {
      if (
        media.readyState >= 2 &&
        Number.isFinite(media.currentTime) &&
        (initialResumePosition <= 0 || media.currentTime > 0)
      ) {
        positionReady = true;
      }
    }
    /**
     * 记下本轮会话的位置，供同内容重建（画质/仅音频/重试）接着播。
     *
     * 默认只接受「全局内容键仍是本轮」的调用：内容已经切走之后迟到的
     * `waiting` 等事件不能把上一轮的位置写进下一轮。但 cleanup 是本轮会话
     * 的终点，必须用它自己的 key 记录，不能因此被闸门拦下 —— 离开播放页
     * 时 layout 已先一步把全局键指向新视频，拦下就等于丢掉「离开前的位置」，
     * 而 `resumeAtRef` 里还会留着更早一次重建的旧位置，返回时反而用它
     * 覆盖正确的磁盘历史。
     */
    function captureResume(options?: { readonly force?: boolean }) {
      if (!shouldCaptureResume(videoKeyRef.current, videoKey, options?.force ?? false)) return;
      resumeAtRef.current = videoPlaybackSnapshot(
        resumeAtRef.current,
        videoKey,
        media,
        positionReady,
      );
    }
    captureResumeRef.current = captureResume;
    // 换集/换画质都会重建播放器：节流窗口按播放器实例重置，
    // 新的一集因此能立刻记下第一笔。
    historyReportedAtRef.current = null;

    // 初始化外部媒体会话时同步 UI，后续状态由媒体事件接管。
    // oxlint-disable-next-line react/set-state-in-effect
    setLoading(true);
    setWaiting(false);
    setKeyboardSeeking(false);
    setPlaybackError(null);
    setRecoverableError(null);
    setPaused(true);
    userPausedRef.current = false;
    playbackClock.set(0);
    setDuration(sourceDuration);
    // 本轮播放器会话向 waiting 自动恢复登记：同 key 续用预算，换 key 重置；
    // 上一会话挂起的计时在模块内随之作废。
    waitingRecovery.beginSession(videoKey);

    /** 当前分集的总时长：后端算出的值优先，缺失时退回媒体元数据。 */
    function totalDuration() {
      const fromInfo = sourceDuration;
      if (fromInfo > 0) return fromInfo;
      return Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
    }
    /**
     * 末片闸门：本会话的最后一个分片进缓冲后，才登记取流地址放行下一集预热。
     *
     * 判据是媒体元素 `buffered` 的末端触到时长（MSE 下为视频与音频两条轨缓冲的
     * 交集，因此两条轨的末片都就位才算数），见 `isVideoTailBuffered`。
     *
     * 身份取本轮 effect 闭包里的 `playUrl`（effect 的依赖之一）：它按会话生成，
     * 换集/换画质/重试都会换一份并重建播放器，旧会话的登记不会落到新会话身上。
     */
    let tailBuffered = false;
    function syncTailBuffered() {
      if (cancelled || tailBuffered) return;
      if (!isVideoTailBuffered(media.buffered, totalDuration())) return;
      tailBuffered = true;
      setTailBufferedUrl(sessionUrl);
    }
    /** 本轮的条目可补齐元数据，换集后仍保留给旧实例的最后一次 flush。 */
    function reportProgress(position: number, force: boolean) {
      const entry = historySession.entry;
      if (!entry || !positionReady) return;
      reportVideoProgress(entry, position, totalDuration(), force);
    }

    function syncTime() {
      if (cancelled) return;
      const actual = Number.isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0;
      playbackClock.set(actual);
      ensureDanmakuSegments(actual * 1_000);
      reportProgress(actual, false);
      syncTailBuffered();
    }
    function syncDuration() {
      if (cancelled) return;
      // 后端从 sidx 时间轴累加出的时长比媒体元数据更早可用也更精确；
      // 只有它缺失时才退回 `media.duration`。
      const fromInfo = sourceDuration;
      if (fromInfo > 0) return;
      if (Number.isFinite(media.duration) && media.duration > 0) setDuration(media.duration);
    }
    function onPlay() {
      if (cancelled) return;
      // 原生播放按钮不经 `togglePlayback`：任何真实起播都结束上一次的暂停意图，
      // 否则 Space/双击暂停后用按钮恢复，播完时连播与循环仍被当作用户暂停拦下。
      userPausedRef.current = false;
      endedSequence += 1;
      setPaused(false);
      if (media.readyState >= 2) {
        setWaiting(false);
        setLoading(false);
        waitingRecovery.notifyResumed(media.readyState);
      } else if (!media.ended) {
        setWaiting(true);
        setLoading(true);
        waitingRecovery.notifyWaiting();
      }
    }
    function onPause() {
      if (cancelled) return;
      setPaused(true);
      // 暂停时后台仍会按缓冲目标续取：末片可能在这之后才落进缓冲。
      syncTailBuffered();
      // 暂停是「可能马上要走」的最强信号：立刻落盘，不等节流窗口。
      reportProgress(Number.isFinite(media.currentTime) ? media.currentTime : 0, true);
      // 用户暂停不该被自动恢复拉起：waiting 判定计时随之作废。
      waitingRecovery.notifyPaused();
    }
    function syncAspectRatio() {
      if (cancelled) return;
      const measured = videoAspectRatio(media);
      setFrameSize((current) => {
        // 承接上一集时，在新集量出画幅前保留原布局与全屏方向锁。
        const previous =
          current && (current.key === videoKey || continuingEpisode) ? current.ratio : null;
        const ratio = retainMeasuredAspectRatio(previous, measured);
        if (current?.key === videoKey && current.ratio === ratio) return current;
        return { key: videoKey, ratio };
      });
    }
    function onReady() {
      if (cancelled) return;
      // 加载态时间轴不可操作；元数据就绪后一次性应用待续播位置。
      if (pendingInitialResume) {
        const initialResume = pendingInitialResume;
        pendingInitialResume = null;
        // DASH 已从目标分片开始调度，不能再 seek，否则会取消在途分片并重取 init。
        if (playKind !== "dash") {
          initialSeekPending = Math.abs(media.currentTime - initialResume.position) > 0.001;
          media.currentTime = initialResume.position;
        }
        playbackClock.set(initialResume.position);
        // 用户在加载期间按过暂停就保持暂停，不被自动续播重新拉起。
        if (initialResume.playing && !userPausedRef.current) {
          void media.play().catch(() => {
            // 自动续播被策略拦截时留在暂停态，用户点一下即可。
          });
        }
      }
      establishPosition();
      syncTime();
      syncDuration();
      syncAspectRatio();
      if (media.readyState >= 2) {
        setLoading(false);
        setWaiting(false);
        waitingRecovery.notifyResumed(media.readyState);
      } else if (!media.paused && !media.ended) {
        setLoading(true);
        setWaiting(true);
        waitingRecovery.notifyWaiting();
      }
      releaseCurrentStartup();
    }
    function onPlaying() {
      // 连续跳转时，上一跳排队的完成事件可能在新一跳开始后才送达。
      if (cancelled || media.seeking) return;
      establishPosition();
      releaseCurrentStartup();
      setWaiting(false);
      setKeyboardSeeking(false);
      setLoading(false);
      // 这一轮会话真的出画了：此前记录的引擎可恢复错误已经过期。`cancelled`
      // 已在上面挡住旧会话的迟到事件，因此这里只可能清掉本轮自己的提示。
      setRecoverableError(null);
      // 缓冲恢复的权威信号：waiting 判定计时必须在这里解除。play 事件只在
      // 暂停→播放转换时触发，覆盖不了卡顿恢复；漏掉 playing 会让正常播放
      // 中的视频被看门狗误重建、耗尽预算后弹出错误面板。
      waitingRecovery.notifyResumed(media.readyState);
    }
    function onWaiting() {
      if (cancelled) return;
      // 非 seek 的卡顿照常唤醒控制栏，不沿用上次按键的意图。
      if (!media.seeking) setKeyboardSeeking(false);
      if (!media.ended) setWaiting(true);
      // 自动恢复回调本身不读取 ref；在真实媒体事件里保存最后可续播位置。
      if (!media.ended && !media.paused) {
        captureResume();
        waitingRecovery.notifyWaiting();
      }
    }
    function onSeeked() {
      if (cancelled) return;
      initialSeekPending = false;
      establishPosition();
      setKeyboardSeeking(false);
      if (media.readyState >= 2) {
        setLoading(false);
        setWaiting(false);
        waitingRecovery.notifyResumed(media.readyState);
      } else if (!media.paused && !media.ended) {
        setWaiting(true);
        waitingRecovery.notifyWaiting();
      }
      // 跳到片尾附近时，末片可能这一跳就已进缓冲。
      syncTailBuffered();
      releaseCurrentStartup();
    }
    function syncAudio() {
      if (cancelled) return;
      const nextVolume = Math.round(media.volume * 100);
      const nextMuted = media.muted || nextVolume === 0;
      volumeRef.current = nextVolume;
      mutedRef.current = nextMuted;
      if (nextVolume > 0) previousVolumeRef.current = nextVolume;
      setVolume(nextVolume);
      setMuted(nextMuted);
    }
    function onEnded() {
      if (cancelled) return;
      if (endedTimer !== null) clearTimeout(endedTimer);
      const sequence = ++endedSequence;
      setPaused(true);
      setWaiting(false);
      setLoading(false);
      waitingRecovery.notifyEnded();
      // 播完记满进度：历史卡的进度条画到底，续播判定据此认定「已看完」并从头播。
      const total = totalDuration();
      reportProgress(total > 0 ? total : media.currentTime, true);
      // 偏好可能在播放期间被改，读 store 快照而不是播放器挂载时的闭包值。
      const state = usePlaylistStore.getState();
      // 选集（分 P/合集/分集）的下一集优先于来源列表的邻项，见 videoEndedTargets。
      const targets = videoEndedTargets(
        selectionNextItemRef.current,
        state.getNextAutoPlayItem(),
        state.kind,
      );
      const action = videoEndedAction({
        loopPlayback: state.loopPlayback,
        autoPlayNext: state.autoPlayNext,
        autoPlayRelated: state.autoPlayRelated,
        hasEpisode: targets.episode !== null,
        hasListItem: targets.list !== null,
        // PGC 剧集没有相关视频列表，也没有可定位的 bvid。
        relatedAvailable: !epId && Boolean(bvid),
      });
      if (action === "loop") {
        // 等 dash.js 本轮结束处理里的 pause 完成，再从头播放。
        endedTimer = setTimeout(() => {
          if (
            cancelled ||
            sequence !== endedSequence ||
            !playerRef.current?.ended ||
            userPausedRef.current ||
            !usePlaylistStore.getState().loopPlayback
          )
            return;
          media.currentTime = 0;
          void media.play().catch(() => {
            // 自动重播被浏览器策略拦下时留在暂停态，用户点一下即可。
          });
        }, 0);
        return;
      }
      if (action === "stop") return;
      const entryKey = episodeNavigationRef.current.entryKey;
      const canContinueEpisode = () =>
        playKind === "dash" &&
        !playerSettingsRef.current.audioOnly &&
        useSettingsStore.getState().videoNextEpisodePreload;
      /**
       * 跳转前重读一遍状态：等待期间用户可能自己换了片、按了暂停，或关掉了
       * 正在生效的那个连播开关。`action` 已经定下这一轮走哪条路，这里只校验
       * 它对应开关的现值。
       */
      const stillWanted = () => {
        const current = usePlaylistStore.getState();
        if (
          cancelled ||
          sequence !== endedSequence ||
          (window.history.state?.key ?? "default") !== entryKey ||
          !playerRef.current?.ended ||
          userPausedRef.current ||
          current.loopPlayback
        )
          return false;
        return action === "next" ? current.autoPlayNext : current.autoPlayRelated;
      };
      // 即时切集也等 dash.js 处理完本次 ended，避免重入引擎的收尾流程。
      let delay = 1_000;
      if (action === "related") delay = RELATED_AUTOPLAY_DELAY_MS;
      if (action === "next" && canContinueEpisode()) delay = 0;
      endedTimer = setTimeout(() => {
        if (action === "related") {
          playRelatedItem(stillWanted);
          return;
        }
        if (!stillWanted()) return;
        // 等待窗口里选集可能才就位（详情/分集表晚于播放器），重取一次目标；
        // 列表下一条也让位给此时才出现、且自动切集开着的下一集。
        const current = usePlaylistStore.getState();
        const latest = videoEndedTargets(
          selectionNextItemRef.current,
          current.getNextAutoPlayItem(),
          current.kind,
        );
        const target =
          action === "next"
            ? latest.episode
            : ((current.autoPlayNext ? latest.episode : null) ?? latest.list);
        if (!target) return;
        const sameWork = target === latest.episode;
        const replace = shouldReplacePlaylistHistory(
          target === latest.episode ? "selection" : current.kind,
        );
        if (sameWork && canContinueEpisode()) {
          const { startupEntryKey, season, seasonUpdatedAt } = episodeNavigationRef.current;
          // 同季分集已在当前响应中，侧栏和历史直接复用这份数据。
          if (season && target.epId && season.episodes.some((item) => item.ep_id === target.epId)) {
            const key = ["video_season", "", target.epId];
            if ((queryClient.getQueryState(key)?.dataUpdatedAt ?? 0) < seasonUpdatedAt) {
              queryClient.setQueryData(key, season, { updatedAt: seasonUpdatedAt });
            }
          }
          goToPlaylistItem(target, replace, {
            videoEpisodeTransition: { ownerId: playbackOwnerId, startupEntryKey },
          });
        } else {
          goToPlaylistItem(target, replace);
        }
      }, delay);
    }

    media.volume = volumeRef.current / 100;
    media.muted = mutedRef.current;
    // loadeddata 在自动播放被拦截或用户暂停时也会到达，不必等 playing 才开放侧栏。
    const onLoadedData = () => {
      if (cancelled) return;
      establishPosition();
      releaseCurrentStartup();
      setLoading(false);
      setWaiting(false);
      waitingRecovery.notifyResumed(media.readyState);
    };
    media.addEventListener("loadeddata", onLoadedData);
    media.addEventListener("timeupdate", syncTime);
    media.addEventListener("durationchange", syncDuration);
    media.addEventListener("loadedmetadata", onReady);
    media.addEventListener("canplay", onReady);
    media.addEventListener("resize", syncAspectRatio);
    media.addEventListener("play", onPlay);
    media.addEventListener("playing", onPlaying);
    media.addEventListener("pause", onPause);
    media.addEventListener("waiting", onWaiting);
    media.addEventListener("seeked", onSeeked);
    media.addEventListener("volumechange", syncAudio);
    // 下载进度事件：MSE 每次 appendBuffer 之后都会派发，是「末片刚进缓冲」
    // 最早可见的信号；暂停中的后台缓冲也只有它不依赖播放推进。
    media.addEventListener("progress", syncTailBuffered);

    void loadVideoJsModules(playKind)
      .then((modules) => {
        if (cancelled) return;
        // 必须在设置 DASH source 之前交付起播位置，避免先调度 0 秒分片。
        // 同集的画质/恢复快照优先；别的分集快照不能污染本集历史续播。
        // 快照不在 source 创建前消费；MPD/初始化失败后的下一次重试仍需它。
        const resume = resumeSnapshotFor(resumeAtRef.current, videoKey);
        const historyResumeAt = historyResumeAtRef.current;
        pendingInitialResume = resume
          ? { position: resume.position, playing: resume.playing }
          : historyResumeAt > 0
            ? { position: historyResumeAt, playing: false }
            : null;
        initialResumePosition = pendingInitialResume?.position ?? 0;
        if (pendingInitialResume) playbackClock.set(pendingInitialResume.position);
        const player = createVideoJsPlayer(modules, {
          video: media,
          url: playUrl,
          kind: playKind,
          isLive: false,
          startTime: playKind === "dash" ? pendingInitialResume?.position : undefined,
        });
        playerRef.current = player;
        player.on("ended", onEnded);
        player.on("error", (cause) => {
          if (cancelled) return;
          // dash.js 的分片/sidx 下载与时间同步错误在重试预算耗尽后仍会上报，但它
          // 会继续调度甚至换档：把这类事件升级成失败卡，就会出现「画面还在播、
          // 却弹出无法播放」。这类事件单独记一条提示，等真实的 `playing` 恢复后
          // 再清掉；这里刻意不动 waiting 恢复链 —— 正在等待缓冲的会话仍可能靠它
          // 换一轮代理。
          if (videoJsPlaybackErrorSeverity(cause) === "recoverable") {
            setRecoverableError(videoJsRecoverableErrorMessage(cause));
            if (!media.paused && !media.ended && media.readyState < 2) {
              setLoading(true);
              setWaiting(true);
              waitingRecovery.notifyWaiting();
            }
            return;
          }
          setPlaybackError(videoJsPlayerErrorMessage(cause, "视频播放失败"));
          setLoading(false);
          setWaiting(false);
          waitingRecovery.notifyError();
        });
        // 进页自动起播，与直播同源：策略拒绝时仅降级为静音，等用户手动恢复声音。
        // 快照的播放意图由 onReady 恢复；普通进页继续走统一自动播放策略。
        if (!resume) {
          const onAutoplayMuted = () => {
            mutedRef.current = true;
            setMuted(true);
          };
          requestPlayerAutoplay(
            player,
            media,
            () => !cancelled && playerRef.current === player && !userPausedRef.current,
            onAutoplayMuted,
          );
        }
      })
      .catch((cause) => {
        if (cancelled) return;
        setPlaybackError(videoJsPlayerErrorMessage(cause, "无法初始化视频播放器"));
        setLoading(false);
      });

    return () => {
      // keepPreviousData 期间仍能播放/seek/暂停。同内容交接以销毁前的最新现场
      // 为准，不能退回点击切画质/重试时的旧位置与旧播放意图。
      // 这里必须忽略全局内容键：换视频时 layout 已经把 key 指向新内容，
      // 但本轮的位置仍要记下（见 `captureResume`）。
      captureResume({ force: true });
      if (captureResumeRef.current === captureResume) captureResumeRef.current = null;
      // 销毁前记下最后一次进度，使用本轮的历史身份，即使路由已切到下一集。
      reportProgress(Number.isFinite(media.currentTime) ? media.currentTime : 0, true);
      cancelled = true;
      if (endedTimer !== null) clearTimeout(endedTimer);
      // 播放器会话拆除：waiting 自动恢复的判定计时随之作废（新会话另行登记）。
      waitingRecovery.endSession();
      if (activeMediaSourceRef.current?.url === sessionUrl) activeMediaSourceRef.current = null;
      media.removeEventListener("loadeddata", onLoadedData);
      media.removeEventListener("timeupdate", syncTime);
      media.removeEventListener("durationchange", syncDuration);
      media.removeEventListener("loadedmetadata", onReady);
      media.removeEventListener("canplay", onReady);
      media.removeEventListener("resize", syncAspectRatio);
      media.removeEventListener("play", onPlay);
      media.removeEventListener("playing", onPlaying);
      media.removeEventListener("pause", onPause);
      media.removeEventListener("waiting", onWaiting);
      media.removeEventListener("seeked", onSeeked);
      media.removeEventListener("volumechange", syncAudio);
      media.removeEventListener("progress", syncTailBuffered);
      const player = playerRef.current;
      playerRef.current = null;
      try {
        player?.pause();
        player?.destroy();
      } catch {
        // 协议插件可能已经释放了它的 MediaSource。
      }
    };
  }, [
    bvid,
    cid,
    continuingEpisode,
    epId,
    ensureDanmakuSegments,
    releaseStartup,
    goToPlaylistItem,
    historySession,
    playbackClock,
    playbackOwnerId,
    playUrl,
    playKind,
    playRelatedItem,
    queryClient,
    reportVideoProgress,
    resumePending,
    videoKey,
    waitingRecovery,
  ]);

  const togglePlayback = useCallback(() => {
    const player = playerRef.current;
    const media = videoRef.current;
    if (!player || !media) return;
    if (media.paused) {
      userPausedRef.current = false;
      void Promise.resolve(player.play()).catch((cause) => {
        if (isInterruptedPlayRequest(cause)) return;
        setPlaybackError(videoJsPlayerErrorMessage(cause, "播放失败"));
      });
    } else {
      userPausedRef.current = true;
      player.pause();
    }
  }, []);

  const previewPlayerVolume = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(100, next));
    volumeRef.current = clamped;
    mutedRef.current = clamped === 0;
    const media = videoRef.current;
    if (media) applyWebPlayerAudio(media, clamped, clamped === 0);
  }, []);

  const commitPlayerVolume = useCallback((next: number, nextMuted: boolean) => {
    const clamped = Math.max(0, Math.min(100, next));
    const silent = nextMuted || clamped === 0;
    volumeRef.current = clamped;
    mutedRef.current = silent;
    if (clamped > 0) previousVolumeRef.current = clamped;
    const media = videoRef.current;
    if (media) applyWebPlayerAudio(media, clamped, silent);
    setVolume(clamped);
    setMuted(silent);
  }, []);

  const setPlayerVolume = useCallback(
    (next: number) => {
      if (nativePlayerControlsActive && androidPlayerControls.setMediaVolume(next)) {
        commitPlayerVolume(100, false);
        return;
      }
      commitPlayerVolume(next, next === 0);
    },
    [androidPlayerControls, commitPlayerVolume, nativePlayerControlsActive],
  );

  // 音量记忆：状态每变一档就落盘。同一个值不会触发重渲染，因此一次拖动最多
  // 写它经过的档位数，不需要额外节流。
  useEffect(() => {
    if (nativePlayerControlsActive) return;
    rememberPlayerVolume(volume, muted);
  }, [muted, nativePlayerControlsActive, volume]);

  // 选中的字幕轨 → 后端代拉 JSON → 转 VTT blob；换语言时回收旧 blob。
  const subtitleUrl = mediaReady
    ? subtitles.find((item) => item.lan === subtitleLan)?.url
    : undefined;
  useEffect(() => {
    // Blob 的寿命属于本次外部请求；切轨时清空，清理时释放，updater 保持纯函数。
    // oxlint-disable-next-line react/set-state-in-effect
    setSubtitleVttUrl(null);
    if (!subtitleUrl) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    videoGetSubtitle(subtitleUrl)
      .then((raw) => {
        if (cancelled) return;
        const vtt = subtitleJsonToVtt(raw);
        if (!vtt) return;
        objectUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
        setSubtitleVttUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [subtitleUrl]);

  // 把 VTT 挂到媒体元素（<track> 原生渲染）；换源重建媒体元素后重挂。
  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    for (const track of media.querySelectorAll('track[kind="subtitles"]')) track.remove();
    if (!mediaReady || !subtitleVttUrl) return;
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.srclang = subtitleLan ?? "zh";
    track.label = subtitles.find((item) => item.lan === subtitleLan)?.lan_doc ?? "字幕";
    track.src = subtitleVttUrl;
    media.appendChild(track);
    track.track.mode = "showing";
  }, [mediaReady, subtitleLan, subtitleVttUrl, playUrl, subtitles]);

  // 章节轨让现有 TimeSlider 自动分段并展示预览标题，不另做一套 seek/进度计算。
  // blob 与轨道同属本次 effect：切 P/换集立即清旧轨，换画质/仅音频后重新挂载。
  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    for (const track of media.querySelectorAll('track[kind="chapters"]')) track.remove();
    if (!mediaReady || !playUrl) return;
    const vtt = chaptersToVtt(chapters);
    if (!vtt) return;
    const objectUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    const track = document.createElement("track");
    track.kind = "chapters";
    track.label = "章节";
    track.default = true;
    track.src = objectUrl;
    media.appendChild(track);
    // disabled 轨不会加载 cues；hidden 只供进度条读取，不覆盖字幕显示。
    track.track.mode = "hidden";
    return () => {
      track.remove();
      URL.revokeObjectURL(objectUrl);
    };
  }, [chapters, mediaReady, playUrl]);

  // 把缩略图（storyboard）VTT 挂到媒体元素（供 Video.js TimeSlider 缩略图预览使用）。
  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    for (const track of media.querySelectorAll('track[data-track-kind="thumbnails"]')) {
      track.remove();
    }
    if (!mediaReady || !storyboardVttUrl) return;
    const track = document.createElement("track");
    track.kind = "metadata";
    track.label = "thumbnails";
    track.default = true;
    track.setAttribute("data-track-kind", "thumbnails");
    track.src = storyboardVttUrl;
    media.appendChild(track);
    track.track.mode = "hidden";
  }, [mediaReady, storyboardVttUrl, playUrl]);

  // 语音字幕（本地 ASR）：与直播间、IPTV 共用同一条管线。点播的媒体元素跨会话
  // 复用，mediaKey 保持固定；sessionKey 用稿件身份 + 取流地址区分真实换代。
  // 换集、换画质与切「仅音频」都会重建取流并清空识别状态；被撤销的自动恢复
  // 沿用同一个地址，不会让下一段字幕从上一段语句中间续写。
  const asr = useAsrCaptions({
    videoRef,
    mediaKey: 0,
    sessionKey: `vod:${videoKey}:${playUrl ?? "idle"}`,
    featureEnabled: asrEnabled,
    startupReady: mediaReady,
    settingPending: asrPending,
    mediaAvailable: mediaReady && Boolean(playUrl) && !loading && !switchingItem && !playbackError,
    chunkSeconds: asrWindowSeconds,
    translationEnabled: asrTranslationEnabled,
    translationFrom: asrTranslationFrom,
    translationTo: asrTranslationTo,
  });

  /** 横向 seek 的目标时间预览。逐帧写 DOM，不走 React 状态：弹幕层与画面都在动。 */
  const showSeekPreview = useCallback((target: number, total: number, delta: number) => {
    const root = seekPreviewRef.current;
    if (!root) return;
    root.dataset.visible = "true";
    if (seekPreviewTimeRef.current) {
      seekPreviewTimeRef.current.textContent = `${formatVideoDuration(target)} / ${formatVideoDuration(total)}`;
    }
    if (seekPreviewDeltaRef.current) {
      const seconds = Math.round(delta);
      seekPreviewDeltaRef.current.textContent = `${seconds >= 0 ? "+" : "-"}${Math.abs(seconds)} 秒`;
    }
  }, []);

  const hideSeekPreview = useCallback(() => {
    const root = seekPreviewRef.current;
    if (root) root.dataset.visible = "false";
  }, []);

  /** 认领手势时封锁点按识别器，并在抬手时续期（延迟回调那时才到）。 */
  const suppressSurfaceTaps = useCallback(() => {
    suppressTapUntilRef.current = Date.now() + SURFACE_TAP_SUPPRESSION_MS;
  }, []);

  const engageSpeedHold = useCallback(() => {
    // 长按已经认领这次按压：此后的位移只用来取消倍速，不再转成 seek。
    const press = surfacePressRef.current;
    if (press) press.seek = false;
    const media = videoRef.current;
    // DASH 的 media.duration 可能为 Infinity，使用已有的真实分片时长。
    if (!media || !playbackRate || duration <= 0 || loading || playbackError) return;
    speedHoldRef.current = true;
    speedHoldTriggeredAtRef.current = Date.now();
    suppressSurfaceTaps();
    speedHoldRestoreRateRef.current = playbackRate.playbackRate;
    playbackRate.setPlaybackRate(LONG_PRESS_SPEED_RATE);
    setSpeedHoldActive(true);
  }, [duration, loading, playbackError, playbackRate, suppressSurfaceTaps]);

  const releaseSpeedHold = useCallback(() => {
    if (speedHoldTimerRef.current !== null) {
      window.clearTimeout(speedHoldTimerRef.current);
      speedHoldTimerRef.current = null;
    }
    if (!speedHoldRef.current) return;
    speedHoldRef.current = false;
    playbackRate?.setPlaybackRate(speedHoldRestoreRateRef.current);
    setSpeedHoldActive(false);
  }, [playbackRate]);

  const cancelPendingSurfaceActions = useCallback(() => {
    suppressSurfaceTaps();
    surfacePressRef.current = null;
    hideSeekPreview();
    releaseSpeedHold();
  }, [hideSeekPreview, releaseSpeedHold, suppressSurfaceTaps]);

  const edgeGesture = usePlayerEdgeGesture({
    enabled: mobileClient && !fullscreenLocked && !loading && !playbackError,
    volume,
    muted,
    onPreviewVolume: previewPlayerVolume,
    onCommitVolume: commitPlayerVolume,
    native: nativePlayerControlsActive ? androidPlayerControls : null,
    nativeState: androidPlayerControls.state,
    isIgnoredTarget: isPlayerControlTarget,
    onAdjustStart: cancelPendingSurfaceActions,
    sessionKey: videoKey,
  });
  const {
    cancel: edgeGestureCancel,
    start: edgeGestureStart,
    move: edgeGestureMove,
    end: edgeGestureEnd,
    brightnessShadeRef: edgeGestureBrightnessShadeRef,
    feedback: edgeGestureFeedback,
  } = edgeGesture;

  const cancelSurfacePress = useCallback(() => {
    edgeGestureCancel();
    if (surfacePressRef.current) suppressSurfaceTaps();
    surfacePressRef.current = null;
    hideSeekPreview();
    releaseSpeedHold();
  }, [edgeGestureCancel, hideSeekPreview, releaseSpeedHold, suppressSurfaceTaps]);

  /**
   * 长按倍速会改写播放倍数，`useVideoJsPlaybackRate()` 随之返回新对象，
   * `releaseSpeedHold` -> `cancelSurfacePress` 的 identity 因此逐层失效。
   * 下面的窗口监听若直接依赖这个回调，engage 之后的那次渲染就会重挂 effect，
   * cleanup 中的取消把刚提上去的倍速立即还原（实测按住 600ms 升到 3x、660ms 掉回 1x，
   * 期间没有任何用户事件）。用 ref 转发最新实现，让监听只随会话（cid/audioOnly）重挂。
   */
  const cancelSurfacePressRef = useRef(cancelSurfacePress);
  useEffect(() => {
    cancelSurfacePressRef.current = cancelSurfacePress;
  }, [cancelSurfacePress]);

  useEffect(() => {
    const cancel = () => cancelSurfacePressRef.current();
    const cancelMultiTouch = (event: PointerEvent) => {
      if (!event.isPrimary) cancel();
    };
    window.addEventListener("pointerdown", cancelMultiTouch, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    window.visualViewport?.addEventListener("resize", cancel);
    return () => {
      cancel();
      window.removeEventListener("pointerdown", cancelMultiTouch, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
      window.visualViewport?.removeEventListener("resize", cancel);
    };
  }, [cid, audioOnly]);

  const handleSurfacePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0 || isPlayerControlTarget(event.target)) return;
      if (fullscreenLocked) {
        event.preventDefault();
        revealControls();
        return;
      }
      // 评论抽屉里选中文字后回到画面：选区还挂在已经脱离文档的节点上，系统会把
      // 下一次长按读成「拖拽已有选区」，长按倍速因此永不触发。与 B 站短视频页
      // 共用同一个清理函数（见 `@/shared/selection`）。
      clearStaleSelection();
      // 这里刻意不清除封锁：它按时刻过期，否则一次滑动之后紧跟的轻点会与滑动
      // 那一下凑成双击。
      edgeGestureStart(event);
      const media = videoRef.current;
      const touchLike = isTouchLikePointer(event.pointerType);
      // seek 基准取媒体元素的实时位置（`currentTime` state 有节流），时长用后端
      // 算出的分集长度：DASH 的 `media.duration` 可能是 Infinity。
      const startTime = media?.currentTime ?? 0;
      surfacePressRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        mode: "pending",
        seek:
          touchLike &&
          media !== null &&
          Number.isFinite(duration) &&
          duration > 0 &&
          !loading &&
          !playbackError,
        moved: false,
        width: event.currentTarget.clientWidth,
        startTime,
        duration,
        seekTarget: startTime,
      };
      if (speedHoldTimerRef.current !== null) {
        window.clearTimeout(speedHoldTimerRef.current);
      }
      speedHoldTimerRef.current = window.setTimeout(() => {
        speedHoldTimerRef.current = null;
        engageSpeedHold();
      }, LONG_PRESS_TRIGGER_MS);
    },
    [
      duration,
      edgeGestureStart,
      engageSpeedHold,
      fullscreenLocked,
      loading,
      playbackError,
      revealControls,
    ],
  );

  const handleSurfacePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      // 已确认为纵向的亮度/音量独占这次触摸（它在 onAdjustStart 时就作废了点按）。
      if (edgeGestureMove(event)) return;
      const press = surfacePressRef.current;
      if (!press || press.pointerId !== event.pointerId) return;
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;

      if (press.mode === "pending") {
        const intent = videoSeekGestureIntent(dx, dy, press.seek);
        if (intent === "pending") return;
        // 方向一旦明确，无论谁接手都当场作废点按与长按：识别器的单击回调要等满
        // 双击窗口才触发，那时按压状态已清理，只有这个封锁还能否决它。
        press.moved = true;
        releaseSpeedHold();
        suppressSurfaceTaps();
        if (intent === "reject") return;
        press.mode = "seek";
        // 确认后才捕获指针：短促接触必须保持原始目标，弹幕层要靠它完成命中测试。
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      if (press.mode === "seek") {
        press.seekTarget = videoSeekGestureTarget(press.startTime, dx, press.width, press.duration);
        showSeekPreview(press.seekTarget, press.duration, press.seekTarget - press.startTime);
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [edgeGestureMove, releaseSpeedHold, showSeekPreview, suppressSurfaceTaps],
  );

  const handleSurfacePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const press = surfacePressRef.current;
      const owned = press?.pointerId === event.pointerId ? press.mode : "pending";
      // 已被本页手势认领的按压先收尾。只有仍未定归属的按压才交还给认领了
      // pointerup 的子级浮层（弹幕层在 document 捕获阶段命中测试）。
      if (owned === "pending") {
        if (event.defaultPrevented) {
          cancelPendingSurfaceActions();
          edgeGestureCancel();
          return;
        }
        // 已生效的亮度/音量把这次触摸整个吃掉。
        if (edgeGestureEnd(event)) return;
        if (fullscreenLocked) {
          revealControls();
          return;
        }
      }
      if (!press || press.pointerId !== event.pointerId) return;
      surfacePressRef.current = null;
      releaseSpeedHold();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      // 识别器的延迟回调从抬手起算，因此封锁窗口也要从这一刻续期。
      if (press.moved) suppressSurfaceTaps();

      if (press.mode === "seek") {
        event.preventDefault();
        event.stopPropagation();
        hideSeekPreview();
        // 整个拖动只提交一次，走播放页原有的统一 seek 入口。
        seekTo(press.seekTarget);
        revealControls();
      }
    },
    [
      cancelPendingSurfaceActions,
      edgeGestureCancel,
      edgeGestureEnd,
      fullscreenLocked,
      hideSeekPreview,
      releaseSpeedHold,
      revealControls,
      seekTo,
      suppressSurfaceTaps,
    ],
  );

  const toggleMute = useCallback(() => {
    if (nativePlayerControlsActive && mutedRef.current) {
      commitPlayerVolume(100, false);
      if (playerControlVolume > 0) return;
    }
    if (nativePlayerControlsActive && androidPlayerControls.toggleMediaMute()) return;
    const media = videoRef.current;
    if (mutedRef.current || volumeRef.current === 0) {
      const restored = previousVolumeRef.current || DEFAULT_PLAYER_VOLUME;
      volumeRef.current = restored;
      mutedRef.current = false;
      setVolume(restored);
      setMuted(false);
      if (media) {
        media.volume = restored / 100;
        media.muted = false;
      }
      return;
    }
    previousVolumeRef.current = volumeRef.current;
    mutedRef.current = true;
    setMuted(true);
    if (media) media.muted = true;
  }, [androidPlayerControls, commitPlayerVolume, nativePlayerControlsActive, playerControlVolume]);

  const togglePlayerFullscreen = useCallback(() => {
    if (fullscreen.fullscreen) {
      void fullscreenExit();
      return;
    }
    void fullscreenToggle();
  }, [fullscreenExit, fullscreen.fullscreen, fullscreenToggle]);

  const handleStagePointerActivity = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      setKeyboardSeeking(false);
      if (isPlayerControlTarget(event.target)) {
        holdControlsVisible();
        return;
      }
      // 桌面/鼠标保持「指针划过就显示」。移动端触摸整个交给点按识别器，与直播页一致：
      // 只有判定成立的单击才改变 chrome 可见性。这里若顺手唤出，按下时 chrome 就已可见，
      // 约 200ms 后（满双击窗口）才跑的单击回调会按「已可见」把它收掉，HUD 于是闪一下即灭。
      if (mobileClient && isTouchLikePointer(event.pointerType)) return;
      revealControls();
    },
    [holdControlsVisible, mobileClient, revealControls],
  );

  /**
   * 鼠标离开播放器区域：HUD 与控制条立即收起，不等空闲倒计时。
   *
   * 触摸抬手同样派发 pointerleave，但移动端一律忽略，交给点按识别器决定可见性：
   * 在这里排隐藏会先撞上 `scheduleControlsHide` 的 `keepVisible` 守卫——暂停、缓冲、
   * 失败时它把 chrome 置为可见，紧随其后的单击回调便只会收起，暂停态永远点不出 HUD。
   * chrome 的隐藏倒计时由 `revealControls` 自己续期，不依赖这条退出路径。
   */
  const handleStagePointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (mobileClient && isTouchLikePointer(event.pointerType)) return;
      if (event.pointerType !== "mouse") {
        scheduleControlsHide();
        return;
      }
      dismissControls();
    },
    [dismissControls, mobileClient, scheduleControlsHide],
  );

  useEffect(() => {
    revealControls();
  }, [fullscreen.fullscreen, revealControls]);

  /**
   * 画面点按：识别器与单双击判定窗口来自 Video.js 官方钩子，动作仍是本页的
   * `togglePlayback`（唯一记下用户暂停意图的入口，起播时由 `play` 事件清除）与 `togglePlayerFullscreen`
   * （Android 页内层 / 桌面原生窗口两路径由 fullscreen 钩子适配）。
   *
   * 语义按指针类型分叉，与直播页一致：
   * - 移动端触摸：单击切换 HUD（隐藏时唤出、已可见时收起），双击播放/暂停。
   *   收起走 `toggleControls` 里越过 `keepVisible` 的那条路径，否则暂停态点不掉。
   * - 桌面鼠标：沿用点画面暂停、双击全屏，不受移动端手势改动影响。
   *
   * 一个 target 上只能有一个识别器实例，因此不能按 `pointer` 分别注册两套，
   * 只能在回调里读 `pointerType` 分流。
   *
   * 长按倍速与滑动的抑制走 `suppressTapUntilRef`：识别器是挂在舞台上的原生监听，
   * 早于 React 委托的事件，`defaultPrevented` 在这里不可靠，而该封锁在 pointermove
   * 锁定方向或长按触发的当场就已置位、抬手时续期。它同时充当识别器缺少的位移阈值
   * （底层只看按压时长与交互目标，不看走了多远）。
   */
  usePlayerStageTapGestures({
    target: stageRef,
    onTap: (event) => {
      // 锁定态点按只唤回解锁按钮，不参与切换：此时唯一可见的是解锁按钮，
      // 把它收起会让人无从解锁。
      if (fullscreenLocked) {
        revealControls();
        return;
      }
      if (isTouchLikePointer(event.pointerType)) {
        toggleControls();
        return;
      }
      togglePlayback();
    },
    onDoubleTap: fullscreenLocked
      ? undefined
      : (event) => {
          if (isTouchLikePointer(event.pointerType)) {
            togglePlayback();
            revealControls();
            return;
          }
          togglePlayerFullscreen();
        },
    // 锁定态要放行以便点按唤出解锁按钮，其余抑制照旧。
    shouldIgnore: (event) =>
      isPlayerControlTarget(event.target) ||
      (!fullscreenLocked && Date.now() < suppressTapUntilRef.current),
  });

  // 原生 Hotkey 在舞台上先于 React 冒泡处理按键，必须在捕获阶段记录意图。
  // 不拦截事件：跳转仍归 Video.js；控件内方向键和组合修饰键不属于画面跳转。
  const handleStageKeyDownCapture = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      setKeyboardSeeking(
        !mobileClient &&
          !fullscreenLocked &&
          !event.defaultPrevented &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !isPlayerControlTarget(event.target) &&
          (event.key === "ArrowLeft" || event.key === "ArrowRight"),
      );
    },
    [fullscreenLocked, mobileClient],
  );

  const handleStageKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.defaultPrevented) return;
      if (fullscreenLocked) {
        if (!lockRef.current?.contains(event.target as Node)) {
          event.preventDefault();
          revealControls();
          lockRef.current?.querySelector("button")?.focus();
        }
        return;
      }
      if (isPlayerControlTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === " " || key === "k") {
        event.preventDefault();
        togglePlayback();
      } else if (key === "escape" && webFullscreen && !fullscreen.fullscreen) {
        // 元素全屏时 Escape 由浏览器自己收（退出全屏）；这里只收应用内窗口全屏。
        event.preventDefault();
        setWebFullscreen(false);
      } else if (key === "m") {
        event.preventDefault();
        toggleMute();
      } else if (key === "f" && !event.repeat) {
        event.preventDefault();
        togglePlayerFullscreen();
      } else if (key === "arrowleft") {
        event.preventDefault();
        seekTo(playbackClock.get() - (event.shiftKey ? 30 : 5));
        if (!mobileClient) return;
      } else if (key === "arrowright") {
        event.preventDefault();
        seekTo(playbackClock.get() + (event.shiftKey ? 30 : 5));
        if (!mobileClient) return;
      } else if (key === "arrowup") {
        event.preventDefault();
        setPlayerVolume((playerControlMuted ? 0 : playerControlVolume) + 5);
      } else if (key === "arrowdown") {
        event.preventDefault();
        setPlayerVolume((playerControlMuted ? 0 : playerControlVolume) - 5);
      } else if ((key === "n" || key === "]") && nextItem && !event.repeat) {
        event.preventDefault();
        goToPlaylistItem(nextItem, shouldReplacePlaylistHistory(playlistKind));
      } else if ((key === "p" || key === "[") && prevItem && !event.repeat) {
        event.preventDefault();
        goToPlaylistItem(prevItem, shouldReplacePlaylistHistory(playlistKind));
      } else {
        return;
      }
      revealControls();
    },
    [
      playbackClock,
      fullscreen,
      fullscreenLocked,
      playerControlMuted,
      playerControlVolume,
      goToPlaylistItem,
      webFullscreen,
      mobileClient,
      nextItem,
      playlistKind,
      prevItem,
      revealControls,
      seekTo,
      setPlayerVolume,
      toggleMute,
      togglePlayback,
      togglePlayerFullscreen,
    ],
  );

  // 进入播放页或主动换片时聚焦画面。自动切集保留侧栏输入与控件的焦点。
  useEffect(() => {
    if (continuingEpisode && document.activeElement !== document.body) return;
    stageRef.current?.focus({ preventScroll: true });
  }, [cid, continuingEpisode]);

  const goBack = useCallback(() => {
    navigateBackFromVideo({
      entryKey: location.key,
      requestedEntryKey: backRequestedEntryKeyRef.current,
      historyState: window.history.state,
      markRequested: () => {
        backRequestedEntryKeyRef.current = location.key;
      },
      navigateBack: () => {
        quietForExit();
        navigate(-1);
      },
      navigateHome: () => {
        quietForExit();
        navigate(VIDEO_HOME_PATH, { replace: true, flushSync: true });
      },
    });
  }, [location.key, navigate, quietForExit]);

  const handleReturnHome = useCallback(() => {
    setOverlayInteractionOpen(false);
    void navigateToVideoHome({
      fullscreen: fullscreen.fullscreen,
      exitFullscreen: fullscreenExit,
      isCurrentEntry: () => (window.history.state?.key ?? "default") === location.key,
      navigateHome: () => {
        quietForExit();
        navigate(VIDEO_HOME_PATH, { flushSync: true });
      },
    });
  }, [fullscreen.fullscreen, fullscreenExit, location.key, navigate, quietForExit]);

  // 当前分 P 序号：多 P 稿件按 cid 从详情对出（链接缺 cid 时详情已补齐首 P），
  // 单 P 或详情未到时为 1，不影响地址正确性（P1 省略 ?p=）。
  const originalUrl = useMemo(() => {
    if (!params) return null;
    const page = archiveQuery.data?.pages.find((item) => item.cid === cid)?.page ?? 1;
    return videoOriginalUrl(params.bvid, params.epId, page);
  }, [archiveQuery.data, cid, params]);

  // 跳原址与复制链接：桌面端住底部 Shell，移动端与全屏住 HUD 的 `⋮`
  // 溢出菜单；打开与回退细节见 `openExternalUrl`，
  // 通知反馈与直播页卡片同一套。
  const openOriginalUrl = useCallback(() => {
    if (!originalUrl) return;
    void openExternalUrl(originalUrl).then((opened) => {
      if (opened) notify.success("已在浏览器中打开");
      else notify.error("无法在浏览器中打开", "请稍后重试。");
    });
  }, [originalUrl]);

  const copyOriginalUrl = useCallback(() => {
    if (!originalUrl) return;
    void copyText(originalUrl).then((copied) => {
      if (copied) notify.success("已复制视频链接");
      else notify.error("复制失败", "请手动选择并复制。");
    });
  }, [originalUrl]);

  /**
   * 自动入口替换当前条目；手动入口仍 push，但先标记来源页的详情意图，Back 不循环。
   * 全屏收干净后重新核对内容和真实历史条目，兼容离场动画里的冻结路由。
   */
  const enterShorts = useCallback(
    async (replace: boolean) => {
      cancelShortsNavigation();
      const request = { cancelled: false };
      shortsNavigationRef.current = request;
      const canNavigate = () =>
        canCompleteVideoShortsNavigation({
          requestedKey: videoKey,
          currentKey: videoKeyRef.current,
          requestedEntryKey: location.key,
          currentEntryKey: window.history.state?.key ?? "default",
          cancelled: request.cancelled,
        });
      if (!canNavigate()) return;
      await fullscreenExit();
      if (!canNavigate()) return;
      if (!replace) {
        // 只改当前条目的 usr，保留 React Router 的 idx/key 与其他 history 字段。
        // 不触发一次中间导航，避免 replace→push 的异步间隙与自动入口竞争。
        const historyState = window.history.state;
        window.history.replaceState(
          {
            ...historyState,
            usr: videoDetailsNavigationState(videoKey, historyState?.usr),
          },
          "",
        );
      } else if (videoDetailsIntentForKey(window.history.state?.usr, videoKey)) {
        return;
      }
      // 来源信息随 entry 一起走：短视频首屏失败时，它要能带用户回到**这条**视频
      // 的详情，而不是一个无法自解释的推荐流。链接本身仍只有 `seed`。
      navigate(
        shortsPath(bvid),
        replace
          ? {
              replace,
              state: videoShortsEntryNavigationState({
                bvid: videoKey.slice(0, videoKey.indexOf(":")),
                cid,
                title: params?.title ?? null,
                aid,
                videoKey,
              }),
            }
          : { replace },
      );
    },
    [
      aid,
      bvid,
      cancelShortsNavigation,
      cid,
      fullscreenExit,
      location.key,
      navigate,
      params?.title,
      videoKey,
    ],
  );

  /**
   * 自动分流用的画幅：实测优先，其次取流结果里的实际视频轨，最后才是列表先验。
   * 视频节点始终先挂载；即使详情来自缓存，也必须等当前代理会话出画后才允许导航。
   */
  const autoEntryAspectRatio =
    frameAspectRatio ??
    streamAspectRatio ??
    (playInfoQuery.isPending ? null : frameHintAspectRatio);
  const blockedUploader = Boolean(
    archiveQuery.data && blockedUploaders?.has(archiveQuery.data.author_mid?.trim() ?? ""),
  );
  const autoEnterShorts =
    !continuingEpisode &&
    shouldAutoEnterVideoShorts({
      mobileClient,
      bvid,
      cid,
      epId,
      seasonId: params?.seasonId ?? null,
      archive: archiveQuery.data,
      frameAspectRatio: autoEntryAspectRatio,
      audioOnly,
      videoKey,
      navigationState: location.state,
      // 显式打开被屏蔽 UP 的视频（屏蔽名单只影响推荐，不拦路）时留在详情：
      // 自动分流等于把这条内容又推了一次，正好违背用户屏蔽的意图。
      blockedUploader,
    });
  useEffect(() => {
    if (!mediaReady) return;
    if (autoShortsKeyRef.current === videoKey) return;
    // 用户在画幅落定前按过暂停：那是一次明确的「我要留在这里」。记下这条内容已
    // 经做过决定，随后恢复播放也不再补做分流 —— 否则暂停只是把导航推迟到下一次
    // 播放，仍然是一次用户没要求的跳转。
    //
    // 判据用 `userPausedRef` 而不是 `paused`：后者在进页时恒为 true（自动起播还
    // 没发生），拿它当「用户暂停」会把自动入口整个关掉。`paused` 进依赖只是为了
    // 在暂停发生时再跑一次；暂停也会触发上一轮 effect 的清理，把正在等退全屏的
    // 导航一并取消。
    if (userPausedRef.current) {
      autoShortsKeyRef.current = videoKey;
      return;
    }
    if (!autoEnterShorts) return;
    autoShortsKeyRef.current = videoKey;
    void enterShorts(true);
    const request = shortsNavigationRef.current;
    return () => {
      // 等待退全屏时切到仅音频、改为详情意图或换片，取消这一轮自动请求。
      if (request) request.cancelled = true;
    };
  }, [autoEnterShorts, enterShorts, mediaReady, paused, videoKey]);

  /** 手动短视频入口保留原有 seed 与 PGC/缺 bvid 时的裸流回退。 */
  const openShorts = useCallback(async () => {
    // 手动导航等待退全屏时，晚到的详情/画幅不能抢成一次自动 replace。
    autoShortsKeyRef.current = videoKey;
    setHudMenuOpen(false);
    setOverlayInteractionOpen(false);
    await enterShorts(false);
  }, [enterShorts, videoKey]);

  const title = params?.title || "视频播放";

  // 下载目标：PGC 分集的标题/封面不在 archive 里，优先取当前分集。
  const downloadEpisode = epId
    ? (seasonQuery.data?.episodes.find((episode) => episode.ep_id === epId) ?? null)
    : null;
  const downloadTitle =
    downloadEpisode?.long_title || downloadEpisode?.title || archiveQuery.data?.title || title;
  const downloadTarget: VideoDownloadTarget | null =
    videoDownloadSupported() && params && cid > 0
      ? {
          bvid: params.bvid,
          cid,
          epId: params.epId,
          title: downloadTitle,
          cover: downloadEpisode?.cover || archiveQuery.data?.cover || "",
          author: archiveQuery.data?.author ?? (params.epId ? "哔哩哔哩" : ""),
          duration: playInfo?.duration || downloadEpisode?.duration || 0,
          qualities: playInfo?.accept_quality ?? [],
          defaultQn: playInfo?.quality ?? null,
        }
      : null;
  // 取流信息未就绪时不提供下载入口：画质列表来自同一次 playurl。
  const downloadAvailable =
    downloadTarget !== null && downloadTarget.qualities.some((quality) => quality.available);

  /**
   * HUD 的「返回主页」入口。桌面与移动端都常驻在返回箭头旁：这一页没有流内
   * 顶栏，而返回箭头只回上一层（全屏时先退全屏、否则回上一页），想直接回视频
   * 首页就只剩进 `⋮` 菜单一条路 —— 那是低频工具的收纳处，不该藏一个高频导航。
   * 窗口全屏不挂：那一层由返回箭头退出，HUD 上再放一个整页跳转是另一层语义。
   */
  const showHomeInHud = !webFullscreen;

  /** 投屏源：HUD 溢出菜单里的投屏面板（窗口化与全屏同一入口）。 */
  const castMenuProps = {
    castUrl: castQuery.data?.url ?? null,
    headers: castQuery.data?.headers ?? {},
    title: params?.title ?? "视频",
    variant: "overlay" as const,
    onCastingDeviceChange: setCastingDevice,
  };

  /** 兜底顶栏：仅在无有效参数或 PGC 解析态（没有可覆盖的播放舞台）时渲染，
   *  只留返回与标题，不挂工具。 */
  const topBar = (
    <header className="relative flex min-h-11 shrink-0 items-center justify-center border-b border-border/80 bg-sidebar/90">
      <div className="absolute left-3 flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="motion-back-button rounded-lg hover:bg-muted/70"
                aria-label="返回视频列表"
                onClick={goBack}
              />
            }
          >
            <ChevronLeft data-icon="inline-start" aria-hidden />
          </TooltipTrigger>
          <TooltipContent>返回视频列表</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-lg hover:bg-muted/70"
                aria-label="返回主页"
                onClick={handleReturnHome}
              />
            }
          >
            <Home data-icon="inline-start" aria-hidden />
          </TooltipTrigger>
          <TooltipContent>返回主页</TooltipContent>
        </Tooltip>
      </div>
      <div className="pointer-events-none absolute inset-x-24 flex min-w-0 items-center justify-center px-16">
        <p className="truncate text-sm font-semibold tracking-tight" title={title}>
          {title}
        </p>
      </div>
    </header>
  );

  /**
   * 桌面底部 Shell 与播放器 chrome 是两层生命周期。首帧前只延后播放器内部的
   * HUD 和控制栏；这一行属于页面外壳，从有效播放路由挂载起就要保留，避免加载
   * 完成时底部突然长出一条横栏并挤压舞台。
   */
  const desktopPlayerFooter = !mobileClient && (
    <footer className="hidden shrink-0 flex-wrap items-center justify-end gap-1.5 border-t border-border/80 bg-sidebar/90 px-3 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] md:flex">
      {videoDownloadSupported() && (
        <Button
          variant="ghost"
          size="sm"
          disabled={!playbackChromeReady || !downloadAvailable}
          onClick={() => setDownloadOpen(true)}
        >
          <Download data-icon="inline-start" aria-hidden />
          下载
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        disabled={!playbackChromeReady || !originalUrl}
        onClick={copyOriginalUrl}
      >
        <Link2 data-icon="inline-start" />
        复制链接
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!playbackChromeReady || !originalUrl}
        onClick={openOriginalUrl}
      >
        <ExternalLink data-icon="inline-start" />
        在浏览器中打开
      </Button>
    </footer>
  );

  if (!params) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background">
        {topBar}
        <main className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 md:p-6">
          <div className="w-full max-w-xl">
            <ErrorState
              error={new Error("缺少有效的视频参数，请从视频页重新选择内容。")}
              title="无效的视频播放链接"
            />
          </div>
        </main>
      </div>
    );
  }

  // 直入解析期间只保留返回和加载指示，不先闪出完整顶栏。
  if (seasonEntry !== null) {
    const entryFailed = entrySeasonQuery.isError || entrySeasonQuery.data?.episodes.length === 0;
    return (
      <div
        className={cn(
          "relative flex h-full min-h-0 flex-col",
          entryFailed ? "bg-background" : "media-skin bg-black",
        )}
      >
        {entryFailed ? topBar : <PlayerLoadingBackButton label="返回视频列表" onClick={goBack} />}
        <main className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 md:p-6">
          <div className="w-full max-w-xl">
            {entrySeasonQuery.isError ? (
              <ErrorState
                error={entrySeasonQuery.error}
                title="剧集信息加载失败"
                onRetry={() => void entrySeasonQuery.refetch()}
              />
            ) : entrySeasonQuery.data && entrySeasonQuery.data.episodes.length === 0 ? (
              <ErrorState
                error={new Error("这部剧集暂时没有可播放的分集，可能受版权或地区限制。")}
                title="无法播放"
              />
            ) : (
              <Spinner className="mx-auto size-6 text-white" aria-label="正在打开剧集" />
            )}
          </div>
        </main>
        {desktopPlayerFooter}
      </div>
    );
  }

  /**
   * 控制栏字幕控件：与直播同一契约 —— 常驻右侧按钮组、固定在全屏按钮左侧，
   * 由 `PlayerControls` 的 `captionsSlot` 渲染。片源没有 CC 轨时按钮不摘掉
   * （摘掉会让它挤到全屏按钮右侧，且位置随片源跳动）。
   *
   * 菜单里「字幕（本地）」是常驻项：桌面客户端永远列出，不依赖片源有没有 CC 轨，
   * 选中即用本地 ASR 实时识别当前音轨。三种来源互斥 —— 选 CC 轨会关掉本地识别，
   * 选本地识别会卸掉 CC 轨（`subtitleLan` 置空后 `<track>` 随之移除）。
   */
  const localCaptionsAvailable = asr.desktopClient;
  const captionsActive = Boolean(subtitleLan) || asr.captionsOn;
  /** 本地识别不可用/未就绪时把原因写在选项下方；可直接操作时不占行。 */
  const localCaptionsHint =
    asr.controlDisabled || asr.modelStatus?.state === "error" || asr.modelQueryError
      ? asr.controlLabel
      : null;
  const selectNoCaptions = () => {
    setSubtitleLan(null);
    if (asr.captionsOn) asr.toggle();
    setSubtitleMenuOpen(false);
  };
  const selectSubtitleTrack = (lan: string) => {
    setSubtitleLan(lan);
    if (asr.captionsOn) asr.toggle();
    setSubtitleMenuOpen(false);
  };
  const selectLocalCaptions = () => {
    if (asr.captionsOn) {
      setSubtitleMenuOpen(false);
      return;
    }
    setSubtitleLan(null);
    // 模型未就绪时 toggle 只做重试/无操作；此时留着弹层，让状态文案可见。
    asr.toggle();
    if (asr.modelStatus?.state === "ready") setSubtitleMenuOpen(false);
  };
  /**
   * 移动客户端或紧凑视口下字幕来源改走抽屉，判据与章节菜单、设置抽屉一致。
   *
   * 与章节同源：这些视口里控制栏按钮是 28px 且会随空闲自动淡出，锚定弹层的可用
   * 高度也放不下「来源 + 本地识别设置」整块；抽屉按竖屏从底部、横屏从右侧推入，
   * 非全屏时经 `DrawerScope` 挂进侧栏的 `DrawerViewport`，全屏时落在舞台内。
   */
  const captionsDrawer = mobileClient || compact;
  const captionsTrigger = (
    <MediaButton
      aria-label={captionsActive ? "关闭字幕" : "开启字幕"}
      aria-pressed={captionsActive}
      aria-expanded={captionsDrawer ? subtitleOpen : undefined}
      onClick={captionsDrawer ? () => setSubtitleMenuOpen(!subtitleOpen) : undefined}
      className={cn(
        "r-live-media-extension-button",
        // 与控制栏其他开启态一致：中性白填充，不再用 accent 蓝。
        subtitleOpen && mediaPopupTriggerOpenClass,
        captionsActive && glassOptionSelectedClass(),
      )}
    >
      {captionsActive ? (
        <Captions className="size-6" aria-hidden />
      ) : (
        <CaptionsOff className="size-6" aria-hidden />
      )}
    </MediaButton>
  );
  const captionsBody = (
    <>
      <Button
        variant="ghost"
        className={cn(
          "w-full justify-between max-md:h-10",
          glassOptionClass(),
          !captionsActive && glassOptionSelectedClass(),
        )}
        aria-pressed={!captionsActive}
        onClick={selectNoCaptions}
      >
        <span className="truncate">关闭字幕</span>
        {!captionsActive && <Check data-icon="inline-end" aria-hidden />}
      </Button>
      {subtitles.map((subtitle) => (
        <Button
          key={subtitle.lan}
          variant="ghost"
          className={cn(
            "w-full justify-between max-md:h-10",
            glassOptionClass(),
            subtitleLan === subtitle.lan && glassOptionSelectedClass(),
          )}
          aria-pressed={subtitleLan === subtitle.lan}
          onClick={() => selectSubtitleTrack(subtitle.lan)}
        >
          <span className="truncate">{subtitle.lan_doc}</span>
          {subtitleLan === subtitle.lan && <Check data-icon="inline-end" aria-hidden />}
        </Button>
      ))}
      {localCaptionsAvailable && (
        <>
          {subtitles.length > 0 && <Separator className={cn("my-1", glassSeparatorClass())} />}
          <Button
            variant="ghost"
            className={cn(
              "h-auto min-h-9 w-full justify-between py-1.5 max-md:min-h-10",
              glassOptionClass(),
              asr.captionsOn && glassOptionSelectedClass(),
            )}
            aria-pressed={asr.captionsOn}
            aria-disabled={asr.controlDisabled || undefined}
            disabled={asr.controlDisabled}
            onClick={selectLocalCaptions}
          >
            <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
              <span className="truncate">字幕（本地）</span>
              {localCaptionsHint && (
                <span className={cn("text-xs font-normal", glassMutedTextClass())}>
                  {localCaptionsHint}
                </span>
              )}
            </span>
            {asr.controlBusy ? (
              <Spinner data-icon="inline-end" aria-hidden />
            ) : asr.captionsOn ? (
              <Check data-icon="inline-end" aria-hidden />
            ) : null}
          </Button>
          <Separator className={cn("my-1", glassSeparatorClass())} />
          <div className="px-2 py-2">
            <AsrSettingsBody
              translationEnabled={asrTranslationEnabled}
              speakerDiarizationEnabled={asrSpeakerDiarizationEnabled}
              onTranslationEnabledChange={setAsrTranslationEnabled}
              onSpeakerDiarizationEnabledChange={setAsrSpeakerDiarizationEnabled}
            />
          </div>
        </>
      )}
    </>
  );
  const captionsSlot =
    subtitles.length === 0 && !localCaptionsAvailable ? (
      <ButtonTooltip label="当前视频没有字幕" side="top">
        <MediaButton
          aria-label="字幕"
          aria-disabled
          disabled
          className="r-live-media-extension-button"
        >
          <CaptionsOff className="size-6" aria-hidden />
        </MediaButton>
      </ButtonTooltip>
    ) : captionsDrawer ? (
      <>
        {captionsTrigger}
        <Drawer open={subtitleOpen} onOpenChange={setSubtitleMenuOpen}>
          <DrawerContent
            side={portraitOrientation ? "bottom" : "right"}
            container={stageRef}
            glass
            className={cn(
              "flex flex-col gap-0",
              glassPanelClass({ overlay: true }),
              "whitespace-nowrap [&_*]:whitespace-nowrap",
            )}
          >
            <DrawerTitle className={glassTitleClass({ overlay: true })}>字幕</DrawerTitle>
            {captionsBody}
          </DrawerContent>
        </Drawer>
      </>
    ) : (
      <Popover open={subtitleOpen} onOpenChange={subtitleHover.onOpenChange}>
        <PopoverTrigger {...subtitleHover.trigger} render={captionsTrigger} />
        <PopoverContent
          container={stageRef}
          side="top"
          align="end"
          collisionBoundary={document.documentElement}
          collisionPadding={{ top: 24, right: 12, bottom: 12, left: 12 }}
          sticky
          glass
          className={cn(
            "flex w-72 flex-col gap-0 overflow-y-auto p-1.5 whitespace-nowrap [&_*]:whitespace-nowrap",
            glassPanelClass({ overlay: true }),
          )}
          {...subtitleHover.popup}
        >
          {captionsBody}
        </PopoverContent>
      </Popover>
    );

  const mobilePortraitControls =
    mobileClient && portraitOrientation && !fullscreen.fullscreen && !webFullscreen;
  /** 移动端与竖屏把章节入口放到进度条上方左侧；桌面横屏占用主行左组。 */
  const chaptersPlacement =
    mobileClient || compact || portraitOrientation ? "progress" : "controls";
  /**
   * 移动客户端或紧凑视口下章节改走抽屉。
   *
   * 与设置抽屉同一判据、同一侧别：竖屏从底部、横屏从右侧；播放页非全屏时
   * 按 `DrawerScope` 挂进侧栏的 `DrawerViewport`，全屏时落在舞台内。
   */
  const chaptersDrawer = mobileClient || compact;
  const chaptersSlot = hasMenuChapters ? (
    <VideoChapterMenu
      variant={chaptersPlacement === "progress" ? "pill" : "button"}
      presentation={chaptersDrawer ? "drawer" : "popover"}
      chapters={menuChapters}
      activeIndex={activeChapter}
      open={chapterMenuOpen}
      onOpenChange={setChapterMenuOpen}
      onSeek={seekTo}
      container={stageRef}
    />
  ) : null;

  const currentPlaybackRate = String(
    VOD_PLAYBACK_RATES.find((rate) => rate === playbackRate?.playbackRate) ?? 1,
  );
  const playbackRateMenuOptions: PlayerMenuRadioOption[] = VOD_PLAYBACK_RATES.map((rate) => ({
    value: String(rate),
    label: formatPlaybackRateLabel(rate),
  }));

  /** 循环/连播偏好与播放倍数调节。 */
  const playbackToggles = (
    <div className="flex flex-col gap-2 px-1 py-1">
      {playbackRateMenuOptions.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className={cn("px-2 pt-1 text-xs", glassMutedTextClass())}>播放倍数</span>
          <PlayerMenuRadioGroup
            label="播放倍数"
            value={currentPlaybackRate}
            options={playbackRateMenuOptions}
            columns={playbackRateMenuOptions.length}
            onValueChange={(nextValue) => playbackRate?.setPlaybackRate(Number(nextValue))}
          />
        </div>
      )}
      {playbackRateMenuOptions.length > 0 && <Separator className={glassSeparatorClass()} />}
      <PlaybackSettingRow
        id="video-playback-loop"
        label="循环播放"
        checked={loopPlayback}
        onToggle={toggleLoopPlayback}
      />
      {/* 自动切集只管同一作品的下一集；搜索/UP 投稿列表的下一条归自动连播。 */}
      {((playlistKind === "sequence" && playlistLength > 1) || selectionNextItem !== null) && (
        <PlaybackSettingRow
          id="video-playback-next"
          label="自动切集"
          checked={autoPlayNext}
          onToggle={toggleAutoPlayNext}
        />
      )}
      {!epId && (
        <PlaybackSettingRow
          id="video-playback-related"
          label="自动连播"
          checked={autoPlayRelated}
          onToggle={toggleAutoPlayRelated}
        />
      )}
    </div>
  );

  /**
   * 当前内容是否已有可用的取流结果。
   *
   * 查询失败不总等于「这条视频不能播」：同一内容键的刷新失败会保留上一次成功数据
   * （TanStack 的 `isRefetchError`），此时播放器与代理会话都还在，画面可以继续。
   * 只有当前内容拿不到任何有效 `playInfo` 时，失败才接管整个舞台。
   */
  const currentSourceAvailable = playInfo !== undefined;
  const sourceFailure =
    !currentSourceAvailable && playInfoQuery.isError ? playInfoQuery.error : null;
  // 稿件详情失败只在取流键还没补齐时阻塞：cid 已有时详情只用于侧栏与选集。
  const archiveFailure = cid <= 0 && archiveQuery.isError ? archiveQuery.error : null;
  const fatalError = sourceFailure ?? archiveFailure ?? null;
  /** 内容还在播、只是同内容刷新失败：非阻塞提示，不黑屏。 */
  const retainedSourceFailure =
    currentSourceAvailable && playInfoQuery.isError ? playInfoQuery.error : null;
  const showPlaybackDetailsSkeleton =
    !mobileClient && !controlsAvailable && !playbackError && !fatalError;
  const playerBackLabel = fullscreen.fullscreen
    ? "退出全屏"
    : webFullscreen
      ? "退出窗口全屏"
      : "返回视频列表";
  function handlePlayerBack() {
    if (fullscreen.fullscreen) void fullscreenExit();
    else if (webFullscreen) setWebFullscreen(false);
    else goBack();
  }

  /**
   * 错误卡的重试入口按失败来源分派。
   *
   * 取流键还没补齐时（cid 为 0）重取详情才有意义；播放器重建改变不了详情的失败。
   * 其余两种失败共用现有重建链：它会重取播放信息并重建播放器，代理会话也随新一
   * 轮取流重新建立 —— 不另建一套「只重试某一层」的平行实现。
   */
  function retryPlaybackFailure() {
    if (cid <= 0 && archiveQuery.isError) {
      void archiveQuery.refetch();
      return;
    }
    retryPlayback();
  }

  return (
    <div
      data-window-fullscreen={webFullscreen ? "true" : undefined}
      className="flex h-full min-h-0 flex-col bg-background"
    >
      {/* 与直播页同构：外层普通 div 持画幅比，Container 只负责铺满。
          画幅比不能和 h-full 挂在同一元素上 —— 显式高度优先级高于
          aspect-ratio，画幅比会被静默丢掉（这正是原先的黑边根因）。
          比值取实测源画幅（`--stage-ar`），元数据到位前回退 16/9。

          已知为更高画幅时，手势模块在首帧写入原始占比；舞台始终按该占比取
          真实高度，拖动期只改分层 transform，画面以 `object-contain` 居中。 */}
      <main
        ref={detailsFrameRef}
        data-video-details-frame
        data-vod-mobile={mobileClient ? "true" : undefined}
        data-vod-orientation={portraitOrientation ? "portrait" : "landscape"}
        data-vod-chrome-ready={controlsAvailable ? "true" : undefined}
        className="flex min-h-0 flex-1 flex-col bg-black lg:flex-row"
      >
        <div
          data-video-player-frame
          data-vod-details-stage
          style={
            frameAspectRatio && frameAspectRatio > 0
              ? ({ "--stage-ar": String(frameAspectRatio) } as CSSProperties)
              : undefined
          }
          className={cn(
            "relative flex min-w-0 flex-col bg-black",
            webFullscreen
              ? "min-h-0 flex-1"
              : "h-auto w-full flex-none aspect-[var(--stage-ar,16/9)] max-lg:max-h-[70%]",
            // 宽屏回 flex 填充：舞台要与 340px 详情栏共享一行，若在这里按比值
            // 反推宽 + flex-none，宽比值下会撑到满宽把详情栏顶出视口（实测
            // 1400+340 溢出）。这一档主列形状不等于源比值，仍靠 contain 居中,
            // 与直播页宽屏一致；要真消掉需让详情栏可折叠。
            !webFullscreen && "lg:aspect-auto lg:h-full lg:w-auto lg:min-h-0 lg:flex-1",
          )}
        >
          <VideoJsContainer
            variant="vod"
            ref={stageRef}
            // Space/K 走业务暂停入口，键盘暂停同样写入 userPausedRef。
            onTogglePause={togglePlayback}
            // 失败态必须可见、可重试：设计文档第四节记录过代理 502 会连带打掉音轨，
            // 静默失败会让用户看到「在播但没声音」而无从下手。
            errorDialog={{
              error: playbackError ?? fatalError,
              title: playbackError
                ? "视频播放失败"
                : archiveFailure
                  ? "无法读取视频信息"
                  : "无法获取播放地址",
              onRetry: retryPlaybackFailure,
            }}
            data-player-stage
            data-vod-details-player-stage
            data-video-mode="details"
            data-fullscreen={fullscreen.fullscreen && fullscreen.nativeLayer ? "true" : undefined}
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-black",
              "data-[fullscreen=true]:rounded-none data-[fullscreen=true]:border-0",
            )}
            aria-label={`${title}；按空格或 K 播放或暂停，左右方向键快退或快进（Shift 加速 30 秒），上下方向键调音量，M 静音，F 全屏`}
            aria-keyshortcuts="Space K ArrowLeft ArrowRight ArrowUp ArrowDown M F"
            aria-description={
              mobileClient
                ? [
                    "单击画面显示控制层，双击播放或暂停，左右滑动快退或快进",
                    "画面左半边上下滑动调亮度，右半边调音量",
                    "长按临时 3 倍速",
                  ].join("；")
                : undefined
            }
            onPointerEnter={handleStagePointerActivity}
            onPointerMove={handleStagePointerActivity}
            onPointerLeave={handleStagePointerLeave}
            onKeyDownCapture={handleStageKeyDownCapture}
            onKeyDown={handleStageKeyDown}
            tabIndex={0}
            controls={
              controlsAvailable && (
                <PlayerControls
                  chrome={{
                    ref: controlsRef,
                    "data-player-controls": true,
                    "data-vod-details-controls": true,
                    "data-visible": "true",
                    "aria-hidden": false,
                    className:
                      "absolute inset-x-0 bottom-0 z-30 transition-opacity duration-150 ease-out motion-reduced:transition-none data-[visible=false]:pointer-events-none data-[visible=false]:opacity-0",
                    onPointerEnter: holdControlsVisible,
                    onPointerLeave: scheduleControlsHide,
                    onFocusCapture: holdControlsVisible,
                    onBlurCapture: scheduleControlsHide,
                  }}
                  externalAudioControls={
                    nativePlayerControlsActive
                      ? {
                          volume: playerControlVolume,
                          muted: playerControlMuted,
                          onVolumeChange: setPlayerVolume,
                          onToggleMute: toggleMute,
                        }
                      : undefined
                  }
                  osdOn={danmakuVisible}
                  webFullscreen={webFullscreen}
                  fullscreen={fullscreen.fullscreen}
                  nativeFullscreen={!fullscreen.nativeLayer}
                  onToggleWebFullscreen={() => setWebFullscreen((value) => !value)}
                  disabled={loading || !mediaReady}
                  pictureInPictureDisabled={
                    loading || !mediaReady || audioOnly || fullscreen.fullscreen
                  }
                  refreshDisabled={loading || !mediaReady}
                  loadError={fullscreen.error}
                  stackedBelowPlayer={compact}
                  compact={compact}
                  portalContainer={stageRef}
                  progressPlacement={mobilePortraitControls ? "center" : "above"}
                  centerSlot={
                    !mobilePortraitControls && (
                      <DanmakuComposer
                        overlay
                        portalContainer={stageRef}
                        roomTitle={title}
                        video={{
                          cid,
                          aid: aid ?? "",
                          getProgressMs: () => playbackClock.get() * 1000,
                        }}
                        onOverlayInteractionChange={setOverlayInteractionOpen}
                      />
                    )
                  }
                  playbackSettings={playbackToggles}
                  playbackSettingsTitle="播放设置"
                  qualities={playInfo?.accept_quality.map((quality) => ({
                    quality: quality.label,
                    // 不可用档位仍列出但置灰：匿名/非大会员能直接看出画质上限的
                    // 原因，而不是以为客户端坏了。
                    disabled: !quality.available,
                    hint: quality.available ? undefined : "登录或大会员后可用",
                  }))}
                  qualityIndex={(() => {
                    if (!playInfo) return 0;
                    const index = playInfo.accept_quality.findIndex(
                      (quality) => quality.qn === playInfo.quality,
                    );
                    return index >= 0 ? index : 0;
                  })()}
                  onQualityChange={(index) => {
                    const quality = playInfo?.accept_quality[index];
                    if (quality?.available) changeQuality(quality.qn);
                  }}
                  onOverlayInteractionChange={setOverlayInteractionOpen}
                  onRefresh={retryPlayback}
                  onNext={
                    selectionNextItem
                      ? () =>
                          goToPlaylistItem(
                            selectionNextItem,
                            shouldReplacePlaylistHistory("selection"),
                          )
                      : undefined
                  }
                  captionsSlot={captionsSlot}
                  chaptersSlot={chaptersSlot}
                  chaptersPlacement={chaptersPlacement}
                  onToggleOsd={() => setDanmakuVisible((visible) => !visible)}
                  onToggleFullscreen={fullscreen.nativeLayer ? togglePlayerFullscreen : undefined}
                />
              )
            }
          >
            <div data-video-viewport className="relative flex min-h-0 flex-1 flex-col bg-black">
              <div data-video-frame className="relative flex min-h-0 flex-1 flex-col">
                <div
                  data-player-video-surface
                  data-vod-details-media-surface
                  className={cn(
                    "relative min-h-0 flex-1 overflow-hidden bg-black",
                    mobileClient && "touch-none select-none",
                  )}
                  onPointerDown={handleSurfacePointerDown}
                  onPointerMove={handleSurfacePointerMove}
                  onPointerUp={handleSurfacePointerUp}
                  onPointerCancel={cancelSurfacePress}
                  onLostPointerCapture={(event) => {
                    // video 的隐式捕获交给 surface 时也会冒泡 lost；只处理自身丢失捕获。
                    if (
                      event.target === event.currentTarget &&
                      surfacePressRef.current?.pointerId === event.pointerId
                    ) {
                      cancelSurfacePress();
                    }
                  }}
                  onPointerLeave={(event) => {
                    if (
                      surfacePressRef.current?.pointerId === event.pointerId &&
                      !event.currentTarget.hasPointerCapture(event.pointerId)
                    ) {
                      cancelSurfacePress();
                    }
                  }}
                  onContextMenu={(event) => {
                    // 长按倍速会触发系统的长按菜单，按住期间一律压掉。
                    //
                    // 归属判定与短视频页共用 `isContextMenuOwnedByPress`：
                    // `pointercancel` 先到、contextmenu 后到的那一帧里，只看
                    // `speedHoldRef` 已经为假，菜单照样会弹出来盖住倍速提示。
                    if (
                      isContextMenuOwnedByPress(
                        speedHoldRef.current || speedHoldTimerRef.current !== null,
                        speedHoldTriggeredAtRef.current,
                        Date.now(),
                      )
                    ) {
                      event.preventDefault();
                    }
                  }}
                >
                  <div
                    ref={rootRef}
                    data-player-engine-root
                    className="absolute inset-0 size-full overflow-hidden bg-black"
                  >
                    <VideoJsVideo
                      ref={videoRef}
                      data-player-video
                      playsInline
                      preload="metadata"
                      controls={false}
                      crossOrigin="anonymous"
                      disablePictureInPicture={audioOnly}
                      className="absolute inset-0 size-full bg-black object-contain"
                    />
                  </div>

                  {mediaReady && danmakuEntries.length > 0 && (
                    <VideoDanmakuLayer
                      videoRef={videoRef}
                      rendererRef={danmakuRendererRef}
                      entries={danmakuEntries}
                      active={danmakuVisible}
                      interactive={!fullscreenLocked && !switchingItem}
                      cid={cid}
                      aid={aid ?? ""}
                      title={title}
                      large={!compact && (fullscreen.fullscreen || webFullscreen)}
                      tapMaxDistance={LONG_PRESS_CANCEL_MOVE_PX}
                    />
                  )}
                  <PlayerBrightnessShade ref={edgeGestureBrightnessShadeRef} />

                  {speedHoldActive && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="pointer-events-none absolute left-1/2 top-4 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/70 px-3 py-1 text-sm font-medium text-white backdrop-blur-sm"
                    >
                      <FastForward className="size-3.5" aria-hidden />
                      {LONG_PRESS_SPEED_RATE.toFixed(1)}x 倍速中
                    </div>
                  )}

                  {/* 横向拖动的目标时间预览。逐帧只改 textContent 与 data-visible，
                      不进 React 状态；已提交的位置由控制栏时间与进度条播报，
                      这层只是拖动中的取景器，故对辅助技术隐藏。 */}
                  <div
                    ref={seekPreviewRef}
                    data-player-seek-preview
                    data-visible="false"
                    aria-hidden
                    className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-lg bg-black/70 px-3.5 py-2 text-center text-white opacity-0 backdrop-blur-sm transition-opacity duration-100 ease-out data-[visible=true]:opacity-100 motion-reduced:transition-none"
                  >
                    <span
                      ref={seekPreviewTimeRef}
                      data-player-seek-preview-time
                      className="block text-base font-medium leading-5 tabular-nums"
                    />
                    <span
                      ref={seekPreviewDeltaRef}
                      data-player-seek-preview-delta
                      className="mt-0.5 block text-xs leading-4 tabular-nums text-white/75"
                    />
                  </div>

                  {(loading || waiting || playInfoQuery.isPending || switchingItem) &&
                    !playbackError &&
                    !fatalError && (
                      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/25">
                        <Spinner className="text-white" aria-label="正在加载视频" />
                      </div>
                    )}

                  {/* 可恢复的引擎错误：画面仍在播，只提示刚才有分片/字幕失败。
                      与上面的失败卡互斥（后者接管舞台时前者没有意义）。 */}
                  {mediaReady && !playbackError && !fatalError && recoverableError && (
                    <div
                      role="status"
                      className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center"
                    >
                      <div className="pointer-events-auto flex max-w-md items-center gap-2 rounded-lg bg-black/80 px-3 py-2 text-sm text-white shadow-lg backdrop-blur-sm">
                        <span className="min-w-0">{recoverableError}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="shrink-0 text-white/80 hover:bg-white/15 hover:text-white"
                          aria-label="关闭提示"
                          onClick={() => setRecoverableError(null)}
                        >
                          关闭
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* 同内容刷新失败但旧取流仍在：画面继续播，只给一条可重试的提示。
                      这里不能铺满错误卡 —— 那会把正在播放的内容说成不可播放。 */}
                  {mediaReady && !playbackError && !fatalError && retainedSourceFailure && (
                    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
                      <div className="pointer-events-auto flex max-w-md items-center gap-2 rounded-lg bg-black/80 px-3 py-2 text-sm text-white shadow-lg backdrop-blur-sm">
                        <span className="min-w-0">刷新播放地址失败，正在使用上一次的流</span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="shrink-0 border-white/30 bg-transparent text-white hover:bg-white/15 hover:text-white"
                          onClick={retryPlaybackFailure}
                        >
                          重试
                        </Button>
                      </div>
                    </div>
                  )}
                  <PlayerEdgeGestureFeedback refs={edgeGestureFeedback} />
                </div>

                {/* 语音字幕叠加层：CC 轨由 `<track>` 原生渲染，本地识别是 DOM 叠加层。
                    两者互斥，不会同时出现。锚在画面框底边上方，位于控制栏之下。 */}
                {mediaReady && (
                  <AsrCaptionOverlay
                    asr={asr}
                    fontSize={asrFontSize}
                    translationOnly={asrTranslationOnly}
                    translationFrom={asrTranslationFrom}
                    translationTo={asrTranslationTo}
                    translationActive={asrTranslationEnabled}
                    onFontSizeChange={setAsrFontSize}
                    onTranslationOnlyChange={setAsrTranslationOnly}
                    onTranslationFromChange={setAsrTranslationFrom}
                    onTranslationToChange={setAsrTranslationTo}
                    onTranslationActiveChange={setAsrTranslationEnabled}
                    onClose={selectNoCaptions}
                    portalContainer={stageRef}
                    videoAspectRatio={frameAspectRatio}
                    vodResizeAnchor
                  />
                )}

                {!controlsAvailable && (
                  <PlayerLoadingBackButton onClick={handlePlayerBack} label={playerBackLabel} />
                )}
                {/* 首帧前只保留返回；媒体就绪后才挂载完整 HUD。 */}
                {controlsAvailable && (
                  <div
                    ref={hudRef}
                    data-player-hud
                    data-visible="true"
                    aria-hidden={false}
                    className={cn(
                      "absolute inset-x-0 top-0 z-30 transition-opacity duration-150 ease-out",
                      "motion-reduced:transition-none data-[visible=false]:pointer-events-none data-[visible=false]:opacity-0",
                      // 标题与留白穿透到弹幕；仅可见、可用的按钮接收指针。
                      "pointer-events-none [&[data-visible=true]_button:enabled]:pointer-events-auto",
                    )}
                    onPointerEnter={holdControlsVisible}
                    onPointerLeave={scheduleControlsHide}
                    onFocusCapture={holdControlsVisible}
                    onBlurCapture={scheduleControlsHide}
                  >
                    <div
                      className={cn(
                        "player-scrim-overlay-top flex min-w-0 items-center justify-between gap-2 bg-transparent text-white",
                        PLAYER_HUD_SURFACE_POSITION_CLASS,
                        PLAYER_HUD_SURFACE_TOP_CLASS,
                        compact ? "pb-1.5" : "pb-3",
                      )}
                    >
                      <MediaButton
                        type="button"
                        aria-label={playerBackLabel}
                        className={PLAYER_HUD_BUTTON_CLASS}
                        // 与直播页 HUD 的返回箭头同一层级语义：两层全屏叠加时一次只收
                        // 一层（原生/元素全屏优先，窗口全屏留给下一次）。
                        onClick={handlePlayerBack}
                      >
                        <ChevronLeft
                          className={PLAYER_HUD_ICON_CLASS}
                          data-icon="inline-start"
                          aria-hidden
                        />
                      </MediaButton>
                      {/* 普通窗口直接返回；实际全屏才先退出，避免原生 IPC 阻塞导航。 */}
                      {showHomeInHud && (
                        <MediaButton
                          type="button"
                          aria-label="返回主页"
                          title="返回主页"
                          className={PLAYER_HUD_BUTTON_CLASS}
                          onClick={handleReturnHome}
                        >
                          <Home
                            className={PLAYER_HUD_ICON_CLASS}
                            data-icon="inline-start"
                            aria-hidden
                          />
                        </MediaButton>
                      )}
                      <div className="flex h-media-control min-w-0 flex-1 items-center px-1">
                        <p
                          className={cn("truncate leading-none", PLAYER_HUD_TITLE_CLASS)}
                          title={title}
                        >
                          {title}
                        </p>
                      </div>
                      {/* 仅播声音：与直播、IPTV、多画面统一在顶部 HUD，一处入口。 */}
                      <PlayerAudioOnlyButton audioOnly={audioOnly} onToggle={toggleAudioOnly} />
                      {/* 短视频入口：以当前这条为种子进入竖屏流（滑到哪就从哪继续）。
                        与 `⋮` 同级常驻，不藏进溢出菜单 —— 它是这一页的消费方式切换，
                        不是低频工具。bvid 缺失（PGC）时退回首屏默认窗口。 */}
                      <MediaButton
                        type="button"
                        aria-label="以当前视频为种子进入短视频"
                        title="看短视频"
                        className={PLAYER_HUD_BUTTON_CLASS}
                        onClick={() => void openShorts()}
                      >
                        <Smartphone
                          className={PLAYER_HUD_ICON_CLASS}
                          data-icon="inline-start"
                          aria-hidden
                        />
                      </MediaButton>
                      <PlayerHudOverflowMenu
                        label="更多操作"
                        title="播放操作"
                        open={hudMenuOpen}
                        onOpenChange={(open) => {
                          setHudMenuOpen(open);
                          // 菜单开着时空闲计时器不能把 chrome 淡出。
                          setOverlayInteractionOpen(open);
                        }}
                        compact={compact}
                        // 画面全屏需舞台内 portal；窗口全屏仍走默认宿主。
                        portalContainer={fullscreen.fullscreen ? stageRef : undefined}
                      >
                        <div className="grid grid-cols-4 gap-1.5 max-md:gap-2">
                          <PlayerToolTile
                            icon={danmakuVisible ? MessageSquareText : MessageSquareOff}
                            label={danmakuVisible ? "关闭弹幕" : "开启弹幕"}
                            onClick={() => {
                              setHudMenuOpen(false);
                              setOverlayInteractionOpen(false);
                              setDanmakuVisible((visible) => !visible);
                            }}
                          />
                          {!fullscreen.fullscreen && !webFullscreen && (
                            <PlayerToolTile
                              icon={Settings}
                              label="弹幕设置"
                              onClick={() => {
                                setHudMenuOpen(false);
                                setOverlayInteractionOpen(false);
                                sidebarTabMemory.request("settings");
                              }}
                            />
                          )}
                          <PlayerToolTile
                            icon={Cast}
                            label={castingDevice ? "投屏中" : "投屏"}
                            pressed={castOpen || castingDevice != null}
                            active={castingDevice != null}
                            onClick={() => setCastOpen((open) => !open)}
                          />
                          <PlayerToolTile
                            icon={Link2}
                            label="复制链接"
                            disabled={!originalUrl}
                            onClick={() => {
                              setHudMenuOpen(false);
                              setOverlayInteractionOpen(false);
                              copyOriginalUrl();
                            }}
                          />
                          <PlayerToolTile
                            icon={ExternalLink}
                            label="在浏览器中打开"
                            disabled={!originalUrl}
                            onClick={() => {
                              setHudMenuOpen(false);
                              setOverlayInteractionOpen(false);
                              openOriginalUrl();
                            }}
                          />
                          {videoDownloadSupported() && (
                            <PlayerToolTile
                              icon={Download}
                              label="下载"
                              disabled={!downloadAvailable}
                              onClick={() => {
                                setHudMenuOpen(false);
                                setOverlayInteractionOpen(false);
                                setDownloadOpen(true);
                              }}
                            />
                          )}
                        </div>
                        {castOpen && (
                          <PlayerToolPanel>
                            <CastMenu {...castMenuProps} />
                          </PlayerToolPanel>
                        )}
                      </PlayerHudOverflowMenu>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {controlsAvailable && fullscreenLockMounted && (
              <PlayerFullscreenLock
                ref={lockRef}
                visible={true}
                locked={fullscreenLocked}
                onToggle={() => {
                  cancelSurfacePress();
                  setFullscreenLocked((locked) => !locked);
                }}
                onPointerEnter={holdControlsVisible}
                onPointerDown={holdControlsVisible}
                onPointerLeave={scheduleControlsHide}
                onFocusCapture={holdControlsVisible}
                onBlurCapture={scheduleControlsHide}
              />
            )}
          </VideoJsContainer>
        </div>
        {!webFullscreen && (
          <aside
            data-vod-details-aside
            data-vod-chrome-ready={controlsAvailable ? "true" : undefined}
            tabIndex={-1}
            aria-label={controlsAvailable ? "视频详情" : undefined}
            aria-hidden={!controlsAvailable}
            className={cn(
              // 与直播/IPTV 播放页右侧栏同一套规格：bg-sidebar、边框、断点宽度
              // （320/340，UP 信息卡的「标题 + 播放/评论/发布时间」典型值
              // 单行放下，超长数值退到第二行而非截断），窄屏则列在播放器下方。
              "relative isolate flex min-h-0 flex-1 flex-col border-t border-border/80 bg-sidebar max-md:pb-[env(safe-area-inset-bottom)]",
              "lg:w-[320px] lg:flex-none lg:border-t-0 lg:border-l xl:w-[340px] lg:pb-0",
              !showPlaybackDetailsSkeleton && !controlsAvailable && "border-transparent bg-black",
            )}
          >
            {controlsAvailable ? (
              <>
                <Suspense fallback={mobileClient ? null : <VideoSidebarSkeleton />}>
                  <VideoSidebar
                    tabMemory={sidebarTabMemory}
                    bvid={params.bvid}
                    epId={params.epId}
                    aid={params.aid}
                    cid={cid}
                    onSeek={seekTo}
                    detailsContentRef={detailsContentRef}
                    danmakuComposer={
                      mobilePortraitControls ? (
                        <DanmakuComposer
                          key={videoKey}
                          roomTitle={title}
                          video={{
                            cid,
                            aid: aid ?? "",
                            getProgressMs: () => playbackClock.get() * 1000,
                          }}
                        />
                      ) : undefined
                    }
                    danmaku={{
                      entries: danmakuEntries,
                      clock: playbackClock,
                      // 空列表只有在「本段已落定且没有在途请求」时才不是加载中，
                      // 否则无弹幕的视频会永远显示加载动画。
                      loading:
                        danmakuVisible &&
                        !playbackError &&
                        (danmakuRequestsInFlight > 0 || !danmakuSegmentSettled),
                      onSeek: (positionMs) => seekTo(positionMs / 1000),
                    }}
                  />
                </Suspense>
                <DrawerViewport active={!fullscreen.fullscreen} />
              </>
            ) : showPlaybackDetailsSkeleton ? (
              <VideoSidebarSkeleton />
            ) : null}
          </aside>
        )}
      </main>
      {/* 底部 Shell 在桌面端从页面挂载起常驻（与直播页底部操作行同一画法）：
          首帧前也保留这一行的几何，移动端的两个入口收进顶栏 `⋮` 抽屉。全屏
          （元素级 top layer）时被舞台盖住，HUD 的 `⋮` 溢出菜单里另有镜像；
          窗口全屏时从布局卸载。 */}
      {!webFullscreen && desktopPlayerFooter}
      <VideoDownloadDialog
        open={downloadOpen}
        onOpenChange={setDownloadOpen}
        target={downloadTarget}
        // 画面全屏时舞台处于浏览器 top layer，弹层必须挂进舞台才不会被盖住；
        // 窗口全屏仍走默认宿主。
        container={fullscreen.fullscreen ? stageRef : undefined}
      />
    </div>
  );
}
