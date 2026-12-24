import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CheckCircle2, Download, FileSpreadsheet, Loader2, RefreshCw, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, fmtDate } from "@/lib/api"
import { cn } from "@/lib/utils"
import GstReport from "./Report"

type GstClient = { id: number; name: string; gstin: string; operator_name: string; mine: number; years_saved: number; last_fetched: string | null }
type GstYear = { label: string; value: string }
type GstRow = { rtntype: string; taxp: string; fy?: string; dof?: string; mof?: string; status?: string; arn?: string }
type GstFiling = { fy: string; label: string; fetched_at: string; rows: GstRow[] }
type FetchResult = { ok: true; filing: GstFiling } | { ok: false; captcha: string; guess: string }
type Manual = { year: GstYear; captcha: string; answer: string; error?: string; busy?: boolean }

const MONTHS = ["April", "May", "June", "July", "August", "September", "October", "November", "December", "January", "February", "March"]

function FilingGrid({ filing }: { filing: GstFiling }) {
  const { returns, periods, cell } = useMemo(() => {
    const seen = [...new Set(filing.rows.map((r) => r.taxp))]
    const periods = [...MONTHS.filter((m) => seen.includes(m)), ...seen.filter((p) => !MONTHS.includes(p))]
    const returns = [...new Set(filing.rows.map((r) => r.rtntype))].sort()
    const map = new Map(filing.rows.map((r) => [`${r.rtntype}|${r.taxp}`, r]))
    return { returns, periods, cell: (rt: string, p: string) => map.get(`${rt}|${p}`) }
  }, [filing])

  if (!filing.rows.length) return <p className="py-10 text-center text-sm text-muted-foreground">The portal returned no filings for {filing.label}.</p>

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="sticky left-0 bg-card pl-4">Return</TableHead>
            {periods.map((p) => <TableHead key={p} className="text-center">{MONTHS.includes(p) ? p.slice(0, 3) : p}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {returns.map((rt) => (
            <TableRow key={rt}>
              <TableCell className="sticky left-0 bg-card pl-4 font-medium">{rt}</TableCell>
              {periods.map((p) => {
                const r = cell(rt, p)
                if (!r) return <TableCell key={p} className="text-center text-muted-foreground">—</TableCell>
                const filed = r.status?.toLowerCase() === "filed"
                return (
                  <TableCell key={p} className="p-1 text-center" title={[`${rt} · ${p}`, r.status, r.dof && `on ${r.dof}`, r.mof, r.arn && r.arn !== "NA" && `ARN ${r.arn}`].filter(Boolean).join(" · ")}>
                    <span
                      className={cn(
                        "inline-flex min-w-16 flex-col items-center rounded-md px-1.5 py-1 text-xs leading-tight",
                        filed ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                      )}
                    >
                      <span className="font-medium">{filed ? "Filed" : r.status || "—"}</span>
                      {r.dof && <span className="tabular-nums opacity-80">{r.dof.slice(0, 5)}</span>}
                    </span>
                  </TableCell>
                )
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function downloadCsv(client: GstClient, filings: GstFiling[]) {
  const head = ["GSTIN", "Client", "Financial year", "Return", "Period", "Status", "Date of filing", "Mode", "ARN"]
  const lines = filings.flatMap((f) => f.rows.map((r) => [client.gstin, client.name, f.label, r.rtntype, r.taxp, r.status, r.dof, r.mof, r.arn]))
  const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n")
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
  a.download = `${client.gstin}_filings.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

export default function GstFilingsTool() {
  const [view, setView] = useState("report")
  const [clients, setClients] = useState<GstClient[]>([])
  const [mineOnly, setMineOnly] = useState(true)
  const [clientId, setClientId] = useState<string | null>(null)
  const [years, setYears] = useState<GstYear[] | null>(null)
  const [yearsError, setYearsError] = useState("")
  const [filings, setFilings] = useState<GstFiling[]>([])
  const [tab, setTab] = useState<string | null>(null)
  const [busyYear, setBusyYear] = useState<string | null>(null)
  const [runningAll, setRunningAll] = useState(false)
  const [manual, setManual] = useState<Manual | null>(null)
  const current = useRef<string | null>(null)
  const resumeAll = useRef(false)

  const loadClients = useCallback(() => {
    api.get<GstClient[]>("/tools/gst/clients").then(setClients).catch((e) => toast.error(e.message))
  }, [])
  useEffect(loadClients, [loadClients])

  const shown = mineOnly && clients.some((c) => c.mine) ? clients.filter((c) => c.mine) : clients
  const client = clients.find((c) => String(c.id) === clientId) ?? null
  const gstin = client?.gstin ?? null

  useEffect(() => {
    current.current = gstin
    resumeAll.current = false
    setYears(null)
    setYearsError("")
    setFilings([])
    setTab(null)
    if (!gstin) return
    api.get<GstFiling[]>(`/tools/gst/${gstin}`).then((f) => {
      if (current.current !== gstin) return
      setFilings(f)
      setTab(f[0]?.fy ?? null)
    })
    api.get<GstYear[]>(`/tools/gst/${gstin}/years`)
      .then((y) => current.current === gstin && setYears([...y].sort((a, b) => b.value.localeCompare(a.value))))
      .catch((e) => current.current === gstin && setYearsError(e.message))
  }, [gstin])

  const saveFiling = (forGstin: string, f: GstFiling) => {
    if (current.current !== forGstin) return
    setFilings((list) => [...list.filter((x) => x.fy !== f.fy), f].sort((a, b) => b.fy.localeCompare(a.fy)))
    setTab(f.fy)
    loadClients()
  }

  /** Returns true when the year was saved; false when the operator needs to type the CAPTCHA. */
  const fetchYear = async (year: GstYear): Promise<boolean> => {
    if (!gstin) return false
    setBusyYear(year.value)
    try {
      const r = await api.post<FetchResult>(`/tools/gst/${gstin}/fetch`, { fy: year.value, label: year.label })
      if (r.ok) {
        saveFiling(gstin, r.filing)
        return true
      }
      if (current.current === gstin) setManual({ year, captcha: r.captcha, answer: r.guess })
      return false
    } catch (e) {
      toast.error(`${year.label}: ${(e as Error).message}`)
      return false
    } finally {
      setBusyYear(null)
    }
  }

  const missing = (years ?? []).filter((y) => !filings.some((f) => f.fy === y.value))

  const fetchMissing = async (list = missing) => {
    const forGstin = gstin
    setRunningAll(true)
    resumeAll.current = false
    let saved = 0
    for (const y of list) {
      if (current.current !== forGstin) break
      if (!(await fetchYear(y))) {
        resumeAll.current = true
        break
      }
      saved++
    }
    setRunningAll(false)
    if (saved && !resumeAll.current) toast.success(`Saved ${saved} financial year(s)`)
  }

  const submitManual = async () => {
    if (!manual || !gstin) return
    setManual({ ...manual, busy: true, error: undefined })
    try {
      const r = await api.post<FetchResult>(`/tools/gst/${gstin}/fetch`, { fy: manual.year.value, label: manual.year.label, captcha: manual.answer })
      if (!r.ok) return setManual({ ...manual, captcha: r.captcha, answer: r.guess, busy: false, error: "That CAPTCHA was not accepted. Try this one." })
      saveFiling(gstin, r.filing)
      setManual(null)
      if (resumeAll.current) fetchMissing(missing.filter((y) => y.value !== manual.year.value))
    } catch (e) {
      setManual({ ...manual, busy: false, error: (e as Error).message })
    }
  }

  const newCaptcha = async () => {
    if (!manual) return
    try {
      const r = await api.get<{ captcha: string; guess: string }>("/tools/gst/captcha/new")
      setManual({ ...manual, captcha: r.captcha, answer: r.guess, error: undefined })
    } catch (e) {
      setManual({ ...manual, error: (e as Error).message })
    }
  }

  const closeManual = () => {
    setManual(null)
    resumeAll.current = false
  }

  const selected = filings.find((f) => f.fy === tab) ?? filings[0]
  const yearList: GstYear[] = years ?? filings.map((f) => ({ label: f.label, value: f.fy }))
  const busy = runningAll || !!busyYear

  const openClient = (id: number) => {
    const c = clients.find((x) => x.id === id)
    if (c && !c.mine) setMineOnly(false)
    setClientId(String(id))
    setView("client")
    loadClients()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">GST Filings</h1>
          <p className="text-sm text-muted-foreground">Return-filing status from the GST portal for your clients. CAPTCHAs are read automatically where possible.</p>
        </div>
        <Tabs value={view} onValueChange={(v) => setView(v as string)}>
          <TabsList>
            <TabsTrigger value="report">All clients</TabsTrigger>
            <TabsTrigger value="client">By client</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {view === "report" ? (
        <GstReport onOpen={openClient} />
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3">
              <Select value={clientId} onValueChange={(v) => setClientId(v as string | null)} items={shown.map((c) => ({ value: String(c.id), label: `${c.name} · ${c.gstin}` }))}>
                <SelectTrigger className="w-full sm:w-96">
                  <SelectValue placeholder={clients.length ? "Choose a client" : "No clients with a GSTIN yet"} />
                </SelectTrigger>
                <SelectContent>
                  {shown.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.name} <span className="font-mono text-xs text-muted-foreground">{c.gstin}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" className="size-4 accent-primary" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
                Only my clients
              </label>
              {client && (
                <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
                  <Button variant="outline" disabled={!filings.length} onClick={() => downloadCsv(client, filings)}>
                    <Download /> CSV
                  </Button>
                  <Button disabled={busy || !years || !missing.length} onClick={() => fetchMissing()}>
                    {runningAll ? <Loader2 className="animate-spin" /> : <Sparkles />}
                    {years && !missing.length ? "All years fetched" : `Fetch ${missing.length || ""} missing year(s)`}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {!client ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-center">
              <FileSpreadsheet className="size-8 text-muted-foreground" />
              <p className="font-medium">Pick a client to see their GST filings</p>
              <p className="text-sm text-muted-foreground">Clients appear here once the admin adds a GSTIN to them.</p>
            </div>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    {client.name}
                    <Badge variant="outline" className="font-mono">{client.gstin}</Badge>
                  </CardTitle>
                  <CardDescription>
                    Operator: {client.operator_name}
                    {client.last_fetched && ` · Last fetched ${fmtDate(client.last_fetched)}`}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {yearsError && <p className="text-sm text-destructive">Could not load filing years: {yearsError}</p>}
                  {!years && !yearsError && (
                    <p className="flex items-center gap-1 text-sm text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" /> Loading financial years from the GST portal…
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {yearList.map((y) => {
                      const f = filings.find((x) => x.fy === y.value)
                      return (
                        <Button
                          key={y.value}
                          size="sm"
                          variant={f ? "secondary" : "outline"}
                          disabled={busy || !years}
                          title={f ? `Saved ${fmtDate(f.fetched_at)}. Click to refresh.` : "Not fetched yet. Click to fetch."}
                          onClick={() => fetchYear(y)}
                        >
                          {busyYear === y.value ? <Loader2 className="animate-spin" /> : f ? <CheckCircle2 className="text-emerald-600" /> : <RefreshCw />}
                          {y.label}
                        </Button>
                      )
                    })}
                  </div>
                </CardContent>
              </Card>

              {selected && (
                <Card className="gap-0 py-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                    <Tabs value={selected.fy} onValueChange={(v) => setTab(v as string)}>
                      <TabsList>
                        {filings.map((f) => <TabsTrigger key={f.fy} value={f.fy}>{f.label}</TabsTrigger>)}
                      </TabsList>
                    </Tabs>
                    <span className="text-xs text-muted-foreground">Fetched {fmtDate(selected.fetched_at)} · {selected.rows.length} filing(s)</span>
                  </div>
                  <FilingGrid filing={selected} />
                </Card>
              )}
            </>
          )}
        </>
      )}

      <Dialog open={!!manual} onOpenChange={(o) => !o && closeManual()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Enter the CAPTCHA</DialogTitle>
            <DialogDescription>Couldn't read it automatically for {manual?.year.label}. Check the suggestion or type the 6 digits.</DialogDescription>
          </DialogHeader>
          {manual && (
            <form
              id="captcha-form"
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault()
                submitManual()
              }}
            >
              <img src={manual.captcha} alt="GST portal CAPTCHA" className="h-16 w-full rounded-md border object-contain" style={{ imageRendering: "pixelated" }} />
              <div className="flex gap-2">
                <Input
                  autoFocus
                  inputMode="numeric"
                  maxLength={6}
                  className="font-mono tracking-widest"
                  placeholder="6 digits"
                  value={manual.answer}
                  onChange={(e) => setManual({ ...manual, answer: e.target.value.replace(/\D/g, "") })}
                />
                <Button type="button" variant="outline" size="icon" title="New image" onClick={newCaptcha} disabled={manual.busy}>
                  <RefreshCw />
                </Button>
              </div>
              {manual.error && <p className="text-sm text-destructive">{manual.error}</p>}
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={closeManual}>Cancel</Button>
            <Button type="submit" form="captcha-form" disabled={manual?.busy || manual?.answer.length !== 6}>
              {manual?.busy && <Loader2 className="animate-spin" />} Fetch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
