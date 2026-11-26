import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CalendarCheck } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { invokeCmd } from "@/shared/api/tauri";
import { errorText } from "@/shared/components/errorPresentation";

type DouyuCheckinState = {
  enabled: boolean;
  has_cookie: boolean;
  last_success_date: string | null;
  last_status: "success" | "already" | "failed" | null;
  last_message: string | null;
};

export const DOUYU_CHECKIN_QUERY_KEY = ["douyu-checkin-status"] as const;
const DOUYU_CHECKIN_UPDATED_EVENT = "douyu-checkin-updated";

export type DouyuCheckinController = {
  active: boolean;
  enabled: boolean;
  pending: boolean;
  unavailable: boolean;
  statusText: string | null;
  error: string | null;
  toggle: () => void;
};

function shortDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  return `${Number(match[2])} 月 ${Number(match[3])} 日`;
}

export function useDouyuCheckin(active: boolean): DouyuCheckinController {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const status = useQuery({
    queryKey: DOUYU_CHECKIN_QUERY_KEY,
    queryFn: () => invokeCmd<DouyuCheckinState>("douyu_checkin_status"),
    enabled: active && isTauri(),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const update = useMutation({
    mutationFn: (enabled: boolean) =>
      invokeCmd<DouyuCheckinState>("douyu_checkin_set_enabled", { enabled }),
    onMutate: () => setActionError(null),
    onSuccess: async (next) => {
      queryClient.setQueryData(DOUYU_CHECKIN_QUERY_KEY, next);
      await queryClient.invalidateQueries({ queryKey: DOUYU_CHECKIN_QUERY_KEY });
    },
    onError: (error) => {
      setActionError(`自动签到设置保存失败：${errorText(error)}`);
    },
  });

  useEffect(() => {
    if (!active || !isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen(DOUYU_CHECKIN_UPDATED_EVENT, () => {
      void queryClient.invalidateQueries({ queryKey: DOUYU_CHECKIN_QUERY_KEY });
    })
      .then((next) => {
        if (disposed) next();
        else unlisten = next;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [active, queryClient]);

  const enabled = status.data?.enabled ?? false;
  const lastStatus = status.data?.last_status;
  let statusText: string | null = null;
  if (!active) {
    statusText = null;
  } else if (status.isPending) {
    statusText = "正在读取签到状态。";
  } else if (lastStatus === "success" || lastStatus === "already") {
    statusText = "今日已签到。";
  } else if (enabled && lastStatus === "failed") {
    statusText = status.data?.last_message ?? "今日签到未成功。";
  } else if (enabled) {
    const lastSuccess = status.data?.last_success_date;
    statusText = lastSuccess ? `上次签到：${shortDate(lastSuccess)}。` : "今日尚未签到。";
  }

  return {
    active,
    enabled,
    pending: update.isPending,
    unavailable: !active || status.isError || !status.data?.has_cookie,
    statusText,
    error: active
      ? (actionError ?? (status.isError ? `签到状态读取失败：${errorText(status.error)}` : null))
      : null,
    toggle: () => update.mutate(!enabled),
  };
}

export function DouyuCheckinButton({ checkin }: { checkin: DouyuCheckinController }) {
  if (!checkin.active) return null;
  return (
    <Button
      variant={checkin.enabled ? "default" : "secondary"}
      size="sm"
      aria-pressed={checkin.enabled}
      disabled={checkin.pending || checkin.unavailable}
      onClick={checkin.toggle}
    >
      <CalendarCheck data-icon="inline-start" aria-hidden />
      自动签到
    </Button>
  );
}
