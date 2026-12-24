import { useCallback, useEffect, useState } from "react"
import { Download, Loader2, Mail, PlayCircle, RotateCcw, Send, Square, X } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, fmtDate, recentPeriods, type GstPeriod } from "@/lib/api"
import { cn } from "@/lib/utils"
import { ClientEmailDialog, render, TemplateDialog, type Email } from "./EmailDraft"

type ReturnStatus = { filed: boolean; status: string; dof?: string | null }
type State = "not_filed" | "not_checked" | "filed"
type ReportRow = {
  id: number
  name: string
  gstin: string
  email: string
  phone: string
  operator_name: string
  operator_email: string | null
  operator_phone: string | null
  mine: number
  fetched_at: string | null
  emailed_at: string | null
  state: State
  gstr1: ReturnStatus | null
  gstr3b: ReturnStatus | null
}
type Report = { period: GstPeriod; rows: ReportRow[]; mail_enabled: boolean }
type Job = {
  running: boolean
  period: GstPeriod
  total: number
  done: number
  saved: number
  failed: { gstin: string; name: string; error: string }[]
  current: string | null
  error: string | null
  started_by: string
  finished_at: string | null
} | null

const STATES: { key: State; label: string; dot: string }[] = [
  { key: "not_filed", label: "Not filed", dot: "bg-rose-500" },
  { key: "not_checked", label: "Not checked", dot: "bg-slate-300" },
  { key: "filed", label: "Filed", dot: "bg-emerald-500" },
]

function StatusCell({ s }: { s: ReturnStatus | null }) {
  if (!s) return <span className="text-xs text-muted-foreground">Not checked</span>
  return (
    <span
      className={cn(
        "inline-flex flex-col rounded-md px-1.5 py-0.5 text-xs font-medium sm:flex-row sm:items-center sm:gap-1.5",
        s.filed ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-rose-500/10 text-rose-700 dark:text-rose-400",
      )}
    >
      {s.filed ? "Filed" : s.status}
      {s.dof && <span className="font-normal tabular-nums opacity-80">{s.dof}</span>}
    </span>
  )
}

function downloadReport(report: Report, rows: ReportRow[]) {
  const label = (s: ReturnStatus | null) => (s ? (s.filed ? `Filed ${s.dof ?? ""}`.trim() : s.status) : "Not checked")
  const head = ["Client", "GSTIN", "Operator", "Status", `GSTR-1 ${report.period.label}`, `GSTR-3B ${report.period.label}`, "Checked"]
  const lines = rows.map((r) => [r.name, r.gstin, r.operator_name, STATES.find((s) => s.key === r.state)!.label, label(r.gstr1), label(r.gstr3b), r.fetched_at ?? ""])
  const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n")
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
  a.download = `gst_report_${report.period.key}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function GstReport({ onOpen }: { onOpen: (clientId: number) => void }) {
  const periods = recentPeriods()
  const [period, setPeriod] = useState(periods[0].value)
  const [report, setReport] = useState<Report | null>(null)
  const [filter, setFilter] = useState<State | "all">("all")
  const [mineOnly, setMineOnly] = useState(false)
  const [job, setJob] = useState<Job>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [draft, setDraft] = useState<Email | null>(null)
  const [overrides, setOverrides] = useState<Record<number, Email>>({})
  const [templateOpen, setTemplateOpen] = useState(false)
  const [editing, setEditing] = useState<ReportRow | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [sending, setSending] = useState(false)

  const loadReport = useCallback(() => {
    api.get<Report>(`/tools/gst/report?period=${period}`).then(setReport).catch((e) => toast.error(e.message))
  }, [period])
  useEffect(loadReport, [loadReport])

  useEffect(() => {
    api.get<Job>("/tools/gst/bulk").then(setJob).catch(() => {})
  }, [])

  useEffect(() => {
    if (!job?.running) return
    const t = setInterval(async () => {
      try {
        const j = await api.get<Job>("/tools/gst/bulk")
        setJob(j)
        loadReport()
        if (j && !j.running) {
          if (j.error) toast.error(j.error)
          else toast.success(`Fetched ${j.saved} of ${j.total} client(s)${j.failed.length ? ` · ${j.failed.length} failed` : ""}`)
        }
      } catch {
        /* keep polling */
      }
    }, 2000)
    return () => clearInterval(t)
  }, [job?.running, loadReport])

  const start = async (gstins?: string[]) => {
    try {
      setJob(await api.post<Job>("/tools/gst/bulk", { period: gstins ? job?.period.key : period, gstins }))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const cancel = () => api.post<Job>("/tools/gst/bulk/cancel").then(setJob).catch((e) => toast.error(e.message))

  const scoped = (report?.rows ?? []).filter((r) => !mineOnly || r.mine)
  const rows = scoped.filter((r) => filter === "all" || r.state === filter)
  const count = (s: State) => scoped.filter((r) => r.state === s).length
  const running = !!job?.running

  const periodLabel = report?.period.label ?? ""
  const selectable = rows.filter((r) => r.email)
  const allOn = selectable.length > 0 && selectable.every((r) => selected.has(r.id))
  const someOn = selectable.some((r) => selected.has(r.id))
  const recipients = (report?.rows ?? []).filter((r) => r.email && selected.has(r.id))
  const emailFor = (r: ReportRow) => render(overrides[r.id] ?? draft!, r, periodLabel)

  const toggle = (id: number, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s)
      if (on) n.add(id)
      else n.delete(id)
      return n
    })
  const toggleAll = (on: boolean) =>
    setSelected((s) => {
      const n = new Set(s)
      for (const r of selectable) {
        if (on) n.add(r.id)
        else n.delete(r.id)
      }
      return n
    })

  const startDraft = (t: Email) => {
    setDraft(t)
    if (!recipients.length) setSelected(new Set(scoped.filter((r) => r.email && r.state === "not_filed").map((r) => r.id)))
  }
  const endDraft = () => {
    setDraft(null)
    setOverrides({})
  }

  const send = async () => {
    setSending(true)
    try {
      const r = await api.post<{ sent: number; failed: { client_id: number; name: string; error: string }[] }>("/tools/gst/email", {
        messages: recipients.map((row) => ({ client_id: row.id, ...emailFor(row) })),
      })
      if (r.sent) toast.success(`Sent ${r.sent} email(s)`)
      if (r.failed.length) {
        toast.error(`${r.failed.length} email(s) not sent`, { description: r.failed.slice(0, 5).map((f) => `${f.name}: ${f.error}`).join("\n") })
        setSelected(new Set(r.failed.map((f) => f.client_id)))
      } else {
        setSelected(new Set())
        endDraft()
      }
      loadReport()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSending(false)
      setConfirming(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Select value={period} onValueChange={(v) => v && setPeriod(v as string)} items={periods}>
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {periods.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" className="size-4 accent-primary" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
            Only my clients
          </label>
          <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
            <Button variant="outline" disabled={!report?.rows.length} onClick={() => setTemplateOpen(true)}>
              <Mail /> Draft email
            </Button>
            <Button variant="outline" disabled={!rows.length} onClick={() => report && downloadReport(report, rows)}>
              <Download /> CSV
            </Button>
            {running ? (
              <Button variant="outline" onClick={cancel}>
                <Square /> Stop
              </Button>
            ) : (
              <Button disabled={!report?.rows.length} onClick={() => start()} title={report ? `Fetches FY ${report.period.fy_label} for every client with a GSTIN` : undefined}>
                <PlayCircle /> Fetch all clients
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {job && (running || job.failed.length > 0 || job.error) && (
        <Card className="gap-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-2 font-medium">
              {running && <Loader2 className="size-4 animate-spin" />}
              {running ? `Fetching FY ${job.period.fy_label} · ${job.done} of ${job.total}` : `Last run: ${job.saved} of ${job.total} fetched`}
            </span>
            <span className="text-xs text-muted-foreground">
              {running ? (job.current ? `Now: ${job.current}` : "") : job.finished_at && `Finished ${fmtDate(job.finished_at)}`} · started by {job.started_by}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(job.done / job.total) * 100}%` }} />
          </div>
          {job.error && <p className="text-sm text-destructive">{job.error}</p>}
          {job.failed.length > 0 && (
            <div className="space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-rose-600">{job.failed.length} failed</span>
                {!running && (
                  <Button size="sm" variant="outline" onClick={() => start(job.failed.map((f) => f.gstin))}>
                    <RotateCcw /> Retry failed
                  </Button>
                )}
              </div>
              <ul className="max-h-32 space-y-0.5 overflow-y-auto text-muted-foreground">
                {job.failed.map((f) => (
                  <li key={f.gstin}>
                    <span className="text-foreground">{f.name}</span> <span className="font-mono">{f.gstin}</span> — {f.error}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}

      {draft && (
        <Card className="flex-row flex-wrap items-center gap-3 border-primary/40 bg-primary/5 p-3 pl-4">
          <Mail className="hidden size-4 text-primary sm:block" />
          <div className="mr-auto min-w-0 basis-full text-sm sm:basis-auto">
            <p className="font-medium">Drafting email · {recipients.length} selected</p>
            <p className="text-xs text-muted-foreground">
              {report?.mail_enabled
                ? "Click a client to edit just their email. Clients without an email address can't be selected."
                : "Sending is not set up on the server yet (SMTP settings) — ask your admin."}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setTemplateOpen(true)}>Edit template</Button>
          <Button variant="outline" size="sm" onClick={endDraft}>
            <X /> Cancel
          </Button>
          <Button size="sm" disabled={!recipients.length || !report?.mail_enabled} onClick={() => setConfirming(true)}>
            <Send /> Send {recipients.length || ""} mail{recipients.length === 1 ? "" : "s"}
          </Button>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={filter === "all" ? "secondary" : "ghost"} onClick={() => setFilter("all")}>
          All <span className="text-muted-foreground">{scoped.length}</span>
        </Button>
        {STATES.map((s) => (
          <Button key={s.key} size="sm" variant={filter === s.key ? "secondary" : "ghost"} onClick={() => setFilter(s.key)}>
            <span className={`size-2 rounded-full ${s.dot}`} /> {s.label} <span className="text-muted-foreground">{count(s.key)}</span>
          </Button>
        ))}
      </div>

      <Card className="gap-0 py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 pl-4">
                <Checkbox
                  aria-label="Select all"
                  checked={allOn}
                  indeterminate={someOn && !allOn}
                  disabled={!selectable.length}
                  onCheckedChange={(v) => toggleAll(!!v)}
                />
              </TableHead>
              <TableHead>Client</TableHead>
              <TableHead className="hidden md:table-cell">Operator</TableHead>
              <TableHead>GSTR-1<span className="hidden sm:inline"> · {report?.period.label}</span></TableHead>
              <TableHead>GSTR-3B<span className="hidden sm:inline"> · {report?.period.label}</span></TableHead>
              <TableHead className="hidden pr-4 sm:table-cell">Checked</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  {report?.rows.length ? "No clients in this view." : "No clients with a GSTIN yet."}
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow
                key={r.id}
                data-state={selected.has(r.id) ? "selected" : undefined}
                className={cn("cursor-pointer", r.state === "not_filed" && "bg-rose-500/5")}
                onClick={() => (draft ? setEditing(r) : onOpen(r.id))}
                title={draft ? "Edit the email for this client" : "Open this client's filings"}
              >
                <TableCell className="pl-4" onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    aria-label={`Select ${r.name}`}
                    checked={selected.has(r.id)}
                    disabled={!r.email}
                    title={r.email ? r.email : "No email address on file"}
                    onCheckedChange={(v) => toggle(r.id, !!v)}
                  />
                </TableCell>
                <TableCell className="min-w-36 whitespace-normal">
                  <p className="flex flex-wrap items-center gap-x-2 font-medium">
                    {r.name}
                    {draft && overrides[r.id] && <Badge variant="secondary">Edited</Badge>}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">{r.gstin}</p>
                  <p className="text-xs text-muted-foreground md:hidden">{r.operator_name}</p>
                  {draft && <p className="text-xs break-all text-muted-foreground">{r.email || "No email"}</p>}
                  {r.emailed_at && <p className="text-xs text-muted-foreground">Emailed {fmtDate(r.emailed_at)}</p>}
                </TableCell>
                <TableCell className="hidden md:table-cell">{r.operator_name}</TableCell>
                <TableCell><StatusCell s={r.gstr1} /></TableCell>
                <TableCell><StatusCell s={r.gstr3b} /></TableCell>
                <TableCell className="hidden pr-4 text-xs text-muted-foreground sm:table-cell">{r.fetched_at ? fmtDate(r.fetched_at) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      {templateOpen && <TemplateDialog open onOpenChange={setTemplateOpen} onSave={startDraft} />}
      {draft && editing && (
        <ClientEmailDialog
          key={editing.id}
          row={editing}
          initial={emailFor(editing)}
          edited={!!overrides[editing.id]}
          onClose={() => setEditing(null)}
          onReset={() => {
            setOverrides((o) => {
              const n = { ...o }
              delete n[editing.id]
              return n
            })
            setEditing(null)
          }}
          onSave={(v) => {
            setOverrides((o) => ({ ...o, [editing.id]: v }))
            if (editing.email) toggle(editing.id, true)
            setEditing(null)
          }}
        />
      )}
      <AlertDialog open={confirming} onOpenChange={(o) => !sending && setConfirming(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send {recipients.length} email{recipients.length === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription>
              {recipients.slice(0, 5).map((r) => r.name).join(", ")}
              {recipients.length > 5 && ` and ${recipients.length - 5} more`}. Replies go to your email address.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={sending} onClick={send}>
              {sending ? <Loader2 className="animate-spin" /> : <Send />} {sending ? "Sending…" : "Send"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
