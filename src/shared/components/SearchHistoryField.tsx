import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  addSearchHistoryEntry,
  readSearchHistory,
  removeSearchHistoryEntry,
  writeSearchHistory,
} from "@/shared/searchHistory";

/**
 * 带搜索历史和可选服务商联想的查询字段，直播与视频搜索表面共用。
 *
 * 关键词仍由调用方受控（`value`/`onValueChange`，通常与 URL 对齐），本组件只管
 * 历史记忆、联想请求与下拉的开合。关键词为空时显示历史；输入与已提交词不同的
 * 新词时，防抖请求调用方指定的服务商联想。提交、点按或键盘选中时都会把词并入
 * 历史再回调 `onSubmit`，联想失败则静默回退为普通搜索。
 *
 * `children` 渲染在输入组之后、表单之内，用来放提交按钮或范围下拉——两个搜索
 * 表面各自的额外控件因此不必复制这套浮层逻辑。
 */
export type SearchHistoryFieldProps = {
  /** localStorage 键；直播与视频各持一份，互不污染。 */
  historyKey: string;
  value: string;
  onValueChange: (value: string) => void;
  /** 提交或点历史项时回调，参数已去首尾空白；历史已在本组件内落盘。 */
  onSubmit: (keyword: string) => void;
  /** 已提交进 URL 的关键词，用来判断空态（决定历史下拉是否弹出）。 */
  committedKeyword: string;
  placeholder?: string;
  ariaLabel: string;
  /** 空态自动聚焦（空搜索页进入即可开打）。 */
  autoFocusWhenEmpty?: boolean;
  className?: string;
  inputGroupClassName?: string;
  /** 渲染在输入组**内部**末尾的控件（如内联提交按钮）。 */
  endAdornment?: ReactNode;
  /** 渲染在输入组之后、表单之内的额外控件（提交按钮 / 范围下拉）。 */
  children?: ReactNode;
  /** 输入新关键词时请求服务商联想；直播搜索等场景可省略。 */
  suggestions?: {
    /** 参与 TanStack Query 缓存键的服务商标识。 */
    provider: string;
    fetch: (keyword: string) => Promise<string[]>;
  };
};

export function SearchHistoryField({
  historyKey,
  value,
  onValueChange,
  onSubmit,
  committedKeyword,
  placeholder,
  ariaLabel,
  autoFocusWhenEmpty = false,
  className,
  inputGroupClassName,
  endAdornment,
  children,
  suggestions,
}: SearchHistoryFieldProps) {
  const [history, setHistory] = useState<string[]>(() => readSearchHistory(historyKey));
  const [showPanel, setShowPanel] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const [debouncedKeyword, setDebouncedKeyword] = useState("");
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const inputId = useId();
  const panelId = useId();
  const listboxId = useId();
  const suggestionFetcher = suggestions?.fetch;
  const suggestionProvider = suggestions?.provider;

  // 空态进入（或返回/前进回到空搜索页）自动聚焦，直接开打关键词。
  useEffect(() => {
    if (autoFocusWhenEmpty && !committedKeyword) inputRef.current?.focus();
  }, [autoFocusWhenEmpty, committedKeyword]);

  const draftKeyword = value.trim();
  const shouldRequestSuggestions =
    showPanel &&
    inputFocused &&
    Boolean(suggestionFetcher) &&
    draftKeyword.length > 0 &&
    !isComposing &&
    draftKeyword !== committedKeyword.trim();

  useEffect(() => {
    if (!shouldRequestSuggestions) return;
    const timer = window.setTimeout(() => setDebouncedKeyword(draftKeyword), 250);
    return () => window.clearTimeout(timer);
  }, [draftKeyword, shouldRequestSuggestions]);

  const requestKeyword =
    shouldRequestSuggestions && debouncedKeyword === draftKeyword ? debouncedKeyword : "";

  const suggestionsQuery = useQuery({
    queryKey: ["search-suggestions", suggestionProvider, requestKeyword],
    queryFn: () => suggestionFetcher!(requestKeyword),
    enabled: Boolean(suggestionFetcher) && requestKeyword.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });

  const suggestionItems = requestKeyword ? (suggestionsQuery.data ?? []) : [];
  const activeSuggestion = suggestionItems[activeSuggestionIndex];

  const commitHistory = (keyword: string) => {
    const updated = addSearchHistoryEntry(history, keyword);
    writeSearchHistory(historyKey, updated);
    setHistory(updated);
    setActiveSuggestionIndex(-1);
    setShowPanel(false);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || composingRef.current) return;
    commitHistory(trimmed);
    onSubmit(trimmed);
  };

  const handleHistoryClick = (item: string) => {
    onValueChange(item);
    setShowPanel(false);
    onSubmit(item);
  };

  const handleSuggestionClick = (item: string) => {
    onValueChange(item);
    commitHistory(item);
    onSubmit(item);
  };

  const handleClearHistory = () => {
    writeSearchHistory(historyKey, []);
    setHistory([]);
  };

  // 删除单条后下拉保持展开，便于连续清理；删空后由 history.length 条件自动收起。
  const handleRemoveHistoryItem = (item: string) => {
    const updated = removeSearchHistoryEntry(history, item);
    writeSearchHistory(historyKey, updated);
    setHistory(updated);
  };

  const historyVisible =
    showPanel && history.length > 0 && !committedKeyword && (!suggestions || !draftKeyword);
  const suggestionsVisible = suggestionItems.length > 0;
  const panelOpen = historyVisible || suggestionsVisible;
  const activeSuggestionId = activeSuggestion ? `${listboxId}-${activeSuggestionIndex}` : undefined;

  const isInsideSearchSurface = (target: EventTarget | null) =>
    target instanceof Node &&
    Boolean(fieldRef.current?.contains(target) || panelRef.current?.contains(target));

  const moveActiveSuggestion = (offset: -1 | 1) => {
    const count = suggestionItems.length;
    const current = activeSuggestion ? activeSuggestionIndex : offset > 0 ? -1 : 0;
    const next = (current + offset + count) % count;
    setActiveSuggestionIndex(next);
    document.getElementById(`${listboxId}-${next}`)?.scrollIntoView({ block: "nearest" });
  };

  return (
    <form
      onSubmit={handleSubmit}
      onBlur={(event) => {
        if (isInsideSearchSurface(event.relatedTarget)) return;
        setShowPanel(false);
        setActiveSuggestionIndex(-1);
      }}
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <Popover
        open={panelOpen}
        // 输入框自己就是 trigger：不套 PopoverTrigger —— 它的 useButton 会给
        // 容器盖上 role="button"，而 button 里裹 textbox 是坏语义。用 triggerId
        // 登记，否则受控 popup 停在 data-starting-style 上永远不过渡进场。
        triggerId={inputId}
        onOpenChange={(next, details) => {
          if (next) return;
          // 焦点始终留在输入框（浮层之外），Base UI 因此把两件事误判成关闭：
          // 点输入框挪光标算 outside press，聚焦输入框算 focus out。
          // 只要事件仍落在这块字段里就不是真的离开，否则光标一点历史就没了。
          const stillInSearchSurface =
            (details.reason === "outside-press" && isInsideSearchSurface(details.event.target)) ||
            (details.reason === "focus-out" && isInsideSearchSurface(document.activeElement));
          if (stillInSearchSurface) return;
          setShowPanel(false);
          setActiveSuggestionIndex(-1);
        }}
      >
        <InputGroup ref={fieldRef} className={cn("min-w-0 flex-1", inputGroupClassName)}>
          <InputGroupInput
            id={inputId}
            ref={inputRef}
            type="text"
            placeholder={placeholder}
            value={value}
            onChange={(event) => {
              setActiveSuggestionIndex(-1);
              if (suggestions) setShowPanel(true);
              onValueChange(event.target.value);
            }}
            onFocus={() => {
              setInputFocused(true);
              setShowPanel(true);
            }}
            onBlur={() => setInputFocused(false)}
            onCompositionStart={() => {
              composingRef.current = true;
              setIsComposing(true);
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
              setIsComposing(false);
            }}
            onKeyDown={(event) => {
              if (composingRef.current || event.nativeEvent.isComposing) return;
              if ((event.key === "ArrowDown" || event.key === "ArrowUp") && suggestionsVisible) {
                event.preventDefault();
                moveActiveSuggestion(event.key === "ArrowDown" ? 1 : -1);
                return;
              }
              if (event.key === "Escape" && (suggestions ? showPanel : panelOpen)) {
                event.preventDefault();
                setShowPanel(false);
                setActiveSuggestionIndex(-1);
                return;
              }
              if (event.key === "Enter" && activeSuggestion) {
                event.preventDefault();
                handleSuggestionClick(activeSuggestion);
              }
            }}
            aria-label={ariaLabel}
            role={suggestions ? "combobox" : undefined}
            aria-autocomplete={suggestions ? "list" : undefined}
            aria-haspopup={suggestions && !historyVisible ? "listbox" : "dialog"}
            aria-expanded={panelOpen}
            aria-controls={suggestionsVisible ? listboxId : historyVisible ? panelId : undefined}
            aria-activedescendant={activeSuggestionId}
            autoComplete="off"
          />
          {value && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="清除输入"
                onClick={() => {
                  onValueChange("");
                  setActiveSuggestionIndex(-1);
                  if (suggestions) setShowPanel(true);
                  inputRef.current?.focus();
                }}
              >
                <X aria-hidden />
              </InputGroupButton>
            </InputGroupAddon>
          )}
          {endAdornment && <InputGroupAddon align="inline-end">{endAdornment}</InputGroupAddon>}
        </InputGroup>
        {/* 焦点留在输入框：下拉是提示而非取值控件，开合都不该打断打字。 */}
        <PopoverContent
          id={panelId}
          ref={panelRef}
          anchor={fieldRef}
          align="start"
          aria-label={historyVisible ? "搜索历史" : "搜索建议"}
          initialFocus={false}
          finalFocus={false}
          className="w-(--anchor-width) gap-0 overflow-hidden p-0"
        >
          {historyVisible && (
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <span className="text-xs text-muted-foreground">搜索历史</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={handleClearHistory}
                className="h-auto p-0 text-xs"
              >
                清空
              </Button>
            </div>
          )}
          {historyVisible ? (
            <div className="max-h-60 overflow-y-auto">
              {history.map((item) => (
                <div key={item} className="flex items-center gap-1 px-3 py-2 hover:bg-muted">
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleHistoryClick(item)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                  >
                    <Search className="size-3.5 text-muted-foreground" aria-hidden />
                    <span className="flex-1 truncate">{item}</span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`删除搜索历史“${item}”`}
                    onClick={() => handleRemoveHistoryItem(item)}
                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <div
              id={listboxId}
              role="listbox"
              aria-label="搜索建议"
              className="max-h-60 overflow-y-auto"
            >
              {suggestionItems.map((item, index) => (
                <button
                  id={`${listboxId}-${index}`}
                  key={item}
                  type="button"
                  role="option"
                  aria-selected={activeSuggestionIndex === index}
                  tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleSuggestionClick(item)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted",
                    activeSuggestionIndex === index && "bg-muted",
                  )}
                >
                  <Search className="size-3.5 text-muted-foreground" aria-hidden />
                  <span className="truncate">{item}</span>
                </button>
              ))}
            </div>
          )}
        </PopoverContent>
      </Popover>
      {children}
    </form>
  );
}
