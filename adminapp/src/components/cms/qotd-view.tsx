import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Archive,
  AlertCircle,
  Calendar as CalendarIcon,
  CheckCircle2,
  Clock,
  Edit,
  Eye,
  Loader2,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  UserCheck,
  X,
} from "lucide-react"
import { Dialog } from "@base-ui/react/dialog"
import { Button } from "@/components/ui/button"
import { useToast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import {
  deleteQOTDSchedule,
  getQOTDCalendar,
  getQOTDScheduleDetail,
  type QOTDCalendarDay,
  type QOTDCalendarLevelSlot,
  type QOTDCalendarResponse,
  type QOTDLevelCatalogItem,
  type QOTDScheduleDetail,
  type QOTDSlotStatus,
} from "@/lib/api"
import { QOTDQuestionFormModal } from "./qotd-question-form-modal"

function formatGoLiveTime(isoStr?: string | null): string {
  if (!isoStr) return "9:00 AM IST"
  const dt = new Date(isoStr)
  if (Number.isNaN(dt.getTime())) return "9:00 AM IST"
  return dt.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }) + " IST"
}

function renderSlotStatusBadge(status?: QOTDSlotStatus, goLiveAt?: string | null) {
  if (status === "live") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-200">
        <Radio className="size-3 animate-pulse" />
        Live
      </span>
    )
  }
  if (status === "past") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
        <Archive className="size-3" />
        Past
      </span>
    )
  }
  if (status === "scheduled") {
    return (
      <span
        title={`Goes live at ${formatGoLiveTime(goLiveAt)}`}
        className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:bg-blue-950/80 dark:text-blue-200"
      >
        <Clock className="size-3" />
        Scheduled
      </span>
    )
  }
  return null
}

const DEFAULT_LEVELS_CATALOG: QOTDLevelCatalogItem[] = [
  { level: 1, label: "Level 1 (Grades 1-2)" },
  { level: 2, label: "Level 2 (Grades 3-4)" },
  { level: 3, label: "Level 3 (Grades 5-6)" },
  { level: 4, label: "Level 4 (Grades 7-8)" },
  { level: 5, label: "Level 5 (Grades 9-10)" },
  { level: 6, label: "Level 6 (Grades 11-12)" },
]

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function formatShortDate(dateStr: string): string {
  const date = parseLocalDate(dateStr)
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

function formatFullDate(dateStr: string): string {
  const date = parseLocalDate(dateStr)
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  })
}

function getTodayDateString(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function isPastNineAmIstForDate(dateStr: string): boolean {
  const cutoff = new Date(`${dateStr}T09:00:00+05:30`)
  if (Number.isNaN(cutoff.getTime())) return false
  return Date.now() >= cutoff.getTime()
}

function isDaySchedulingClosed(day: QOTDCalendarDay, todayStr: string): boolean {
  if (day.can_schedule === false) return true
  if (day.is_past) return true
  if (day.levels?.some((l) => l.is_live || (l.status ?? l.slot_status) === "live")) return true
  if (day.date === todayStr && isPastNineAmIstForDate(day.date)) return true
  return false
}

export function QOTDView() {
  const { toast } = useToast()

  // Current user permissions:
  // Only admins (is_superuser) and content team (content_creator / content_manager) can edit, replace, or delete already-scheduled slots.
  const currentUser = useMemo(() => {
    try {
      const userString = sessionStorage.getItem("admin-user") || localStorage.getItem("admin-user")
      return userString ? JSON.parse(userString) : null
    } catch {
      return null
    }
  }, [])

  const canManageScheduledSlots = Boolean(
    currentUser?.is_superuser ||
    currentUser?.role === "content_creator" ||
    currentUser?.role === "content_manager"
  )

  const [calendarData, setCalendarData] = useState<QOTDCalendarResponse | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [apiError, setApiError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<"all" | "needs_attention" | "all_done">("all")

  // Day Detail Drawer state
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  // 5-Question Form / Viewer Modal state
  const [slotModalOpen, setSlotModalOpen] = useState(false)
  const [slotModalMode, setSlotModalMode] = useState<"create" | "edit" | "view">("create")
  const [slotTargetDate, setSlotTargetDate] = useState<string>("")
  const [slotTargetLevel, setSlotTargetLevel] = useState<number>(1)
  const [slotTargetLevelLabel, setSlotTargetLevelLabel] = useState<string>("")
  const [slotTargetScheduleId, setSlotTargetScheduleId] = useState<number | null>(null)
  const [slotDetail, setSlotDetail] = useState<QOTDScheduleDetail | null>(null)
  const [isLoadingDetail, setIsLoadingDetail] = useState(false)

  // Delete confirmation dialog state
  const [deleteTarget, setDeleteTarget] = useState<{
    scheduleId: number
    date: string
    levelLabel: string
  } | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  const loadCalendar = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshing(true)
    else setIsLoading(true)
    setApiError(null)

    try {
      const data = await getQOTDCalendar()
      setCalendarData(data)
    } catch (err: any) {
      setApiError(err?.message || "Failed to load QOTD calendar.")
    } finally {
      setIsLoading(false)
      setIsRefreshing(false)
    }
  }, [])

  useEffect(() => {
    loadCalendar()
  }, [loadCalendar])

  const levelsCatalog = useMemo(
    () =>
      calendarData?.levels_catalog && calendarData.levels_catalog.length > 0
        ? calendarData.levels_catalog
        : DEFAULT_LEVELS_CATALOG,
    [calendarData]
  )

  const days = useMemo(() => calendarData?.days ?? [], [calendarData])

  const todayStr = calendarData?.today || getTodayDateString()

  const stats = useMemo(() => {
    const total = days.length
    const allDone = days.filter((d) => d.is_all_done || d.status === "all_done").length
    const partial = days.filter(
      (d) => d.status === "partial" && !isDaySchedulingClosed(d, todayStr)
    ).length
    const empty = days.filter(
      (d) => d.status === "empty" && !isDaySchedulingClosed(d, todayStr)
    ).length
    return { total, allDone, partial, empty }
  }, [days, todayStr])

  const filteredDays = useMemo(() => {
    if (statusFilter === "all_done") {
      return days.filter((d) => d.is_all_done || d.status === "all_done")
    }
    if (statusFilter === "needs_attention") {
      return days.filter(
        (d) => !d.is_all_done && d.status !== "all_done" && !isDaySchedulingClosed(d, todayStr)
      )
    }
    return days
  }, [days, statusFilter, todayStr])

  // Leading empty cells for weekday alignment when showing all days in a calendar grid
  const leadingEmptyCells = useMemo(() => {
    if (statusFilter !== "all" || filteredDays.length === 0) return 0
    return parseLocalDate(filteredDays[0].date).getDay()
  }, [filteredDays, statusFilter])

  const selectedDayObj: QOTDCalendarDay | null = useMemo(() => {
    if (!selectedDate) return null
    return days.find((d) => d.date === selectedDate) ?? null
  }, [days, selectedDate])

  // Merge levelsCatalog with day.levels so all 6 levels are always listed in order
  const selectedDayLevels: QOTDCalendarLevelSlot[] = useMemo(() => {
    if (!selectedDayObj) return []
    const byLevel = new Map<number, QOTDCalendarLevelSlot>()
    selectedDayObj.levels?.forEach((lvl) => byLevel.set(lvl.level, lvl))

    return levelsCatalog.map((cat) => {
      const existing = byLevel.get(cat.level)
      if (existing) return existing
      return {
        level: cat.level,
        label: cat.label,
        is_scheduled: false,
        schedule_id: null,
        scheduled_by: null,
        scheduled_by_type: null,
        question_count: 0,
      }
    })
  }, [selectedDayObj, levelsCatalog])

  const openCreateSlotModal = (date: string, level: number, levelLabel: string) => {
    setSlotModalMode("create")
    setSlotTargetDate(date)
    setSlotTargetLevel(level)
    setSlotTargetLevelLabel(levelLabel)
    setSlotTargetScheduleId(null)
    setSlotDetail(null)
    setIsLoadingDetail(false)
    setSlotModalOpen(true)
  }

  const openExistingSlotModal = async (
    mode: "view" | "edit",
    date: string,
    slot: QOTDCalendarLevelSlot
  ) => {
    if (!slot.schedule_id) return
    setSlotModalMode(mode)
    setSlotTargetDate(date)
    setSlotTargetLevel(slot.level)
    setSlotTargetLevelLabel(slot.label)
    setSlotTargetScheduleId(slot.schedule_id)
    setSlotDetail(null)
    setIsLoadingDetail(true)
    setSlotModalOpen(true)

    try {
      const detail = await getQOTDScheduleDetail(slot.schedule_id)
      setSlotDetail(detail)
    } catch (err: any) {
      toast(err?.message || "Failed to load scheduled slot details.", "error")
      setSlotModalOpen(false)
    } finally {
      setIsLoadingDetail(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setIsDeleting(true)
    try {
      await deleteQOTDSchedule(deleteTarget.scheduleId)
      toast(`Deleted ${deleteTarget.levelLabel} slot for ${deleteTarget.date}.`)
      setDeleteTarget(null)
      await loadCalendar(true)
    } catch (err: any) {
      toast(err?.message || "Failed to delete scheduled slot.", "error")
    } finally {
      setIsDeleting(false)
    }
  }

  const selectedDayClosed = useMemo(
    () => (selectedDayObj ? isDaySchedulingClosed(selectedDayObj, todayStr) : false),
    [selectedDayObj, todayStr]
  )

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-2xl font-semibold">Question of the Day (QOTD)</h2>
            {calendarData && (
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
                <CalendarIcon className="size-3.5 text-primary" />
                {formatShortDate(calendarData.start_date)} – {formatShortDate(calendarData.end_date)}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            1-month rolling schedule across 6 grade levels (5 MCQ questions per level per day).
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => loadCalendar(true)}
          disabled={isLoading || isRefreshing}
          className="gap-1.5"
        >
          <RefreshCw className={cn("size-3.5", isRefreshing && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Rolling Window
          </p>
          <p className="mt-2 text-2xl font-bold">{stats.total} days</p>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            All Done (6/6)
          </p>
          <p className="mt-2 text-2xl font-bold text-emerald-700 dark:text-emerald-400">
            {stats.allDone}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Partial (1–5/6)
          </p>
          <p className="mt-2 text-2xl font-bold text-amber-700 dark:text-amber-400">
            {stats.partial}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Empty (0/6)
          </p>
          <p className="mt-2 text-2xl font-bold text-rose-700 dark:text-rose-400">
            {stats.empty}
          </p>
        </div>
      </div>

      {/* Filter & Levels Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={statusFilter === "all" ? "default" : "outline"}
            onClick={() => setStatusFilter("all")}
          >
            All Days ({stats.total})
          </Button>
          <Button
            size="sm"
            variant={statusFilter === "needs_attention" ? "default" : "outline"}
            onClick={() => setStatusFilter("needs_attention")}
          >
            Needs Attention ({stats.partial + stats.empty})
          </Button>
          <Button
            size="sm"
            variant={statusFilter === "all_done" ? "default" : "outline"}
            onClick={() => setStatusFilter("all_done")}
          >
            All Done ({stats.allDone})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {levelsCatalog.map((lvl) => (
            <span key={lvl.level} className="inline-flex items-center gap-1">
              <span className="font-semibold text-foreground">L{lvl.level}:</span>
              <span>{lvl.label.replace(/^Level \d+\s*/, "")}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Error State */}
      {apiError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <span>{apiError}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => loadCalendar(true)}>
            Retry
          </Button>
        </div>
      )}

      {/* Loading State */}
      {isLoading ? (
        <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-20 text-muted-foreground">
          <Loader2 className="size-8 animate-spin text-primary" />
          <p className="mt-3 text-sm">Loading 1-month QOTD calendar...</p>
        </div>
      ) : filteredDays.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border bg-card py-16 text-center">
          <CalendarIcon className="size-10 text-muted-foreground/50" />
          <p className="mt-3 text-sm font-semibold">No dates match this filter</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Switch back to &quot;All Days&quot; to view the full 1-month rolling calendar.
          </p>
        </div>
      ) : (
        /* 1-Month Rolling Calendar Grid */
        <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
          {statusFilter === "all" && (
            <div className="hidden grid-cols-7 border-b bg-muted/40 lg:grid">
              {WEEKDAY_LABELS.map((dayName) => (
                <div
                  key={dayName}
                  className="px-3 py-2.5 text-center text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  {dayName}
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-px bg-border sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-7">
            {Array.from({ length: leadingEmptyCells }).map((_, idx) => (
              <div key={`empty-${idx}`} className="hidden bg-muted/20 lg:block" />
            ))}

            {filteredDays.map((day) => {
              const isToday = day.date === todayStr
              const isPast = Boolean(day.is_past)
              const schedulingClosed = isDaySchedulingClosed(day, todayStr)
              const isAllDone = day.is_all_done || day.status === "all_done"
              const isPartial = day.status === "partial"
              const scheduledLevels = day.levels?.filter((l) => l.is_scheduled) ?? []
              const remainingCount = day.remaining_levels?.length ?? 6 - day.scheduled_count

              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => setSelectedDate(day.date)}
                  className={cn(
                    "group flex min-h-[138px] flex-col justify-between p-3 text-left transition focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary cursor-pointer",
                    isPast
                      ? "bg-muted/35 opacity-80 hover:bg-muted/55 hover:opacity-100"
                      : "bg-card hover:bg-muted/40",
                    isToday && "ring-1 ring-inset ring-primary/40",
                    selectedDate === day.date && "ring-2 ring-inset ring-primary bg-primary/5"
                  )}
                >
                  {/* Card Top: Date + Status Badge */}
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className={cn("text-sm font-semibold", isPast ? "text-muted-foreground" : "text-foreground")}>
                          {formatShortDate(day.date)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-muted-foreground lg:hidden">
                          {WEEKDAY_LABELS[parseLocalDate(day.date).getDay()]}
                        </span>
                        {isToday && (
                          <span className="ml-1.5 inline-flex items-center rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                            Today
                          </span>
                        )}
                        {isPast && (
                          <span className="ml-1.5 inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            Past
                          </span>
                        )}
                      </div>

                      {isAllDone ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-200">
                          <CheckCircle2 className="size-3" />
                          All Done
                        </span>
                      ) : schedulingClosed ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                          <Lock className="size-3" />
                          {day.scheduled_count}/6
                        </span>
                      ) : isPartial ? (
                        <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-200">
                          {day.scheduled_count}/6
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-950/80 dark:text-rose-200">
                          0/6
                        </span>
                      )}
                    </div>

                    {/* Level status pills */}
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {levelsCatalog.map((cat) => {
                        const slot = day.levels?.find((l) => l.level === cat.level)
                        const scheduled = Boolean(slot?.is_scheduled)
                        return (
                          <span
                            key={cat.level}
                            title={
                              scheduled
                                ? `${cat.label} — Scheduled by ${slot?.scheduled_by || "JL"}`
                                : schedulingClosed
                                  ? `${cat.label} — Not scheduled (closed)`
                                  : `${cat.label} — Remaining`
                            }
                            className={cn(
                              "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold",
                              scheduled
                                ? slot?.scheduled_by_type === "teacher"
                                  ? "bg-teal-100 text-teal-800 dark:bg-teal-950/70 dark:text-teal-200"
                                  : "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200"
                                : schedulingClosed
                                  ? "border border-border bg-muted/40 text-muted-foreground"
                                  : "border border-dashed border-amber-400/70 bg-amber-50/40 text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/20 dark:text-amber-300"
                            )}
                          >
                            L{cat.level}
                          </span>
                        )
                      })}
                    </div>
                  </div>

                  {/* Card Bottom: Summary text */}
                  <div className="mt-3 text-[11px] text-muted-foreground">
                    {isAllDone ? (
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        All 6 levels scheduled
                      </span>
                    ) : schedulingClosed ? (
                      <span className="font-medium text-muted-foreground">
                        {isToday ? "Live today · Read-only" : "Archived · Read-only"}
                      </span>
                    ) : scheduledLevels.length > 0 ? (
                      <span>
                        <span className="font-medium text-amber-700 dark:text-amber-300">
                          {remainingCount} remaining
                        </span>
                        {" · "}
                        {scheduledLevels.map((s) => s.scheduled_by || "JL").slice(0, 2).join(", ")}
                        {scheduledLevels.length > 2 ? "…" : ""}
                      </span>
                    ) : (
                      <span className="text-rose-700 dark:text-rose-400">
                        All 6 levels remaining
                      </span>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Day Detail Drawer */}
      <Dialog.Root
        open={Boolean(selectedDate && selectedDayObj)}
        onOpenChange={(open) => {
          if (!open) setSelectedDate(null)
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px] animate-in fade-in duration-200" />
          <Dialog.Viewport className="fixed inset-0 z-40 flex justify-end">
            <Dialog.Popup className="flex h-full w-full max-w-lg flex-col border-l bg-card shadow-2xl animate-in slide-in-from-right duration-200">
              {selectedDayObj && (
                <>
                  {/* Drawer Header */}
                  <div className="flex items-start justify-between gap-3 border-b bg-muted/30 px-5 py-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Dialog.Title className="text-lg font-semibold">
                          {formatFullDate(selectedDayObj.date)}
                        </Dialog.Title>
                        {selectedDayObj.is_past ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                            <Archive className="size-3" />
                            History (Read-only)
                          </span>
                        ) : selectedDayClosed ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-200">
                            <Lock className="size-3" />
                            Live Today (Read-only)
                          </span>
                        ) : selectedDayObj.can_teacher_schedule === false &&
                          selectedDayObj.can_admin_schedule === true ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-200">
                            Teacher window closed (Admin only)
                          </span>
                        ) : null}
                      </div>
                      <Dialog.Description className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{selectedDayObj.date}</span>
                        <span>•</span>
                        {selectedDayObj.is_all_done || selectedDayObj.status === "all_done" ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="size-3.5" />
                            All Done (6/6 levels)
                          </span>
                        ) : selectedDayClosed ? (
                          <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                            <Lock className="size-3.5" />
                            {selectedDayObj.scheduled_count}/6 scheduled · Scheduling closed (9:00 AM IST cutoff passed)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                            <Clock className="size-3.5" />
                            {selectedDayObj.scheduled_count}/6 scheduled •{" "}
                            {6 - selectedDayObj.scheduled_count} remaining
                          </span>
                        )}
                      </Dialog.Description>
                    </div>

                    <Dialog.Close
                      render={
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close drawer">
                          <X className="size-4" />
                        </Button>
                      }
                    />
                  </div>

                  {/* Drawer Body: All 6 Levels */}
                  <div className="flex-1 space-y-3 overflow-y-auto p-5">
                    {selectedDayLevels.map((slot) => {
                      const isScheduled = slot.is_scheduled && slot.schedule_id !== null
                      const isTeacher = slot.scheduled_by_type === "teacher"
                      const levelStatus = slot.status ?? slot.slot_status
                      const canScheduleDay = !selectedDayClosed
                      const isLiveSlot = Boolean(slot.is_live || levelStatus === "live")
                      const isPastSlot = Boolean(levelStatus === "past" || selectedDayObj.is_past)
                      const canEditSlot =
                        canManageScheduledSlots &&
                        !selectedDayClosed &&
                        !isLiveSlot &&
                        !isPastSlot &&
                        (slot.can_edit !== undefined
                          ? slot.can_edit
                          : levelStatus === "scheduled")

                    return (
                    <div
                      key={slot.level}
                      className={cn(
                        "rounded-xl border p-4 transition",
                        isScheduled
                          ? "border-border bg-background"
                          : canScheduleDay
                            ? "border-dashed border-amber-300 bg-amber-50/30 dark:border-amber-800/70 dark:bg-amber-950/15"
                            : "border-border bg-muted/25 opacity-75"
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {slot.label}
                            </span>
                            {isScheduled ? (
                              <>
                                {renderSlotStatusBadge(levelStatus, slot.go_live_at)}
                                <span className="inline-flex items-center rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200">
                                  {slot.question_count || 5} Questions
                                </span>
                              </>
                            ) : (
                              <span
                                className={cn(
                                  "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold",
                                  canScheduleDay
                                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200"
                                    : "bg-muted text-muted-foreground"
                                )}
                              >
                                {canScheduleDay ? "Remaining" : "Not Scheduled"}
                              </span>
                            )}
                          </div>

                          {isScheduled ? (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
                                  isTeacher
                                    ? "bg-teal-100 text-teal-800 dark:bg-teal-950/70 dark:text-teal-200"
                                    : "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200"
                                )}
                              >
                                <UserCheck className="size-3" />
                                Scheduled by {slot.scheduled_by || "JL"}
                              </span>
                                { levelStatus === "scheduled" && (
                                  <span className="text-[11px] text-muted-foreground">
                                    Goes live {formatGoLiveTime(slot.go_live_at)}
                                  </span>
                                )}
                            </div>
                          ) : (
                            <p className="mt-1.5 text-xs text-muted-foreground">
                              {canScheduleDay
                                ? "No questions scheduled yet for this level."
                                : selectedDayObj.is_past
                                  ? "Scheduling is closed for past dates."
                                  : "Scheduling closed after 9:00 AM IST."}
                            </p>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isScheduled ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  openExistingSlotModal("view", selectedDayObj.date, slot)
                                }
                                className="h-8 gap-1 px-2.5 text-xs"
                              >
                                <Eye className="size-3.5" />
                                View
                              </Button>
                              {isLiveSlot ? (
                                <span
                                  title="Live questions cannot be edited or deleted"
                                  className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-1 text-[11px] font-medium text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200"
                                >
                                  <Lock className="size-3" />
                                  Live · Read-only
                                </span>
                              ) : isPastSlot ? (
                                <span className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                                  <Lock className="size-3" />
                                  Ended · Read-only
                                </span>
                              ) : null}
                              {canEditSlot && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      openExistingSlotModal("edit", selectedDayObj.date, slot)
                                    }
                                    className="h-8 gap-1 px-2.5 text-xs"
                                  >
                                    <Edit className="size-3.5" />
                                    Edit
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    onClick={() =>
                                      slot.schedule_id &&
                                      setDeleteTarget({
                                        scheduleId: slot.schedule_id,
                                        date: selectedDayObj.date,
                                        levelLabel: slot.label,
                                      })
                                    }
                                    className="h-8 gap-1 px-2.5 text-xs"
                                  >
                                    <Trash2 className="size-3.5" />
                                    Delete
                                  </Button>
                                </>
                              )}
                            </>
                          ) : canScheduleDay ? (
                            <Button
                              size="sm"
                              onClick={() =>
                                openCreateSlotModal(
                                  selectedDayObj.date,
                                  slot.level,
                                  slot.label
                                )
                              }
                              className="h-8 gap-1.5 text-xs"
                            >
                              <Plus className="size-3.5" />
                              Schedule 5 Questions
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    )
                    })}
                  </div>
                </>
              )}
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 5-Question Form / View Modal */}
      <QOTDQuestionFormModal
        open={slotModalOpen}
        onOpenChange={setSlotModalOpen}
        mode={slotModalMode}
        date={slotTargetDate}
        level={slotTargetLevel}
        levelLabel={slotTargetLevelLabel}
        scheduleId={slotTargetScheduleId}
        initialDetail={slotDetail}
        isLoadingDetail={isLoadingDetail}
        canManage={canManageScheduledSlots}
        onSwitchToEdit={() => setSlotModalMode("edit")}
        onSaved={() => {
          loadCalendar(true)
        }}
      />

      {/* Delete Confirmation Modal */}
      <Dialog.Root
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteTarget(null)
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50 animate-in fade-in duration-200" />
          <Dialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <Dialog.Popup className="w-full max-w-md rounded-xl border bg-card p-6 shadow-xl animate-in fade-in zoom-in-95 duration-200">
              <Dialog.Title className="text-lg font-semibold">Delete Scheduled Slot</Dialog.Title>
              <Dialog.Description className="mt-2 text-sm text-muted-foreground">
                Are you sure you want to delete the 5 scheduled QOTD questions for{" "}
                <span className="font-semibold text-foreground">{deleteTarget?.levelLabel}</span> on{" "}
                <span className="font-semibold text-foreground">{deleteTarget?.date}</span>? This
                action cannot be undone.
              </Dialog.Description>

              <div className="mt-6 flex justify-end gap-2">
                <Dialog.Close
                  render={
                    <Button type="button" variant="outline" disabled={isDeleting}>
                      Cancel
                    </Button>
                  }
                />
                <Button
                  type="button"
                  variant="destructive"
                  disabled={isDeleting}
                  onClick={handleConfirmDelete}
                  className="gap-1.5"
                >
                  {isDeleting && <Loader2 className="size-4 animate-spin" />}
                  Delete Slot
                </Button>
              </div>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
