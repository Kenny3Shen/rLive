import type { QueryFunctionContext } from "@tanstack/react-query";
import type { VideoHistoryItem, VideoPlayInfo, VideoSessionIds } from "@/shared/types/video";
import { PendingPlaybackRequests } from "@/features/shorts/pendingPlaybackRequests";

/** 查询数据必须携带发起时的内容身份，不能从当前路由或 query 状态反推。 */
export type VideoPlaybackResult = { key: string; info: VideoPlayInfo };
type PreparedPlayback = {
  key: string;
  state: "pending" | "ready" | "claimed" | "cancelled";
  promise: Promise<VideoPlayInfo | null>;
  result: VideoPlaybackResult | null;
};
/** 自动恢复取流落地时，旧播放器是否仍持有同一会话且已有可播数据。 */
export type VideoAutoRecoveryDecision = { keepHeld: boolean };
export type VideoAutoRecoveryCheck = (
  held: VideoPlaybackResult,
  fresh: VideoPlaybackResult | null,
) => VideoAutoRecoveryDecision | null;
/** 一轮取流的撤销判定，以及到达终态时同步结算该轮外部令牌。 */
export type VideoPlaybackAttempt = {
  autoRecoveryCheck?: VideoAutoRecoveryCheck;
  /**
   * standby 的独立匹配身份。缺省沿用本轮查询 key，null 表示不使用并丢弃
   * standby；页面可把它设为包含画质、播放器版本等完整取流身份的 key。
   */
  preparedKey?: string | null;
  /** 正常成功、真实失败、取消和撤销都会结算本轮自动恢复令牌。 */
  onSettled?: () => void;
};

/**
 * TanStack Query 只有在 queryFn 首次读取 signal 后才把 observer 退订视为支持取消。
 * 先跨过 effect cleanup 所在的微任务边界，StrictMode 的同 query 重挂载才能复用
 * 原始 fetchPromise；真实卸载排在中间的 owner.clear 又会先作废本轮预留 epoch，
 * 因此 helper 恢复后不会在 clear 之后另起一条无人接管的 Tauri IPC。
 */
async function videoPlaybackQuerySignal(context: QueryFunctionContext): Promise<AbortSignal> {
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  return context.signal;
}

/** 当前播放器真正使用的地址：与重建时保存的地址比对，确认旧源没有被替换。 */
export function videoPlaybackSourceUrl(result: VideoPlaybackResult): string {
  return result.info.audio_only ? result.info.audio_url : result.info.mpd_url;
}

/** 媒体已有画面数据，且没有正在跳转、结束或原生错误。 */
export function hasPlayableAutoRecoveryData(
  media: Pick<HTMLMediaElement, "readyState" | "seeking" | "ended" | "error">,
): boolean {
  return media.readyState >= 2 && !media.seeking && !media.ended && media.error === null;
}

export function videoPlaybackForKey(
  result: VideoPlaybackResult | undefined,
  key: string,
): VideoPlayInfo | undefined {
  return result?.key === key ? result.info : undefined;
}

/**
 * VOD 页面的一份会话所有权：未提交结果属于请求池，提交后属于 held。
 * Tauri invoke 不支持真正取消，因此过期请求返回后仍须显式停掉代理。
 */
export class VideoPlaybackSessions {
  private readonly pending: PendingPlaybackRequests<VideoPlaybackResult>;
  private held: VideoPlaybackResult | null = null;
  private prepared: PreparedPlayback | null = null;
  private readonly retired = new Set<VideoPlaybackResult>();
  /** acquire/clear 都会作废旧轮次，迟到的结果或错误不能接管新会话。 */
  private epoch = 0;

  constructor(private readonly stop: (ids: VideoSessionIds) => void) {
    this.pending = new PendingPlaybackRequests((result) => this.stop(result.info.session_ids));
  }

  acquire(
    key: string,
    signal: AbortSignal,
    request: () => Promise<VideoPlayInfo>,
    attempt: VideoPlaybackAttempt = {},
  ): Promise<VideoPlaybackResult> {
    const epoch = this.reserveAttempt();
    return this.settleAttempt(
      this.acquireReserved(epoch, key, signal, request, attempt),
      attempt.onSettled,
    );
  }

  /**
   * 接收 QueryFunctionContext 的入口：调用栈内先预留 owner 轮次，再等公共
   * signal 可读。辅助函数恢复时若期间发生过 clear 或更新一轮 acquire，旧轮次
   * 直接取消，不能再把 owner 从已清理状态推进到新请求。
   */
  acquireForQuery(
    key: string,
    context: QueryFunctionContext,
    request: () => Promise<VideoPlayInfo>,
    attempt: VideoPlaybackAttempt = {},
  ): Promise<VideoPlaybackResult> {
    const epoch = this.reserveAttempt();
    return this.settleAttempt(
      videoPlaybackQuerySignal(context).then((signal) =>
        this.acquireReserved(epoch, key, signal, request, attempt),
      ),
      attempt.onSettled,
    );
  }

  /**
   * 准备下一集的完整代理会话。
   *
   * 结果只属于这一轮的 standby，不进入 held，也不影响当前播放。下一次对相同
   * key 的 acquire 会优先接管它；改用别的 key、重新准备或 clear 都会撤销它。
   * Tauri invoke 不能中途停止，因此晚到的代理会话在这里直接释放。
   */
  prepareNext(key: string, request: () => Promise<VideoPlayInfo | null>): void {
    this.releaseNext();
    const prepared: PreparedPlayback = {
      key,
      state: "pending",
      promise: Promise.resolve(null),
      result: null,
    };
    this.prepared = prepared;
    let requestPromise: Promise<VideoPlayInfo | null>;
    try {
      requestPromise = request();
    } catch {
      prepared.state = "cancelled";
      if (this.prepared === prepared) this.prepared = null;
      return;
    }
    prepared.promise = requestPromise
      .then((info) => {
        if (!info) {
          if (this.prepared === prepared) this.prepared = null;
          return null;
        }
        const result = { key, info };
        // 相同 key 的播放查询已经接管，后续由请求池或 held 决定何时释放。
        if (prepared.state === "claimed") return info;
        if (prepared.state === "cancelled" || this.prepared !== prepared) {
          this.stop(info.session_ids);
          return null;
        }
        prepared.state = "ready";
        prepared.result = result;
        return info;
      })
      .catch(() => {
        if (this.prepared === prepared) this.prepared = null;
        return null;
      });
  }

  /** 显式丢弃未消费的下一集会话，例如关闭自动切集或预加载设置。 */
  releaseNext(): void {
    const prepared = this.prepared;
    if (!prepared) return;
    this.prepared = null;
    if (prepared.state === "claimed") return;
    prepared.state = "cancelled";
    if (prepared.result) {
      this.stop(prepared.result.info.session_ids);
      prepared.result = null;
    }
  }

  /**
   * 把匹配的准备结果交给本轮 acquire。准备 key 可独立于查询结果 key；显式
   * null 表示本轮不使用 standby。不同身份说明用户已离开预备的分集，此时
   * 立即撤销，避免闲置代理泄漏。
   */
  private takePrepared(
    preparedKey: string | null | undefined,
  ): Promise<VideoPlayInfo | null> | null {
    if (preparedKey === null) {
      this.releaseNext();
      return null;
    }
    const prepared = this.prepared;
    if (!prepared) return null;
    if (prepared.key !== preparedKey) {
      this.releaseNext();
      return null;
    }
    this.prepared = null;
    prepared.state = "claimed";
    return prepared.promise;
  }

  /** 一页只有一条当前取流请求；已返回但尚未提交的旧结果也不能遗留到卸载。 */
  private reserveAttempt(): number {
    const epoch = ++this.epoch;
    this.pending.clear();
    return epoch;
  }

  private settleAttempt<T>(pending: Promise<T>, onSettled: (() => void) | undefined): Promise<T> {
    return pending.finally(() => onSettled?.());
  }

  private async acquireReserved(
    epoch: number,
    key: string,
    signal: AbortSignal,
    request: () => Promise<VideoPlayInfo>,
    attempt: VideoPlaybackAttempt,
  ): Promise<VideoPlaybackResult> {
    const { autoRecoveryCheck } = attempt;
    const cancelled = () => new DOMException("取流已取消", "AbortError");
    const requireCurrent = (): void => {
      if (epoch !== this.epoch || signal.aborted) throw cancelled();
    };
    // clear 或后一轮 acquire 可能已在本轮等待 signal 时发生；先核验，再让
    // pending.acquire 同步开始 request，二者之间没有插入新 IPC 的空隙。
    requireCurrent();
    const keepOwnedHeld = (fresh: VideoPlaybackResult | null): VideoPlaybackResult | null => {
      requireCurrent();
      // owner.clear() 或 query abort 可以在结果落地后、外层 then 运行前释放
      // 新代理并交走所有权。此后绝不能再把结果提交给播放器。
      if (fresh !== null && !this.pending.owns(fresh)) throw cancelled();
      const held = this.held;
      if (!autoRecoveryCheck || !held || held.key !== key) return null;
      const keepHeld = autoRecoveryCheck(held, fresh)?.keepHeld === true;
      // 回调可以同步清掉或替换 held；返回已释放的旧对象会让播放器接到断流。
      requireCurrent();
      if (fresh !== null && !this.pending.owns(fresh)) throw cancelled();
      if (this.held !== held) throw cancelled();
      if (!keepHeld) return null;
      if (fresh !== null) {
        // claim 失败说明请求已被 abort/clear 接管，释放逻辑已经执行过；
        // 不能再把 held 当成一次有效 query 成功结果提交。
        if (!this.pending.claim(fresh)) throw cancelled();
        this.stop(fresh.info.session_ids);
      }
      requireCurrent();
      if (this.held !== held) throw cancelled();
      return held;
    };
    try {
      const result = await this.pending.acquire(signal, async () => {
        const preparedKey = attempt.preparedKey === undefined ? key : attempt.preparedKey;
        const prepared = this.takePrepared(preparedKey);
        if (prepared) {
          const info = await prepared;
          if (info) return { key, info };
          // 准备失败后照常取流；查询在等待准备时被撤销，则不能继续发 IPC。
          if (signal.aborted || epoch !== this.epoch) {
            throw new DOMException("取流已取消", "AbortError");
          }
        }
        return { key, info: await request() };
      });
      // Tauri 请求不能中途取消。旧播放器已经缓过来时，释放刚建立的新代理，
      // 返回原 held 对象本身，让 query 的 data/source 保持完全不变。
      const held = keepOwnedHeld(result);
      return held ?? result;
    } catch (error) {
      const name =
        typeof error === "object" && error !== null && "name" in error ? error.name : null;
      if (signal.aborted || name === "AbortError") throw error;
      // 自动恢复取流失败，但旧播放器此时已有可播数据：不必为一次无效的
      // 刷新弹出错误，继续沿用仍存活的旧代理。
      const held = keepOwnedHeld(null);
      if (!held) throw error;
      return held;
    }
  }

  /** 当前由 layout 接管的会话；自动恢复用它核对 held 没有被卸载或换掉。 */
  heldResult(): VideoPlaybackResult | null {
    return this.held;
  }

  /** layout 提交时接管；query 的下一轮请求不能回收已显示的 placeholder。 */
  retain(result: VideoPlaybackResult): void {
    this.pending.claim(result);
    const previous = this.held;
    this.held = result;
    this.retired.delete(result);
    if (previous && previous.info.session_ids.mpd !== result.info.session_ids.mpd) {
      this.retired.add(previous);
    }
  }

  /** 在旧播放器 passive cleanup 完成后才停代理，不能抢在引擎销毁前断流。 */
  releasePrevious(): void {
    for (const previous of this.retired) this.stop(previous.info.session_ids);
    this.retired.clear();
  }

  clear(): void {
    this.epoch += 1;
    this.pending.clear();
    this.releaseNext();
    this.releasePrevious();
    const held = this.held;
    this.held = null;
    if (held) this.stop(held.info.session_ids);
  }
}

export type VideoResumeSnapshot = { key: string; position: number; playing: boolean };

/**
 * 一份快照是否属于当前内容。
 *
 * 只在「同一份内容重建播放器」（画质/仅音频/重试）时复用；换到别的视频后
 * 旧 key 的快照必须作废，否则上一集的卡顿现场（waiting）会被下一集当成续播点。
 */
export function resumeSnapshotFor(
  snapshot: VideoResumeSnapshot | null,
  key: string,
): VideoResumeSnapshot | null {
  return snapshot?.key === key ? snapshot : null;
}

/**
 * 一次快照请求是否该写进 `resumeAtRef`。
 *
 * 普通事件（timeupdate/waiting/pause）只认「全局内容键仍是本轮」：内容切走后
 * 迟到的旧会话事件不能污染下一轮。会话 cleanup 是终点的例外 —— 换视频时布局
 * 阶段已经把全局键指向新视频，若在这里拦下，离开前的位置就永远不会落进快照。
 */
export function shouldCaptureResume(
  currentKey: string,
  sessionKey: string,
  closing: boolean,
): boolean {
  return closing || currentKey === sessionKey;
}

/**
 * 只用已建立的媒体位置覆盖快照。初始化失败时的 0 秒不是新断点；
 * 真正就绪后用户 seek 到 0 则是有效选择，必须允许覆盖原来的历史位置。
 */
export function videoPlaybackSnapshot(
  previous: VideoResumeSnapshot | null,
  key: string,
  media: Pick<HTMLMediaElement, "currentTime" | "paused">,
  positionReady: boolean,
): VideoResumeSnapshot | null {
  if (!positionReady || !Number.isFinite(media.currentTime) || media.currentTime < 0) {
    return previous;
  }
  return { key, position: media.currentTime, playing: !media.paused };
}

/** 同一分集的元数据可补全；换集不能覆盖旧实例 cleanup 所需的历史条目。 */
export class VideoPlaybackHistory {
  entry: VideoHistoryItem | null = null;

  constructor(private readonly cid: number) {}

  update(entry: VideoHistoryItem | null): void {
    if (entry?.cid === this.cid) this.entry = entry;
  }
}
