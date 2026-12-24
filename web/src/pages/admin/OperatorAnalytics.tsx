import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, fmtDate, recentPeriods, type Analytics, type Stats } from "@/lib/api"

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
  const [gstPeriod, setGstPeriod] = useState(() => recentPeriods(1)[0].value)
  const [data, setData] = useState<Analytics | null>(null)

  useEffect(() => {
    api.get<Analytics>(`/admin/analytics?days=${range}&gst_period=${gstPeriod}`).then(setData).catch((e) => toast.error(e.message))
  }, [range, gstPeriod])

  if (!data) return null
  const t = data.totals
  const kpis = [
    { label: "Items assigned", value: String(t.assigned), hint: `${t.open} still open` },
    { label: "Completion rate", value: fmtPct(pct(t.completed, t.assigned)), hint: `${t.completed} completed` },
    { label: "On-time rate", value: fmtPct(onTimeRate(t)), hint: `${t.late} late · ${t.incomplete} overdue` },
    { label: "Avg. turnaround", value: fmtHours(t.avg_hours), hint: "from start to completion" },
  ]
  const maxWeek = Math.max(1, ...data.weeks.map((w) => w.assigned))
  const gst = data.gst
  const gstStats = [
    { key: "filed", label: "Filed", color: "bg-emerald-500", text: "text-emerald-600" },
    { key: "not_filed", label: "Not filed", color: "bg-rose-500", text: "text-rose-600" },
    { key: "not_checked", label: "Not checked", color: "bg-slate-300", text: "text-muted-foreground" },
  ] as const
  const periods = recentPeriods()

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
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

      <Card className="gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-medium">GST returns (GSTR-1 &amp; GSTR-3B) · {gst.period.label}</h3>
            <p className="text-xs text-muted-foreground">
              {gst.totals.clients} client(s) with a GSTIN · from Tools → GST Filings
              {gst.last_checked && ` · last checked ${fmtDate(gst.last_checked)}`}
            </p>
          </div>
          <Select value={gstPeriod} onValueChange={(v) => v && setGstPeriod(v as string)} items={periods}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {periods.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {gst.totals.clients === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">No clients have a GSTIN yet.</p>
        ) : (
          <>
            <div className="flex h-2 overflow-hidden rounded-full bg-muted">
              {gstStats.map((s) => gst.totals[s.key] > 0 && <div key={s.key} className={s.color} style={{ flexGrow: gst.totals[s.key] }} />)}
            </div>
            <div className="grid grid-cols-3 gap-3">
              {gstStats.map((s) => (
                <div key={s.key}>
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <span className={`size-2 rounded-full ${s.color}`} /> {s.label}
                  </p>
                  <p className={`text-xl font-semibold ${gst.totals[s.key] && s.key !== "filed" ? s.text : ""}`}>
                    {gst.totals[s.key]} <span className="text-xs font-normal text-muted-foreground">{fmtPct(pct(gst.totals[s.key], gst.totals.clients))}</span>
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <div className="grid gap-3 lg:grid-cols-5">
        <Card className="gap-3 p-4 lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Weekly outcome (by due date)</h3>
            <div className="flex flex-wrap gap-3">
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
            <div className="flex h-40 items-end gap-1 sm:gap-2">
              {data.weeks.map((w, i) => (
                <div key={w.week} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`Week of ${w.week}: ${w.assigned} items`}>
                  <div className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded-md" style={{ height: `${(w.assigned / maxWeek) * 100}%` }}>
                    {SEGMENTS.map((s) => w[s.key] > 0 && <div key={s.key} className={s.color} style={{ flexGrow: w[s.key] }} />)}
                  </div>
                  <span className={`text-[10px] whitespace-nowrap text-muted-foreground ${i % 2 ? "max-sm:invisible" : ""}`}>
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
              <TableHead className="hidden text-right md:table-cell">Clients</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Assigned</TableHead>
              <TableHead>Completed</TableHead>
              <TableHead className="hidden text-right sm:table-cell">On time</TableHead>
              <TableHead className="hidden text-right lg:table-cell">Late</TableHead>
              <TableHead className="text-right">Overdue</TableHead>
              <TableHead className="hidden text-right md:table-cell">Open</TableHead>
              <TableHead className="hidden text-right lg:table-cell">Avg. turnaround</TableHead>
              <TableHead className="pr-4 whitespace-normal" title={`GSTR-1 and GSTR-3B for ${gst.period.label}`}>GST filed ({gst.period.month.slice(0, 3)})</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.operators.map((o) => {
              const done = pct(o.completed, o.assigned)
              const g = gst.operators[o.id]
              return (
                <TableRow key={o.id} className={o.active ? "" : "opacity-60"}>
                  <TableCell className="pl-4">
                    <p className="font-medium">{o.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">{o.username}</p>
                  </TableCell>
                  <TableCell className="hidden text-right md:table-cell">{o.clients}</TableCell>
                  <TableCell className="hidden text-right sm:table-cell">{o.assigned}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="hidden sm:contents"><Bar value={done} /></span> {o.completed} <span className="text-muted-foreground">({fmtPct(done)})</span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-right sm:table-cell">{fmtPct(onTimeRate(o))}</TableCell>
                  <TableCell className="hidden text-right lg:table-cell">{o.late || "—"}</TableCell>
                  <TableCell className={`text-right ${o.incomplete ? "font-medium text-rose-600" : ""}`}>{o.incomplete || "—"}</TableCell>
                  <TableCell className="hidden text-right md:table-cell">{o.open || "—"}</TableCell>
                  <TableCell className="hidden text-right lg:table-cell">{fmtHours(o.avg_hours)}</TableCell>
                  <TableCell className="pr-4">
                    {g?.clients ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" title={`${g.filed} filed · ${g.not_filed} not filed · ${g.not_checked} not checked`}>
                        <span className="hidden sm:contents"><Bar value={pct(g.filed, g.clients)} /></span> {g.filed}/{g.clients}
                        {g.not_filed > 0 && <span className="font-medium text-rose-600">{g.not_filed} pending</span>}
                        {g.not_checked > 0 && <span className="text-muted-foreground">{g.not_checked} unchecked</span>}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  )
}
