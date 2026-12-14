import { useEffect, useRef, useState } from "react"
import {
  CheckCircle2,
  Edit,
  Image as ImageIcon,
  Link as LinkIcon,
  Loader2,
  Lock,
  Trash2,
  UploadCloud,
  X,
  AlertCircle,
} from "lucide-react"
import { Dialog } from "@base-ui/react/dialog"
import { Button } from "@/components/ui/button"
import { useToast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import {
  createQOTDSchedule,
  updateQOTDSchedule,
  type QOTDQuestionPayload,
  type QOTDScheduleDetail,
} from "@/lib/api"

type OptionDraft = {
  option_text: string
  is_correct: boolean
  explanation: string
}

type QuestionDraft = {
  question_text: string
  explanation: string
  image_url: string
  imageFile: File | null
  imagePreviewUrl: string | null
  imageMode: "upload" | "url"
  options: OptionDraft[]
}

const OPTION_LETTERS = ["A", "B", "C", "D"] as const

function createEmptyQuestionDraft(): QuestionDraft {
  return {
    question_text: "",
    explanation: "",
    image_url: "",
    imageFile: null,
    imagePreviewUrl: null,
    imageMode: "upload",
    options: [
      { option_text: "", is_correct: true, explanation: "" },
      { option_text: "", is_correct: false, explanation: "" },
      { option_text: "", is_correct: false, explanation: "" },
      { option_text: "", is_correct: false, explanation: "" },
    ],
  }
}

function createInitialDrafts(detail?: QOTDScheduleDetail | null): QuestionDraft[] {
  if (!detail || !detail.questions || detail.questions.length === 0) {
    return Array.from({ length: 5 }, () => createEmptyQuestionDraft())
  }

  const sorted = [...detail.questions].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  return Array.from({ length: 5 }, (_, idx) => {
    const q = sorted[idx]
    if (!q) return createEmptyQuestionDraft()

    const existingImageUrl = q.image_url || ""
    const existingDisplay = q.image_display || q.image || q.image_url || null

    const opts: OptionDraft[] = Array.from({ length: 4 }, (_, optIdx) => {
      const o = q.options?.[optIdx]
      return {
        option_text: o?.option_text || "",
        is_correct: Boolean(o?.is_correct),
        explanation: o?.explanation || "",
      }
    })

    // Ensure at least one option is marked correct if none came back
    if (!opts.some((o) => o.is_correct)) {
      opts[0].is_correct = true
    }

    return {
      question_text: q.question_text || "",
      explanation: q.explanation || "",
      image_url: existingImageUrl,
      imageFile: null,
      imagePreviewUrl: existingDisplay,
      imageMode: existingImageUrl ? "url" : "upload",
      options: opts,
    }
  })
}

function isQuestionValid(q: QuestionDraft): boolean {
  if (!q.question_text.trim()) return false
  if (q.options.length !== 4) return false
  if (q.options.some((o) => !o.option_text.trim())) return false
  const correctCount = q.options.filter((o) => o.is_correct).length
  return correctCount === 1
}

export interface QOTDQuestionFormModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: "create" | "edit" | "view"
  date: string
  level: number
  levelLabel: string
  scheduleId?: number | null
  initialDetail?: QOTDScheduleDetail | null
  isLoadingDetail?: boolean
  canManage: boolean
  onSwitchToEdit?: () => void
  onSaved: () => void
}

export function QOTDQuestionFormModal({
  open,
  onOpenChange,
  mode,
  date,
  level,
  levelLabel,
  scheduleId,
  initialDetail,
  isLoadingDetail = false,
  canManage,
  onSwitchToEdit,
  onSaved,
}: QOTDQuestionFormModalProps) {
  const { toast } = useToast()
  const [drafts, setDrafts] = useState<QuestionDraft[]>(() => createInitialDrafts(initialDetail))
  const [submitting, setSubmitting] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const cardRefs = useRef<(HTMLDivElement | null)[]>([])
  const objectUrlsRef = useRef<string[]>([])

  // Re-initialize drafts when modal opens or detail/mode changes
  useEffect(() => {
    if (!open) return
    setValidationError(null)
    setDrafts(createInitialDrafts(mode === "create" ? null : initialDetail))
  }, [open, mode, initialDetail])

  // Revoke created object URLs on unmount
  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      objectUrlsRef.current = []
    }
  }, [])

  const updateQuestion = (qIndex: number, updater: (prev: QuestionDraft) => QuestionDraft) => {
    setDrafts((prev) => prev.map((item, idx) => (idx === qIndex ? updater(item) : item)))
  }

  const handleFileChange = (qIndex: number, file: File | null) => {
    if (!file) return
    const previewUrl = URL.createObjectURL(file)
    objectUrlsRef.current.push(previewUrl)
    updateQuestion(qIndex, (q) => ({
      ...q,
      imageFile: file,
      imagePreviewUrl: previewUrl,
      image_url: "",
    }))
  }

  const handleClearImage = (qIndex: number) => {
    updateQuestion(qIndex, (q) => ({
      ...q,
      imageFile: null,
      imagePreviewUrl: null,
      image_url: "",
    }))
  }

  const handleOptionChange = (
    qIndex: number,
    optIndex: number,
    field: "option_text" | "explanation",
    value: string
  ) => {
    updateQuestion(qIndex, (q) => ({
      ...q,
      options: q.options.map((opt, idx) => (idx === optIndex ? { ...opt, [field]: value } : opt)),
    }))
  }

  const handleSelectCorrectOption = (qIndex: number, optIndex: number) => {
    updateQuestion(qIndex, (q) => ({
      ...q,
      options: q.options.map((opt, idx) => ({ ...opt, is_correct: idx === optIndex })),
    }))
  }

  const scrollToQuestion = (qIndex: number) => {
    cardRefs.current[qIndex]?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setValidationError(null)

    for (let i = 0; i < drafts.length; i++) {
      const q = drafts[i]
      if (!q.question_text.trim()) {
        setValidationError(`Question ${i + 1}: Please enter the question text.`)
        scrollToQuestion(i)
        return
      }
      const emptyOptIdx = q.options.findIndex((o) => !o.option_text.trim())
      if (emptyOptIdx !== -1) {
        setValidationError(
          `Question ${i + 1}: Option ${OPTION_LETTERS[emptyOptIdx]} text is required.`
        )
        scrollToQuestion(i)
        return
      }
      const correctCount = q.options.filter((o) => o.is_correct).length
      if (correctCount !== 1) {
        setValidationError(`Question ${i + 1}: Exactly 1 option must be marked as correct.`)
        scrollToQuestion(i)
        return
      }
    }

    const questionsPayload: QOTDQuestionPayload[] = drafts.map((q) => ({
      question_text: q.question_text.trim(),
      image_url: !q.imageFile && q.image_url.trim() ? q.image_url.trim() : undefined,
      explanation: q.explanation.trim() || undefined,
      options: q.options.map((o) => ({
        option_text: o.option_text.trim(),
        is_correct: o.is_correct,
        explanation: o.explanation.trim() || undefined,
      })),
    }))

    const images = drafts.map((q) => q.imageFile)

    setSubmitting(true)
    try {
      if (mode === "edit" && scheduleId) {
        await updateQOTDSchedule(scheduleId, {
          scheduled_date: date,
          level,
          questions: questionsPayload,
          images,
        })
        toast(`Updated 5 questions for ${levelLabel} on ${date}.`)
      } else {
        await createQOTDSchedule({
          scheduled_date: date,
          level,
          questions: questionsPayload,
          images,
        })
        toast(`Scheduled 5 questions for ${levelLabel} on ${date}.`)
      }
      onSaved()
      onOpenChange(false)
    } catch (err: any) {
      const msg = err?.message || "Failed to save QOTD questions."
      setValidationError(msg)
      toast(msg, "error")
    } finally {
      setSubmitting(false)
    }
  }

  const detailStatus = initialDetail?.status ?? initialDetail?.slot_status
  const isLiveSlot = Boolean(initialDetail?.is_live || detailStatus === "live")
  const isPastSlot = Boolean(detailStatus === "past")
  const canEditCurrentSlot =
    canManage &&
    !isLiveSlot &&
    !isPastSlot &&
    (initialDetail?.can_edit !== undefined
      ? initialDetail.can_edit
      : detailStatus === "scheduled")
  const completedCount = drafts.filter(isQuestionValid).length

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] animate-in fade-in duration-200" />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
          <Dialog.Popup className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-5 py-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Dialog.Title className="text-lg font-semibold">
                    {mode === "view"
                      ? "View Scheduled QOTD"
                      : mode === "edit"
                        ? "Edit Scheduled QOTD"
                        : "Schedule 5 Questions"}
                  </Dialog.Title>
                  <span className="inline-flex items-center rounded-md bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                    {levelLabel}
                  </span>
                  <span className="inline-flex items-center rounded-md border bg-background px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                    {date}
                  </span>
                  {mode !== "create" && detailStatus && (
                    <span
                      className={cn(
                        "inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-semibold",
                        detailStatus === "live"
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200"
                          : detailStatus === "past"
                            ? "bg-muted text-muted-foreground"
                            : "bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-200"
                      )}
                    >
                      {detailStatus === "live"
                        ? "Live"
                        : detailStatus === "past"
                          ? "Past"
                          : "Scheduled"}
                    </span>
                  )}
                  {mode !== "create" && initialDetail?.scheduled_by_display && (
                    <span
                      className={cn(
                        "inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-semibold",
                        initialDetail.scheduled_by_type === "jl"
                          ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200"
                          : "bg-teal-100 text-teal-800 dark:bg-teal-950/70 dark:text-teal-200"
                      )}
                    >
                      Scheduled by {initialDetail.scheduled_by_display}
                    </span>
                  )}
                </div>
                <Dialog.Description className="mt-1 text-xs text-muted-foreground">
                  {mode === "view"
                    ? "Review the 5 scheduled MCQ questions, options, and explanations for this slot."
                    : "Each scheduled slot requires 5 MCQ questions with 4 options and 1 correct answer."}
                </Dialog.Description>
              </div>

              <div className="flex items-center gap-2">
                {mode === "view" && canEditCurrentSlot && onSwitchToEdit && (
                    <Button type="button" size="sm" onClick={onSwitchToEdit} className="gap-1.5">
                      <Edit className="size-3.5" />
                      Edit Questions
                    </Button>
                  )}
                <Dialog.Close
                  render={
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Close">
                      <X className="size-4" />
                    </Button>
                  }
                />
              </div>
            </div>

            {/* Quick Question Stepper Bar */}
            {!isLoadingDetail && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-background/60 px-5 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-medium text-muted-foreground">Jump to:</span>
                  {drafts.map((q, idx) => {
                    const valid = isQuestionValid(q)
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => scrollToQuestion(idx)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition hover:bg-muted cursor-pointer",
                          mode !== "view" && valid
                            ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                            : "border-border bg-card text-foreground"
                        )}
                      >
                        {mode !== "view" && (
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              valid ? "bg-emerald-500" : "bg-amber-500"
                            )}
                          />
                        )}
                        Q{idx + 1}
                      </button>
                    )
                  })}
                </div>
                {mode !== "view" && (
                  <span className="text-xs font-medium text-muted-foreground">
                    {completedCount}/5 questions ready
                  </span>
                )}
              </div>
            )}

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5">
              {isLoadingDetail ? (
                <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                  <Loader2 className="size-7 animate-spin text-primary" />
                  <p className="mt-3 text-sm">Loading scheduled questions...</p>
                </div>
              ) : mode === "view" ? (
                <div className="space-y-5">
                  {(isLiveSlot || isPastSlot) && (
                    <div
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium",
                        isLiveSlot
                          ? "border-emerald-300 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                          : "border-border bg-muted/40 text-muted-foreground"
                      )}
                    >
                      <Lock className="size-4 shrink-0" />
                      <span>
                        {isLiveSlot
                          ? "This QOTD slot is currently live for learners and is locked (read-only)."
                          : "This QOTD slot has ended and is archived in read-only mode."}
                      </span>
                    </div>
                  )}
                  {drafts.map((q, qIdx) => (
                    <div
                      key={qIdx}
                      ref={(el) => {
                        cardRefs.current[qIdx] = el
                      }}
                      className="rounded-xl border bg-background p-4 sm:p-5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-semibold">
                          Question {qIdx + 1}
                        </span>
                      </div>

                      <p className="mt-3 text-sm font-medium leading-relaxed">{q.question_text}</p>

                      {q.imagePreviewUrl && (
                        <div className="mt-3">
                          <img
                            src={q.imagePreviewUrl}
                            alt={`Question ${qIdx + 1}`}
                            className="max-h-52 rounded-lg border object-contain bg-muted/20"
                          />
                        </div>
                      )}

                      <div className="mt-4 grid gap-2 sm:grid-cols-2">
                        {q.options.map((opt, optIdx) => (
                          <div
                            key={optIdx}
                            className={cn(
                              "rounded-lg border p-3 text-sm",
                              opt.is_correct
                                ? "border-emerald-400 bg-emerald-50/70 dark:border-emerald-700 dark:bg-emerald-950/40"
                                : "border-border bg-card"
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium">
                                {OPTION_LETTERS[optIdx]}. {opt.option_text}
                              </span>
                              {opt.is_correct && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 className="size-3.5" />
                                  Correct
                                </span>
                              )}
                            </div>
                            {opt.explanation && (
                              <p className="mt-1 text-xs text-muted-foreground">
                                {opt.explanation}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>

                      {q.explanation && (
                        <div className="mt-3 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">Explanation: </span>
                          {q.explanation}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <form id="qotd-5q-form" onSubmit={handleSubmit} className="space-y-6">
                  {validationError && (
                    <div className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                      <AlertCircle className="mt-0.5 size-4 shrink-0" />
                      <span>{validationError}</span>
                    </div>
                  )}

                  {drafts.map((q, qIdx) => {
                    const valid = isQuestionValid(q)
                    return (
                      <div
                        key={qIdx}
                        ref={(el) => {
                          cardRefs.current[qIdx] = el
                        }}
                        className="rounded-xl border bg-background p-4 sm:p-5 shadow-xs"
                      >
                        <div className="mb-4 flex items-center justify-between gap-2 border-b pb-3">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center rounded-md bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                              Question {qIdx + 1} of 5
                            </span>
                            {valid ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="size-3.5" />
                                Ready
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">Incomplete</span>
                            )}
                          </div>
                        </div>

                        {/* Question Text */}
                        <div className="space-y-4">
                          <div>
                            <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              Question Text <span className="text-destructive">*</span>
                            </label>
                            <textarea
                              rows={2}
                              value={q.question_text}
                              onChange={(e) =>
                                updateQuestion(qIdx, (prev) => ({
                                  ...prev,
                                  question_text: e.target.value,
                                }))
                              }
                              placeholder={`Enter question ${qIdx + 1}...`}
                              className="mt-1.5 w-full rounded-lg border bg-card p-3 text-sm outline-none focus:border-primary"
                            />
                          </div>

                          {/* Optional Image (Upload or URL) */}
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                Optional Image
                              </span>
                              <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateQuestion(qIdx, (prev) => ({
                                      ...prev,
                                      imageMode: "upload",
                                    }))
                                  }
                                  className={cn(
                                    "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer",
                                    q.imageMode === "upload"
                                      ? "bg-card text-foreground shadow-xs"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  <UploadCloud className="size-3" />
                                  Upload File
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateQuestion(qIdx, (prev) => ({
                                      ...prev,
                                      imageMode: "url",
                                    }))
                                  }
                                  className={cn(
                                    "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer",
                                    q.imageMode === "url"
                                      ? "bg-card text-foreground shadow-xs"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  <LinkIcon className="size-3" />
                                  Image URL
                                </button>
                              </div>
                            </div>

                            <div className="mt-2">
                              {q.imageMode === "upload" ? (
                                <div className="flex flex-wrap items-center gap-3">
                                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed bg-card px-3.5 py-2 text-xs font-medium text-muted-foreground transition hover:border-primary hover:text-foreground">
                                    <ImageIcon className="size-4" />
                                    <span>
                                      {q.imageFile ? q.imageFile.name : `Choose image_${qIdx} file`}
                                    </span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) =>
                                        handleFileChange(qIdx, e.target.files?.[0] ?? null)
                                      }
                                    />
                                  </label>
                                  {(q.imageFile || q.imagePreviewUrl) && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleClearImage(qIdx)}
                                      className="h-8 gap-1 text-xs text-destructive hover:text-destructive"
                                    >
                                      <Trash2 className="size-3.5" />
                                      Remove
                                    </Button>
                                  )}
                                </div>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <input
                                    type="url"
                                    value={q.image_url}
                                    onChange={(e) => {
                                      const val = e.target.value
                                      updateQuestion(qIdx, (prev) => ({
                                        ...prev,
                                        imageFile: null,
                                        image_url: val,
                                        imagePreviewUrl: val.trim() || null,
                                      }))
                                    }}
                                    placeholder="https://example.com/image.png"
                                    className="h-9 w-full rounded-lg border bg-card px-3 text-sm outline-none focus:border-primary"
                                  />
                                  {q.image_url && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleClearImage(qIdx)}
                                      className="shrink-0 text-xs text-destructive"
                                    >
                                      Clear
                                    </Button>
                                  )}
                                </div>
                              )}

                              {q.imagePreviewUrl && (
                                <div className="mt-2.5">
                                  <img
                                    src={q.imagePreviewUrl}
                                    alt={`Question ${qIdx + 1} preview`}
                                    className="max-h-36 rounded-lg border object-contain bg-muted/20"
                                  />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Options (4 options, 1 radio for is_correct) */}
                          <div>
                            <div className="mb-2 flex items-center justify-between">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                4 Options (Select 1 Correct Answer) <span className="text-destructive">*</span>
                              </span>
                            </div>

                            <div className="space-y-2.5">
                              {q.options.map((opt, optIdx) => (
                                <div
                                  key={optIdx}
                                  className={cn(
                                    "rounded-lg border p-3 transition",
                                    opt.is_correct
                                      ? "border-emerald-400 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-950/25"
                                      : "border-border bg-card"
                                  )}
                                >
                                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                    <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-semibold">
                                      <input
                                        type="radio"
                                        name={`qotd_correct_${qIdx}`}
                                        checked={opt.is_correct}
                                        onChange={() => handleSelectCorrectOption(qIdx, optIdx)}
                                        className="size-4 accent-emerald-600 cursor-pointer"
                                      />
                                      <span className="w-16">
                                        Option {OPTION_LETTERS[optIdx]}
                                      </span>
                                    </label>

                                    <input
                                      type="text"
                                      value={opt.option_text}
                                      onChange={(e) =>
                                        handleOptionChange(
                                          qIdx,
                                          optIdx,
                                          "option_text",
                                          e.target.value
                                        )
                                      }
                                      placeholder={`Option ${OPTION_LETTERS[optIdx]} text...`}
                                      className="h-9 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus:border-primary"
                                    />

                                    <input
                                      type="text"
                                      value={opt.explanation}
                                      onChange={(e) =>
                                        handleOptionChange(
                                          qIdx,
                                          optIdx,
                                          "explanation",
                                          e.target.value
                                        )
                                      }
                                      placeholder="Option explanation (optional)"
                                      className="h-9 flex-1 rounded-md border bg-background px-3 text-xs outline-none focus:border-primary"
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Overall Question Explanation */}
                          <div>
                            <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              Question Explanation (Optional)
                            </label>
                            <input
                              type="text"
                              value={q.explanation}
                              onChange={(e) =>
                                updateQuestion(qIdx, (prev) => ({
                                  ...prev,
                                  explanation: e.target.value,
                                }))
                              }
                              placeholder="Explain why the correct answer is right..."
                              className="mt-1.5 h-9 w-full rounded-lg border bg-card px-3 text-sm outline-none focus:border-primary"
                            />
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </form>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 border-t bg-muted/20 px-5 py-3.5">
              <div className="text-xs text-muted-foreground">
                {mode !== "view" && "All 5 questions & 4 options per question are required."}
              </div>
              <div className="flex items-center gap-2">
                <Dialog.Close
                  render={
                    <Button type="button" variant="outline">
                      {mode === "view" ? "Close" : "Cancel"}
                    </Button>
                  }
                />
                {mode !== "view" && (
                  <Button type="submit" form="qotd-5q-form" disabled={submitting} className="gap-1.5">
                    {submitting && <Loader2 className="size-4 animate-spin" />}
                    {mode === "edit" ? "Save Changes" : "Schedule 5 Questions"}
                  </Button>
                )}
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
