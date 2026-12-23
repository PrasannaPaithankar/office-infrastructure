import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type Analytics, type Stats } from "@/lib/api"

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
  { value: "0", label: "All time" },
]

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null)
const fmtPct = (v: number | null) => (v === null ? "—" : `${v}%`)
const fmtHours = (h: number | null) => (h == null ? "—" : h < 24 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} d`)
/** Share of finished-or-due items done by the deadline. */
const onTimeRate = (s: Stats) => pct(s.on_time, s.completed + s.incomplete)

function Bar({ value, className = "bg-emerald-500" }: { value: number | null; className?: string }) {
  return (
    <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
      <div className={`h-full rounded-full ${className}`} style={{ width: `${value ?? 0}%` }} />
    </div>
  )
}

const SEGMENTS = [
  { key: "on_time", label: "On time", color: "bg-emerald-500" },
  { key: "late", label: "Late", color: "bg-amber-400" },
  { key: "incomplete", label: "Overdue", color: "bg-rose-500" },
  { key: "open", label: "Open", color: "bg-slate-300" },
] as const

export default function OperatorAnalytics() {
  const [range, setRange] = useState("30")
  const [data, setData] = useState<Analytics | null>(null)

  useEffect(() => {
    api.get<Analytics>(`/admin/analytics?days=${range}`).then(setData).catch((e) => toast.error(e.message))
  }, [range])

  if (!data) return null
  const t = data.totals
  const kpis = [
    { label: "Items assigned", value: String(t.assigned), hint: `${t.open} still open` },
    { label: "Completion rate", value: fmtPct(pct(t.completed, t.assigned)), hint: `${t.completed} completed` },
    { label: "On-time rate", value: fmtPct(onTimeRate(t)), hint: `${t.late} late · ${t.incomplete} overdue` },
    { label: "Avg. turnaround", value: fmtHours(t.avg_hours), hint: "from start to completion" },
  ]
  const maxWeek = Math.max(1, ...data.weeks.map((w) => w.assigned))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-semibold">Performance</h2>
          <p className="text-sm text-muted-foreground">Based on task lists started in the selected period.</p>
        </div>
        <Select value={range} onValueChange={(v) => v && setRange(v as string)} items={RANGES}>
          <SelectTrigger className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="gap-1 p-4">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="text-2xl font-semibold tracking-tight">{k.value}</p>
            <p className="text-xs text-muted-foreground">{k.hint}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-5">
        <Card className="gap-3 p-4 lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Weekly outcome (by due date)</h3>
            <div className="flex gap-3">
              {SEGMENTS.map((s) => (
                <span key={s.key} className="flex items-center gap-1 text-xs text-muted-foreground">
                  <span className={`size-2 rounded-full ${s.color}`} /> {s.label}
                </span>
              ))}
            </div>
          </div>
          {data.weeks.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No data for this period.</p>
          ) : (
            <div className="flex h-40 items-end gap-2">
              {data.weeks.map((w) => (
                <div key={w.week} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`Week of ${w.week}: ${w.assigned} items`}>
                  <div className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded-md" style={{ height: `${(w.assigned / maxWeek) * 100}%` }}>
                    {SEGMENTS.map((s) => w[s.key] > 0 && <div key={s.key} className={s.color} style={{ flexGrow: w[s.key] }} />)}
                  </div>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(`${w.week}T00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="gap-3 p-4 lg:col-span-2">
          <h3 className="text-sm font-medium">By request</h3>
          {data.requests.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No data for this period.</p>}
          <div className="space-y-2.5">
            {data.requests.map((r) => {
              const done = pct(r.completed, r.assigned)
              return (
                <div key={r.name} className="flex items-center justify-between gap-3 text-sm">
                  <span className="truncate">{r.name}</span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                    {r.completed}/{r.assigned} <Bar value={done} /> <span className="w-8 text-right">{fmtPct(done)}</span>
                  </span>
                </div>
              )
            })}
          </div>
        </Card>
      </div>

      <Card className="gap-0 py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Operator</TableHead>
              <TableHead className="text-right">Clients</TableHead>
              <TableHead className="text-right">Assigned</TableHead>
              <TableHead>Completed</TableHead>
              <TableHead className="text-right">On time</TableHead>
              <TableHead className="text-right">Late</TableHead>
              <TableHead className="text-right">Overdue</TableHead>
              <TableHead className="text-right">Open</TableHead>
              <TableHead className="pr-4 text-right">Avg. turnaround</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.operators.map((o) => {
              const done = pct(o.completed, o.assigned)
              return (
                <TableRow key={o.id} className={o.active ? "" : "opacity-60"}>
                  <TableCell className="pl-4">
                    <p className="font-medium">{o.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">{o.username}</p>
                  </TableCell>
                  <TableCell className="text-right">{o.clients}</TableCell>
                  <TableCell className="text-right">{o.assigned}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2 text-xs">
                      <Bar value={done} /> {o.completed} <span className="text-muted-foreground">({fmtPct(done)})</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">{fmtPct(onTimeRate(o))}</TableCell>
                  <TableCell className="text-right">{o.late || "—"}</TableCell>
                  <TableCell className={`text-right ${o.incomplete ? "font-medium text-rose-600" : ""}`}>{o.incomplete || "—"}</TableCell>
                  <TableCell className="text-right">{o.open || "—"}</TableCell>
                  <TableCell className="pr-4 text-right">{fmtHours(o.avg_hours)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  )
}
